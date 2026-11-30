// dsh-glance — 宿主半侧
//
// 在 DSH 里挂一个自包含的浮层小窗：
//   默认是 Todo；双击标题栏切到「订阅」（网站浏览，待实现）。
//
// 这个文件只做三件事：
//   ① 注入一段 <script src>（宿主唯一可用的注入通道）
//   ② 提供构建产物 dist/client.js
//   ③ 守住访问边界（只认回环、只读）
//
// 用户数据：todo 存在宿主侧（~/.dsh/glance/todos.json），
// 订阅源仍在浏览器 localStorage。todo 搬到宿主是为了让 agent 能读写同一份。

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { lookup } from "node:dns/promises";
import { createStore } from "./src/host/store.js";
import { createTodoTools } from "./src/host/tools.js";
import { createFeedTools } from "./src/host/feedTools.js";

export const name = "dsh-glance";

const PACKAGE_ROOT = dirname(fileURLToPath(import.meta.url));

// 前端是 Vite 构建产物：源码在 src/，产物在 dist/client.js。
// 没产物时路由会明确报错（提示先 npm run build），而不是悄悄读到旧文件。
const CLIENT_FILE = join(PACKAGE_ROOT, "dist", "client.js");

const ROUTE_PREFIX = "/dsh-glance";
const CLIENT_PATH = `${ROUTE_PREFIX}/client.js`;
// 抓取路由：/dsh-glance/feed?url=<encodeURIComponent>
// 前缀不能带尾斜杠 —— 宿主按 `pathname === prefix || startsWith(prefix + "/")` 匹配。
const FEED_PATH = `${ROUTE_PREFIX}/feed`;
// 待办读写：GET 取全量，POST 覆盖写（前端整份提交，宿主负责合并）
const STATE_PATH = `${ROUTE_PREFIX}/state`;
// 变更推送：SSE 长连接，agent 改了 todos 立刻告诉已打开的面板
const STREAM_PATH = `${ROUTE_PREFIX}/stream`;

// 订阅源抓取。只做一件事：把 feed 原文拿回来。
// 不做 HTML 改写、不注入 <base>、不重写链接 —— 那些是网页代理干的事，
// 这里只服务 RSS，所以规则简单得多。
const FEED_TIMEOUT_MS = 15_000;
const FEED_MAX_BYTES = 4 * 1024 * 1024;
const FEED_MAX_REDIRECTS = 5;
const FEED_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** 内联行：自己建 <script src>、自己吞 onerror，路由不在就静默失败。 */
const INJECT_ROW_TEXT =
  "(function(){try{var d=document.body||document.head||document.documentElement;if(!d)return;" +
  `var s=document.createElement("script");s.src="${CLIENT_PATH}";` +
  "s.onerror=function(){};d.appendChild(s)}catch(e){}})()";

/** 待办文件位置：$DSH_HOME/glance/todos.json，取不到 home 就退到临时目录 */
function stateFilePath(ctx) {
  const home = ctx.dshHomePath;
  if (typeof home === "function") {
    try {
      return home("glance", "todos.json");
    } catch {
      // 落到下面的兜底
    }
  }
  return join(tmpdir(), "dsh-glance", "todos.json");
}

