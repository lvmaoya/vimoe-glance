// dsh-vimoe-glance — 宿主半侧
//
// 在 DSH Web GUI 里挂一个只读的 V2EX 摸鱼小窗。浏览器侧拿不到 V 站（这台机器
// 的 DNS 把它解析到被污染的地址，TLS 直接断），所以取数全部在宿主进程里做：
//   ① 用 Cloudflare DoH 解析真 IP（A 记录），缓存 5 分钟；
//   ② 按 servername=www.v2ex.com 直连那个 IP（证书校验照常，只绕开污染的解析）；
//   ③ 结果压缩后以 JSON 交给浏览器，浏览器只跟 127.0.0.1 同源通信。
//
// 只读：不登录、不发言、不点赞、不感谢。没有任何写接口。
//
// 前端通过 webserver/index-inject 的内联 script 行注入（桌面端唯一通道），
// 加载失败静默，绝不连累宿主启动。

import { request as httpsRequest } from "node:https";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const name = "dsh-vimoe-glance";

const PACKAGE_ROOT = dirname(fileURLToPath(import.meta.url));
// 前端是 Vite 构建产物：源码在 src/，产物在 dist/client.js。
// 没产物时路由会明确报错（提示先 npm run build），而不是悄悄读到旧文件。
const CLIENT_FILE = join(PACKAGE_ROOT, "dist", "client.js");

const ROUTE_PREFIX = "/dsh-glance";
const CLIENT_PATH = `${ROUTE_PREFIX}/client.js`;
const API_PREFIX = `${ROUTE_PREFIX}/api`;

const UPSTREAM_HOST = "www.v2ex.com";
const DOH_ENDPOINT = "https://1.1.1.1/dns-query";
const DOH_TIMEOUT_MS = 4_000;
const IP_TTL_MS = 5 * 60_000;
const UPSTREAM_TIMEOUT_MS = 12_000;
const MIN_GAP_MS = 300; // 同一上游的最小请求间隔，别把 V 站当靶子打

// 列表 60s / 详情 5min：摸鱼场景下没人需要更新的东西，但 V 站 API 有频率限制
const TTL_LIST_MS = 60_000;
const TTL_DETAIL_MS = 5 * 60_000;
const MAX_CACHE_ENTRIES = 40;

/** 内联行：自己建 <script src>、自己吞 onerror，路由不在就静默失败。 */
const INJECT_ROW_TEXT =
  "(function(){try{var d=document.body||document.head||document.documentElement;if(!d)return;" +
  `var s=document.createElement("script");s.src="${CLIENT_PATH}";` +
  "s.onerror=function(){};d.appendChild(s)}catch(e){}})()";