/** 与前端一致的新 id */
function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 读完整个请求体，超过上限就截断报错，避免被大包拖死 */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error(`请求体超过 ${limit} 字节`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * 合并前端提交的列表与宿主已有的列表。
 *
 * 前端是「整份覆盖」语义，但 agent 可能在同一时刻加了一条 ——
 * 直接覆盖会把那条冲掉。所以：
 *   · 前端传来的条目以它为准（文本、完成状态都听前端的）
 *   · 前端列表里没有、但宿主有的条目**保留**（那就是 agent 刚加的）
 *   · 顺序按前端给的第一，宿主独有的追加到最后
 *
 * 这个规则有一个已知代价：前端的删除在「同 id 又出现在宿主」时会被撤销。
 * 但删除在前端是立即从列表里消失的，下次提交时它已经不在 incoming 里，
 * 而宿主那份也已经被上一次提交同步过，所以实际上不会复活。
 */
function mergeTodos(current, incoming, removed) {
  /*
    前端显式告诉我们删了哪些 id 时，按它来 —— 这是唯一能区分
    "用户删掉的" 和 "agent 刚加的" 的信息。宿主的旧条目如果
    既不在 incoming 里、也不在 removed 里，那就是 agent 新建的，
    保留；如果在 removed 里，就是真的删除，必须丢掉。
  */
  const gone = removed instanceof Set ? removed : new Set();
  const byId = new Map();
  for (const todo of incoming) {
    const normalized = normalizeTodoLite(todo);
    if (normalized) byId.set(normalized.id, normalized);
  }
  const merged = [...byId.values()];
  for (const todo of current) {
    if (byId.has(todo.id)) continue;
    if (gone.has(todo.id)) continue;   // 用户删掉的，不要复活
    merged.push(todo);
  }
  return merged;
}

/** 只需要保证 id / text / done 三个字段能过，其余交给 store 的规范化 */
function normalizeTodoLite(input) {
  if (!input || typeof input !== "object") return null;
  const text = typeof input.text === "string" ? input.text.trim().slice(0, 500) : "";
  if (!text) return null;
  return {
    id: typeof input.id === "string" && input.id ? input.id : newId(),
    text,
    done: input.done === true,
    createdAt: typeof input.createdAt === "number" ? input.createdAt : undefined,
    doneAt: typeof input.doneAt === "number" ? input.doneAt : undefined,
  };
}

export function apply(ctx) {
  // ① 注入行先注册，且不依赖任何服务：桌面端的注入表是启动时一次性收集的，
  //    晚一步就永远进不了表。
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
    "dsh-glance: index injection",
  );

  // ② 待办存储 + agent 工具
  //    dshHomePath 是宿主提供的路径服务，取不到就退到临时目录 ——
  //    宁可数据放别处，也不要因为这个服务缺席就整个插件不工作。
  const store = createStore(stateFilePath(ctx));

  // ③ 其余逻辑等服务就位
  ctx.inject(["webServer", "tools"], (scroll) => {
    const disposeRoutes = [];

    // —— 浏览器侧路由的信任栅栏 ——
    // 只认回环 Host、同源 Origin、非跨站标记；只允许 GET。
    const rejected = (req, res, options) => {
      const code = guardRequest(req, options);
      if (code === null) return false;
      res.writeHead(code, { "content-type": "text/plain; charset=utf-8" });
      res.end(code === 405 ? "method not allowed" : "forbidden");
      return true;
    };

    const sendFailure = (res, message, status = 500) => {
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
            sendFailure(res, `前端产物不存在（先运行 npm run build）：${err.message}`, 500);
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

    // —— 订阅源抓取 ——
    // 浏览器直接 fetch 外部 RSS 会被 CORS 拦（V2EX / 阮一峰都没有
    // Access-Control-Allow-Origin），所以这一跳必须由宿主代劳。
    disposeRoutes.push(
      scroll.webServer.register({
        kind: "prefix",
        path: FEED_PATH,
        handler: async (req, res) => {
          if (rejected(req, res)) return;
          const target = urlParam(req.url);
          if (!target) {
            sendFailure(res, "缺少或非法的 url 参数", 400);
            return;
          }
          try {
            const feed = await fetchFeed(target);
            res.writeHead(200, {
              "content-type": "application/xml; charset=utf-8",
              "content-length": String(feed.byteLength),
              "cache-control": "no-store",
            });
            res.end(feed);
          } catch (err) {
            ctx.logger?.warn?.(`dsh-glance: 抓取失败 ${target}: ${err.message}`);
            sendFailure(res, `抓取失败：${err.message}`, 502);
          }
        },
      }),
    );

    // —— 待办读写 ——
    // GET 取全量；POST 整体覆盖。前端每次改动都提交完整列表，
    // 所以宿主侧要按 id 合并 —— 否则 agent 刚加的那条会被前端冲掉。
    disposeRoutes.push(
      scroll.webServer.register({
        kind: "exact",
        path: STATE_PATH,
        handler: async (req, res) => {
          if (rejected(req, res, { allowWrite: true })) return;

          if (req.method === "GET") {
            const state = await store.read();
            const body = Buffer.from(JSON.stringify({
              ok: true,
              todos: state.todos,
              sources: state.sources,
              activeSourceId: state.activeSourceId,
            }));
            res.writeHead(200, {
              "content-type": "application/json; charset=utf-8",
              "content-length": String(body.byteLength),
              "cache-control": "no-store",
            });
            res.end(body);
            return;
          }

          // POST
          let raw = "";
          try {
            raw = await readBody(req, 1 << 20);
          } catch (err) {
            sendFailure(res, `读取请求体失败：${err.message}`, 400);
            return;
          }
          let payload;
          try {
            payload = JSON.parse(raw);
          } catch {
            sendFailure(res, "请求体不是合法 JSON", 400);
            return;
          }
          const incoming = Array.isArray(payload?.todos) ? payload.todos : null;
          if (!incoming) {
            sendFailure(res, "缺少 todos 数组", 400);
            return;
          }
          // sources 可选：只有订阅页的改动才带，省得每次勾选都重传整棵树
          const incomingSources = Array.isArray(payload?.sources) ? payload.sources : null;
          // 这次删掉的 id。老版本前端不发这个字段，视为空集：
          // 那种情况下无法区分删除和新增，保持原来的行为（不删）。
          const removed = Array.isArray(payload?.removed)
            ? new Set(payload.removed.filter((id) => typeof id === "string"))
            : new Set();
          try {
            const state = await store.update((current) => ({
              ...current,
              todos: mergeTodos(current.todos, incoming, removed),
              ...(incomingSources ? { sources: incomingSources } : {}),
              ...(typeof payload?.activeSourceId === "string" ? { activeSourceId: payload.activeSourceId } : {}),
            }));
            const body = Buffer.from(JSON.stringify({
              ok: true,
              todos: state.todos,
              sources: state.sources,
              activeSourceId: state.activeSourceId,
            }));
            res.writeHead(200, {
              "content-type": "application/json; charset=utf-8",
              "content-length": String(body.byteLength),
              "cache-control": "no-store",
            });
            res.end(body);
          } catch (err) {
            sendFailure(res, `写入失败：${err.message}`, 500);
          }
        },
      }),
    );

    // —— 变更推送（SSE） ——
    // 用 SSE 而不是 WebSocket：只有服务端→客户端这一个方向，
    // EventSource 自带重连，比手写 WebSocket 少一堆状态机。
    disposeRoutes.push(
      scroll.webServer.register({
        kind: "exact",
        path: STREAM_PATH,
        handler: async (req, res) => {
          if (rejected(req, res)) return;

          res.writeHead(200, {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-store",
            // 关掉缓冲，否则事件会被代理/内核攒着，实时性就没了
            "x-accel-buffering": "no",
            connection: "keep-alive",
          });
          res.write(": connected\n\n");

          // 心跳：中间设备会把长时间没数据的连接掐掉
          const beat = setInterval(() => {
            try {
              res.write(": ping\n\n");
            } catch {
              /* 下面的 close 会清理 */
            }
          }, 25_000);

          const unsubscribe = store.subscribe((state) => {
            try {
              res.write(`data: ${JSON.stringify({
                todos: state.todos,
                sources: state.sources,
                activeSourceId: state.activeSourceId,
              })}\n\n`);
            } catch {
              /* 对端已断开 */
            }
          });

          const cleanup = () => {
            clearInterval(beat);
            unsubscribe();
          };
          req.on("close", cleanup);
          req.on("error", cleanup);
          res.on("error", cleanup);
        },
      }),
    );

    scroll.effect(
      () => () => {
        for (const dispose of disposeRoutes) {
          try {
            dispose();
          } catch (err) {
            ctx.logger?.warn?.(`dsh-glance: 路由清理失败: ${err}`);
          }
        }
      },
      "dsh-glance: routes",
    );

    // —— 给 agent 的工具 ——
    // 注册在 ctx.tools 上，模型就能直接调用；disposer 跟着 effect 一起回收。
    scroll.effect(
      () => {
        const disposers = [];
        for (const definition of [...createTodoTools(store, { newId }), ...createFeedTools(store)]) {
          try {
            disposers.push(scroll.tools.register(definition));
          } catch (err) {
            ctx.logger?.warn?.(`dsh-glance: 注册工具失败 ${definition.name}: ${err.message}`);
          }
        }
        return () => {
          for (const dispose of disposers) {
            try {
              dispose();
            } catch (err) {
              ctx.logger?.warn?.(`dsh-glance: 工具清理失败: ${err}`);
            }
          }
        };
      },
      "dsh-glance: tools",
    );

    // store 里有目录监听句柄，插件卸载时要收掉
    scroll.effect(() => () => store.close(), "dsh-glance: store");

    ctx.logger?.info?.(`dsh-glance: 已挂载于 ${ROUTE_PREFIX}，待办存于 ${store.filePath}`);
  }, "dsh-glance: routes");
}

// ——————————————————————————————————————————————
// 信任栅栏
// ——————————————————————————————————————————————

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
/**
 * 请求栅栏。返回 null 表示放行，否则是应当回给浏览器的状态码。
 *
 * allowWrite 为真时额外放行 POST —— 只有待办状态路由需要，
 * 订阅抓取和脚本分发仍然只读。写入口单独开，不要全局放宽。
 */
function guardRequest(req, { allowWrite = false } = {}) {
  const method = String(req?.method ?? "GET").toUpperCase();
  const readOnly = method === "GET" || method === "HEAD";
  if (!readOnly && !(allowWrite && method === "POST")) return 405;

  const headers = req?.headers ?? {};
  let hostUrl;
  try {
    hostUrl = new URL(`http://${String(headers.host ?? "")}`);
  } catch {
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
    } catch {
      return 403;
    }
    if (originUrl.host !== hostUrl.host) return 403;
  }

  return null;
}