export function apply(ctx) {
  // ① 注入行先注册，且不依赖任何服务：桌面端的注入表是启动时一次性收集的，
  //    晚一步就永远进不了表（见 dsh-whale-widget 的 issue #154）。
  //    ctx.on 的返回值本身是 disposer，交给 ctx.effect 自动回收即可。
  ctx.effect(
    () =>
      ctx.on("webserver/index-inject", (table) => {
        if (!Array.isArray(table)) return;
        for (const row of table) {
          if (!row) continue;
          if (row.kind === "script" && typeof row.text === "string" && row.text.includes(CLIENT_PATH)) return;
          if (row.kind === "script-src" && row.src === CLIENT_PATH) return;
        }
        table.push({ kind: "script", placement: "body", text: INJECT_ROW_TEXT });
      }),
    "dsh-vimoe-glance: index injection",
  );

  // ② 其余逻辑等服务就位
  ctx.inject(["webServer"], (scroll) => {
    const disposeRoutes = [];

    // —— 浏览器侧路由的信任栅栏 ——
    // 只认回环 Host、同源 Origin、非跨站标记；只允许 GET。
    const rejected = (req, res) => {
      const code = guardRequest(req);
      if (code === null) return false;
      res.writeHead(code, { "content-type": "text/plain; charset=utf-8" });
      res.end(code === 405 ? "method not allowed" : "forbidden");
      return true;
    };

    const sendJson = (res, value, cacheSeconds = 0) => {
      const body = Buffer.from(JSON.stringify(value));
      res.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "content-length": String(body.byteLength),
        "cache-control": cacheSeconds > 0 ? `private, max-age=${cacheSeconds}` : "no-store",
        "x-content-type-options": "nosniff",
      });
      res.end(body);
    };

    const sendFailure = (res, message, status = 502) => {
      const body = Buffer.from(JSON.stringify({ ok: false, error: message }));
      res.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "content-length": String(body.byteLength),
        "cache-control": "no-store",
      });
      res.end(body);
    };

    // —— 前端脚本 ——
    disposeRoutes.push(
      scroll.webServer.register({
        kind: "exact",
        path: CLIENT_PATH,
        handler: async (req, res) => {
          if (rejected(req, res)) return;
          let source;
          try {
            source = readFileSync(CLIENT_FILE);
          } catch (err) {
            sendFailure(res, `client bundle unavailable: ${err.message}`, 500);
            return;
          }
          res.writeHead(200, {
            "content-type": "application/javascript; charset=utf-8",
            "content-length": String(source.byteLength),
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
          });
          res.end(source);
        },
      }),
    );

    // —— 只读 API：feeds / feed / topic / replies ——
    const routes = [
      {
        // 筛选结构完全由本地常量决定，不碰上游：分组 → 节点两级
        path: `${API_PREFIX}/feeds`,
        raw: true,
        ttl: 0,
        project: () => ({
          ok: true,
          // 热榜 / 最新 自身就是可选项，所以给它们一个同名的 child：
          // 前端下拉统一按 group → children 渲染，不必特判。
          groups: GROUPS.map((group) => ({
            id: group.id,
            label: group.label,
            children: (group.special
              ? [{ id: group.special, label: group.label }]
              : group.children.map((child) => ({ id: child.id, label: child.label }))),
          })),
        }),
      },
      {
        // 列表走 JSON API：hot / latest / show.json?node_name=
        path: `${API_PREFIX}/feed`,
        upstream: (url) => feedPath(feedId(url)),
        ttl: TTL_LIST_MS,
        project: projectTopicList,
      },
      { path: `${API_PREFIX}/topic`, upstream: (url) => `/api/topics/show.json?id=${encodeId(url)}`, ttl: TTL_DETAIL_MS, project: projectTopicDetail },
      { path: `${API_PREFIX}/replies`, upstream: (url) => `/api/replies/show.json?topic_id=${encodeId(url)}`, ttl: TTL_DETAIL_MS, project: projectReplies },
    ];

    for (const route of routes) {
      disposeRoutes.push(
        scroll.webServer.register({
          kind: "exact",
          path: route.path,
          handler: async (req, res) => {
            if (rejected(req, res)) return;
            try {
              // 两种形态：raw 直出（不碰上游，如筛选结构）、常规 upstream 路径
              if (route.raw) {
                sendJson(res, route.project(null), 0);
                return;
              }
              const upstreamPath = typeof route.upstream === "function" ? route.upstream(req.url) : route.upstream;
              const raw = await cached(upstreamPath, route.ttl, () => fetchUpstream(upstreamPath));
              sendJson(res, route.project(raw), Math.floor(route.ttl / 1000));
            } catch (err) {
              ctx.logger?.warn?.(`dsh-vimoe-glance: ${route.path} 失败: ${err.message}`);
              sendFailure(res, err.message);
            }
          },
        }),
      );
    }

    scroll.effect(() => () => {
      for (const dispose of disposeRoutes) {
        try {
          dispose();
        } catch (err) {
          ctx.logger?.warn?.(`dsh-vimoe-glance: 路由清理失败: ${err}`);
        }
      }
    }, "dsh-vimoe-glance: routes");

    ctx.logger?.info?.(`dsh-vimoe-glance: 路由已挂载于 ${ROUTE_PREFIX}（只读）`);
  }, "dsh-vimoe-glance: routes");
}

// ——————————————————————————————————————————————————————————————
// 取数：DoH 解析 → IP 直连
// ——————————————————————————————————————————————————————————————

let ipCache = { at: 0, addresses: [] };

/** 用 Cloudflare DoH 拿 A 记录；失败回落环境变量与系统解析。 */
async function resolveV2ex() {
  const now = Date.now();
  if (ipCache.addresses.length > 0 && now - ipCache.at < IP_TTL_MS) return ipCache.addresses;

  const pinned = String(process.env.VIMOE_HOST_IP ?? "").trim();
  if (pinned) {
    ipCache = { at: now, addresses: [pinned] };
    return ipCache.addresses;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DOH_TIMEOUT_MS);
    const response = await fetch(`${DOH_ENDPOINT}?name=${UPSTREAM_HOST}&type=A`, {
      headers: { accept: "application/dns-json" },
      signal: controller.signal,
    });
    clearTimeout(timer);
    const payload = await response.json();
    const addresses = (payload?.Answer ?? [])
      .filter((answer) => answer?.type === 1 && typeof answer.data === "string")
      .map((answer) => answer.data);
    if (addresses.length > 0) {
      ipCache = { at: now, addresses };
      return addresses;
    }
  } catch (err) {
    // 落到下面的系统解析
  }

  ipCache = { at: now, addresses: [] };
  return [];
}

/** 直连 IP + servername 取上游；证书校验不放松。 */
async function fetchUpstream(path, asText = false) {
  await throttle();
  const addresses = await resolveV2ex();
  let lastError;

  for (const address of addresses) {
    try {
      return await requestOnce(address, path, asText);
    } catch (err) {
      lastError = err;
    }
  }

  // 没有可用 IP（DoH 也挂了）→ 退回正常解析，至少保留一条路
  try {
    return await requestOnce(undefined, path, asText);
  } catch (err) {
    lastError = lastError ?? err;
  }

  throw new Error(`上游不可达：${lastError?.message ?? "unknown"}`);
}

function requestOnce(address, path, asText = false) {
  return new Promise((resolve, reject) => {
    const options = {
      path,
      method: "GET",
      headers: {
        host: UPSTREAM_HOST,
        accept: asText ? "text/html" : "application/json",
        "user-agent": "dsh-vimoe-glance/0.1 (read-only DSH plugin)",
      },
      timeout: UPSTREAM_TIMEOUT_MS,
    };
    if (address !== undefined) {
      options.host = address;
      options.servername = UPSTREAM_HOST;
    } else {
      options.host = UPSTREAM_HOST;
    }

    const req = httpsRequest(options, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const body = Buffer.concat(chunks);
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        const text = body.toString("utf8");
        if (asText) {
          resolve(text);
          return;
        }
        try {
          resolve(JSON.parse(text));
        } catch (err) {
          reject(new Error(`响应不是 JSON（${body.byteLength} 字节）`));
        }
      });
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("上游超时")));
    req.on("error", reject);
    req.end();
  });
}

/** 头像字节走同一套解析，但换 host。 */
let lastUpstreamAt = 0;

async function throttle() {
  const wait = MIN_GAP_MS - (Date.now() - lastUpstreamAt);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastUpstreamAt = Date.now();
}

// ——————————————————————————————————————————————————————————————
// 缓存
// ——————————————————————————————————————————————————————————————

const jsonCache = new Map();

async function cached(key, ttl, load) {
  const hit = jsonCache.get(key);
  if (hit !== undefined && Date.now() - hit.at < ttl) return hit.value;
  const value = await load();
  jsonCache.set(key, { at: Date.now(), value });
  if (jsonCache.size > MAX_CACHE_ENTRIES) {
    const oldest = jsonCache.keys().next().value;
    if (oldest !== undefined) jsonCache.delete(oldest);
  }
  return value;
}

// ——————————————————————————————————————————————————————————————
// 投影：把 V 站的大对象削成面板够用的小对象
// ——————————————————————————————————————————————————————————————