// ——————————————————————————————————————————————
// 订阅源抓取
// ——————————————————————————————————————————————

/** 从 /dsh-glance/feed?url=... 里取目标地址。 */
function urlParam(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl ?? ""), "http://localhost");
    const value = parsed.searchParams.get("url");
    if (!value) return null;
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.href;
  } catch {
    return null;
  }
}

/** 抓回 feed 原文。不解析、不改写，前端拿到什么就是什么。 */
async function fetchFeed(target, depth = 0) {
  const { status, headers, body } = await requestFeed(target);

  const location = headers.location;
  if (status >= 300 && status < 400 && location) {
    if (depth >= FEED_MAX_REDIRECTS) throw new Error("重定向次数过多");
    return fetchFeed(new URL(location, target).href, depth + 1);
  }
  if (status >= 400) throw new Error(`目标站返回 ${status}`);
  return body;
}

/**
 * 发一次请求。
 *
 * 两个必须做对的地方：
 *   ① 连 IP 直连时必须显式写 Host 头，否则服务器不知道要哪个虚拟主机
 *      （v2ex 走 Cloudflare，不写会被当成未知站点）
 *   ② 本机 DNS 对部分站点返回错误地址（v2ex 被指到 199.96.63.163），
 *      解析结果不可信时用 DoH 兜底
 */
async function requestFeed(target) {
  const url = new URL(target);
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;

  const options = {
    method: "GET",
    headers: {
      host: url.host,
      "user-agent": FEED_UA,
      accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
      // 不接压缩：省得自己解 gzip/br
      "accept-encoding": "identity",
    },
  };

  /** 对一个具体 IP 发一次请求。 */
  const once = (address) =>
    new Promise((resolve, reject) => {
      const request = send(
        {
          ...options,
          host: address,
          servername: url.hostname, // SNI 用域名，证书照常校验
          path: url.pathname + url.search,
          timeout: FEED_TIMEOUT_MS,
        },
        (response) => {
          const chunks = [];
          let size = 0;
          response.on("data", (chunk) => {
            size += chunk.byteLength;
            if (size > FEED_MAX_BYTES) {
              request.destroy();
              reject(new Error("响应过大"));
              return;
            }
            chunks.push(chunk);
          });
          response.on("end", () => {
            resolve({
              status: response.statusCode ?? 502,
              headers: response.headers,
              body: Buffer.concat(chunks),
            });
          });
        },
      );
      request.on("timeout", () => request.destroy(new Error("超时")));
      request.on("error", reject);
      request.end();
    });

  /**
   * 所有地址**同时**发起，第一个成功的胜出。
   *
   * 不能串行：坏地址要拖满 15 秒超时，排在好地址前面时整个刷新就被拖死
   * （实测串行 32 秒，竞速后 2 秒）。
   */
  const raceAddresses = (list) =>
    new Promise((resolve, reject) => {
      if (list.length === 0) {
        reject(new Error("没有可用地址"));
        return;
      }
      let remaining = list.length;
      let settled = false;
      let lastError = null;

      for (const address of list) {
        once(address).then(
          (value) => {
            if (settled) return;
            settled = true;
            resolve(value);
          },
          (err) => {
            lastError = err;
            remaining -= 1;
            if (remaining === 0 && !settled) {
              settled = true;
              reject(lastError ?? new Error("没有可用地址"));
            }
          },
        );
      }
    });

  /**
   * 先问本机 DNS，全连不上再问 DoH。
   *
   * 这里的关键是"连不上"而不是"解析不了"：本机 DNS 会返回
   * 能解析但连不通的地址（实测 www.v2ex.com → 66.220.149.32，TCP 直接超时），
   * 只在 lookup 抛错时兜底是不够的。
   */
  // 两路解析**并行**发起：本机 DNS 的坏地址会拖满 15 秒超时，
  // 串行的话每次刷新都要等这么久（实测 34 秒），完全没法用。
  const localP = lookup(url.hostname, { all: true })
    .then((found) => found.map((entry) => entry.address))
    .catch(() => []);
  const dohP = resolveViaDoh(url.hostname).catch(() => []);

  const [local, doh] = await Promise.all([localP, dohP]);

  // 本机地址和 DoH 地址混在一起竞速：好地址立刻返回，
  // 坏地址在后台超时自生自灭，不拖累用户。
  const all = [...new Set([...local, ...doh])];
  if (all.length === 0) throw new Error(`无法解析 ${url.hostname}`);
  return raceAddresses(all);
}

/** Cloudflare DoH：本机 DNS 不可信时的兜底。 */
async function resolveViaDoh(hostname) {
  const query = `https://1.1.1.1/dns-query?name=${encodeURIComponent(hostname)}&type=A`;
  const data = await new Promise((resolve, reject) => {
    const request = httpsRequest(
      query,
      { headers: { accept: "application/dns-json" }, timeout: 4000 },
      (response) => {
        let raw = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => (raw += chunk));
        response.on("end", () => {
          try {
            resolve(JSON.parse(raw));
          } catch {
            reject(new Error("DoH 返回的不是 JSON"));
          }
        });
      },
    );
    request.on("timeout", () => request.destroy(new Error("DoH 超时")));
    request.on("error", reject);
    request.end();
  });

  return (data?.Answer ?? []).filter((row) => row.type === 1).map((row) => row.data);
}