function encodeId(rawUrl) {
  const url = new URL(rawUrl ?? "/", "http://127.0.0.1");
  // topic 用 id=，replies 用 topicId=；两者都只接受纯数字，堵死路径注入
  const raw = url.searchParams.get("id") ?? url.searchParams.get("topicId") ?? "";
  const id = String(raw).trim();
  if (!/^\d{1,12}$/.test(id)) throw new Error("无效的 id");
  return id;
}

function memberName(member) {
  return typeof member?.username === "string" ? member.username : "";
}

function projectTopicList(raw) {
  if (!Array.isArray(raw)) throw new Error("上游返回的不是列表");
  return {
    ok: true,
    items: raw.slice(0, 60).map((topic) => ({
      id: Number(topic?.id) || 0,
      title: String(topic?.title ?? "").slice(0, 300),
      url: String(topic?.url ?? ""),
      replies: Number(topic?.replies) || 0,
      node: String(topic?.node?.title ?? topic?.node?.name ?? ""),
      author: memberName(topic?.member),
      created: Number(topic?.created) || 0,
      content: stripMarkup(String(topic?.content ?? "")).slice(0, 160),
    })),
  };
}

// ————————————————————————————————————————————————
// 筛选：纯 JSON API，不再抓 HTML
//
// V 站 API 的实测能力边界（决定了这份数据的样子）：
//   /api/topics/hot.json          → 10 条，最热
//   /api/topics/latest.json       → 约 39 条，支持 ?p= 但翻页无效（内容相同）
//   /api/topics/show.json?node_name=x → 固定 10 条，同样不能翻页
//   多个 node_name 只认最后一个，无法合并请求
// 所以「每个节点 10 条」是上限，列表用节点组织，不追求无限滚动。
// ————————————————————————————————————————————————

/** 节点分组：一级给分组，二级给节点。节点名都实测过有内容。 */
const GROUPS = [
  {
    id: "hot",
    label: "热门",
    special: "hot",
    children: [],
  },
  {
    id: "latest",
    label: "最新",
    special: "latest",
    children: [],
  },
  {
    id: "programming",
    label: "编程",
    children: [
      { id: "programmer", label: "程序员" },
      { id: "fe", label: "前端开发" },
      { id: "python", label: "Python" },
      { id: "claude", label: "Claude" },
      { id: "openai", label: "OpenAI" },
      { id: "db", label: "数据库" },
      { id: "browsers", label: "浏览器" },
      { id: "algorithm", label: "算法" },
      { id: "linux", label: "Linux" },
      { id: "git", label: "git" },
    ],
  },
  {
    id: "apple",
    label: "Apple",
    children: [
      { id: "apple", label: "Apple" },
      { id: "macbook", label: "MacBook" },
      { id: "iphone", label: "iPhone" },
      { id: "ipad", label: "iPad" },
      { id: "macos", label: "macOS" },
      { id: "appletv", label: "Apple TV" },
      { id: "xcode", label: "Xcode" },
    ],
  },
  {
    id: "life",
    label: "生活",
    children: [
      { id: "qna", label: "问与答" },
      { id: "share", label: "分享发现" },
      { id: "create", label: "分享创造" },
      { id: "ideas", label: "奇思妙想" },
      { id: "life", label: "生活" },
      { id: "tv", label: "剧集" },
      { id: "photograph", label: "摄影" },
      { id: "fitness", label: "健身" },
    ],
  },
  {
    id: "work",
    label: "工作",
    children: [
      { id: "jobs", label: "酷工作" },
      { id: "deals", label: "优惠信息" },
      { id: "outsourcing", label: "外包" },
      { id: "meet", label: "创业组队" },
      { id: "inc", label: "公司运营" },
    ],
  },
  {
    id: "city",
    label: "城市",
    children: [
      { id: "beijing", label: "北京" },
      { id: "shanghai", label: "上海" },
      { id: "shenzhen", label: "深圳" },
      { id: "hangzhou", label: "杭州" },
      { id: "chengdu", label: "成都" },
      { id: "guangzhou", label: "广州" },
      { id: "hongkong", label: "香港" },
      { id: "wuhan", label: "武汉" },
    ],
  },
];

/** 节点名只允许小写字母数字与连字符，直接拼进 URL 也不会逃逸。 */
const NODE_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;

const ALL_NODES = new Set(
  GROUPS.flatMap((group) => group.children.map((child) => child.id)),
);

/** 把请求的 id 归一：hot / latest / 已知节点名，其余兜底 hot。 */
function feedId(rawUrl) {
  const url = new URL(rawUrl ?? "/", "http://127.0.0.1");
  const id = String(url.searchParams.get("id") ?? "hot").trim();
  if (id === "hot" || id === "latest") return id;
  return NODE_RE.test(id) && ALL_NODES.has(id) ? id : "hot";
}

/** id → 分组；节点可能属于多个分组时取第一个。 */
function groupOf(id) {
  if (id === "hot" || id === "latest") {
    return GROUPS.find((group) => group.special === id) ?? GROUPS[0];
  }
  return GROUPS.find((group) => group.children.some((child) => child.id === id)) ?? null;
}

/** 解析成上游 API 路径。三个端点都是公开只读 JSON。 */
function feedPath(id) {
  if (id === "hot") return "/api/topics/hot.json";
  if (id === "latest") return "/api/topics/latest.json";
  return `/api/topics/show.json?node_name=${id}`;
}

function projectTopicDetail(raw) {
  const topic = Array.isArray(raw) ? raw[0] : raw;
  if (!topic || typeof topic !== "object") throw new Error("没有这篇主题");
  return {
    ok: true,
    id: Number(topic.id) || 0,
    title: String(topic.title ?? ""),
    node: String(topic.node?.title ?? topic.node?.name ?? ""),
    author: memberName(topic.member),
    created: Number(topic.created) || 0,
    replies: Number(topic.replies) || 0,
    clicks: Number(topic.clicks) || 0,
    // content_rendered 是 V 站给的外部 HTML；前端只用它进 sandbox="" 的 iframe
    html: String(topic.content_rendered ?? ""),
    plain: stripMarkup(String(topic.content ?? "")),
  };
}

function projectReplies(raw) {
  if (!Array.isArray(raw)) throw new Error("上游返回的不是回复列表");
  return {
    ok: true,
    items: raw.slice(0, 200).map((reply, index) => ({
      floor: index + 1,
      author: memberName(reply?.member),
      created: Number(reply?.created) || 0,
      html: String(reply?.content_rendered ?? ""),
      plain: stripMarkup(String(reply?.content ?? "")),
    })),
  };
}

/** 去掉标签只留文本，用于列表摘要。 */
function stripMarkup(input) {
  return input
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

// ——————————————————————————————————————————————————————————————
// 信任栅栏
// ——————————————————————————————————————————————————————————————

function isLoopbackHostname(hostname) {
  const value = String(hostname ?? "").toLowerCase().replace(/^\[/, "").replace(/\]$/, "");
  if (value === "localhost" || value.endsWith(".localhost") || value === "::1") return true;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value);
  if (!match) return false;
  if (Number(match[1]) !== 127) return false;
  return [match[2], match[3], match[4]].every((part) => Number(part) <= 255);
}

/**
 * 返回应当拒绝的状态码，放行则返回 null。
 * 只做本地自校验：不依赖宿主栅栏在新旧版本里的差异（fail-closed）。
 */
function guardRequest(req) {
  const method = String(req?.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return 405;

  const headers = req?.headers ?? {};
  let hostUrl;
  try {
    hostUrl = new URL(`http://${String(headers.host ?? "")}`);
  } catch (err) {
    return 403;
  }
  if (!isLoopbackHostname(hostUrl.hostname)) return 403;

  const site = String(headers["sec-fetch-site"] ?? "").toLowerCase();
  if (site === "cross-site" || site === "same-site") return 403;

  const origin = headers.origin;
  if (typeof origin === "string" && origin !== "null") {
    let originUrl;
    try {
      originUrl = new URL(origin);
    } catch (err) {
      return 403;
    }
    if (originUrl.host !== hostUrl.host) return 403;
  }

  return null;
}
