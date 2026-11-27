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
// 用户数据全部存在浏览器侧 localStorage，宿主这里不存任何内容。

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { lookup } from "node:dns/promises";

export const name = "dsh-glance";

const PACKAGE_ROOT = dirname(fileURLToPath(import.meta.url));

// 前端是 Vite 构建产物：源码在 src/，产物在 dist/client.js。
// 没产物时路由会明确报错（提示先 npm run build），而不是悄悄读到旧文件。
const CLIENT_FILE = join(PACKAGE_ROOT, "dist", "client.js");

const ROUTE_PREFIX = "/dsh-glance";
const CLIENT_PATH = `${ROUTE_PREFIX}/client.js`;
// 注意：注册用的前缀不能带尾斜杠 —— 宿主按 `pathname === prefix || startsWith(prefix + "/")`
// 匹配，带斜杠会拼成 `page//xxx`，永远命中不了。
const PAGE_PREFIX = `${ROUTE_PREFIX}/page`;
// 但生成地址时要带斜杠。
const PAGE_BASE = `${PAGE_PREFIX}/`;

// 代理：抓页面替用户看。只允许常见协议，其余一律拒绝。
const PROXY_TIMEOUT_MS = 20_000;
const PROXY_MAX_BYTES = 8 * 1024 * 1024;
const PROXY_MAX_REDIRECTS = 5;
const PROXY_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** 这些响应头必须剥掉：前三个是禁止嵌入，后几个会让内容编码对不上。 */
const STRIP_HEADERS = new Set([
  "x-frame-options",
  "content-security-policy",
  "content-security-policy-report-only",
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
]);

/** 内联行：自己建 <script src>、自己吞 onerror，路由不在就静默失败。 */
const INJECT_ROW_TEXT =
  "(function(){try{var d=document.body||document.head||document.documentElement;if(!d)return;" +
  `var s=document.createElement("script");s.src="${CLIENT_PATH}";` +
  "s.onerror=function(){};d.appendChild(s)}catch(e){}})()";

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

    // —— 网页代理：把目标站抓回来，剥掉禁止嵌入的头，再补 <base> ——
    // 前缀路由，因为同一页面里的子资源也要走这里。
    disposeRoutes.push(
      scroll.webServer.register({
        kind: "prefix",
        path: PAGE_PREFIX,
        handler: async (req, res) => {
          if (rejected(req, res)) return;
          const target = targetFrom(req.url);
          if (!target) {
            sendFailure(res, "无法解析目标地址", 400);
            return;
          }
          try {
            await proxyPage(target, res, ctx);
          } catch (err) {
            ctx.logger?.warn?.(`dsh-glance: 代理失败 ${target}: ${err.message}`);
            sendFailure(res, `抓取失败：${err.message}`, 502);
          }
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

    ctx.logger?.info?.(`dsh-glance: 已挂载于 ${ROUTE_PREFIX}`);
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
function guardRequest(req) {
  const method = String(req?.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return 405;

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
// 网页代理
// ——————————————————————————————————————————————

/**
 * 从请求路径里解出目标 URL。
 *
 * 客户端用 base64url 编码整个地址（见 src/lib/proxy-url.js）：
 *   /dsh-glance/page/aHR0cHM6Ly9leGFtcGxlLmNvbS8
 * 用 base64 而不是 encodeURIComponent，是因为编码后只含 [A-Za-z0-9_-]，
 * 不会和路径分隔符、查询串打架。
 */
function targetFrom(rawUrl) {
  const path = String(rawUrl ?? "");
  const index = path.indexOf(PAGE_BASE);
  if (index < 0) return null;

  // 拿到 PAGE_PREFIX 之后的部分，去掉查询串（查询串已经编进 base64 了）
  let token = path.slice(index + PAGE_BASE.length);
  const query = token.indexOf("?");
  if (query >= 0) token = token.slice(0, query);
  if (!token) return null;

  try {
    let b64 = token.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const decoded = Buffer.from(b64, "base64").toString("utf8");
    const url = new URL(decoded);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.href;
  } catch {
    return null;
  }
}

/**
 * 抓取并返回代理后的页面。
 *
 * 三件必须做的事：
 *   ① 剥掉 X-Frame-Options / CSP，否则 iframe 里显示不出来
 *   ② 注入 <base href="原站路径">，让页面里的相对路径指向原站
 *   ③ 把 <a href> 改写成走代理，这样点站内链接不会跳出去
 *
 * ② 是关键：不做的话 CSS/图片/JS 全部 404，页面会白屏。
 */
async function proxyPage(target, res, ctx) {
  const result = await fetchWithRedirects(target, 0);
  const { status, headers, body, finalUrl } = result;

  const contentType = String(headers["content-type"] ?? "");
  const isHtml = contentType.includes("text/html") || contentType.includes("application/xhtml");

  const outHeaders = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!STRIP_HEADERS.has(key.toLowerCase())) outHeaders[key] = value;
  }
  // 代理出来的页面本身也是同源的，允许它用同源策略
  outHeaders["cache-control"] = "no-store";
  outHeaders["x-content-type-options"] = "nosniff";

  let payload = body;
  if (isHtml) {
    payload = Buffer.from(rewriteHtml(body.toString("utf8"), finalUrl), "utf8");
  }
  outHeaders["content-length"] = String(payload.byteLength);

  res.writeHead(status, outHeaders);
  res.end(payload);
}

/** 跟随重定向，最多 PROXY_MAX_REDIRECTS 次。 */
async function fetchWithRedirects(target, depth) {
  const response = await requestOnce(target);

  const location = response.headers.location;
  if (response.status >= 300 && response.status < 400 && location) {
    if (depth >= PROXY_MAX_REDIRECTS) throw new Error("重定向次数过多");
    const next = new URL(location, target).href;
    return fetchWithRedirects(next, depth + 1);
  }
  return { ...response, finalUrl: target };
}

/** 发一次请求，带 DNS 回退（这台机器的 DNS 会把部分站点指到黑洞）。 */
async function requestOnce(target) {
  const url = new URL(target);
  const secure = url.protocol === "https:";
  const send = secure ? httpsRequest : httpRequest;

  const options = {
    method: "GET",
    headers: {
      // 连着 IP 直连，必须显式写 Host，否则服务器不知道要哪个虚拟主机，
      // 会把请求判定为未知站点并不断重定向（github 就是这么循环的）。
      host: url.host,
      "user-agent": PROXY_UA,
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
      // 不接压缩：省得自己解 gzip/br，也简化了 content-length 处理
      "accept-encoding": "identity",
    },
  };

  // 系统解析失败时用 DoH 兜底
  let addresses = null;
  try {
    const found = await lookup(url.hostname, { all: true });
    addresses = found.map((entry) => entry.address);
  } catch {
    addresses = await resolveViaDoh(url.hostname);
  }
  if (!addresses || addresses.length === 0) throw new Error(`无法解析 ${url.hostname}`);

  const attempt = (index) =>
    new Promise((resolve, reject) => {
      const address = addresses[index];
      const request = send(
        {
          ...options,
          host: address,
          servername: url.hostname, // SNI 用域名，证书校验照常
          path: url.pathname + url.search,
          timeout: PROXY_TIMEOUT_MS,
        },
        (response) => {
          const chunks = [];
          let size = 0;
          response.on("data", (chunk) => {
            size += chunk.byteLength;
            if (size > PROXY_MAX_BYTES) {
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
      request.on("error", (err) => {
        if (index + 1 < addresses.length) {
          attempt(index + 1).then(resolve, reject);
        } else {
          reject(err);
        }
      });
      request.end();
    });

  return attempt(0);
}

/** Cloudflare DoH：拿 A 记录，绕开被污染的本地解析。 */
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
          } catch (err) {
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

/**
 * 改写 HTML：
 *   ① head 里插 <base>，相对路径重新指向原站
 *   ② <a href> 改写成走代理，点站内链接不跳出小窗
 *
 * 不做 CSS/JS 里的 URL 重写 —— <base> 已经覆盖了绝大多数情况。
 */
function rewriteHtml(html, baseUrl) {
  const base = new URL(baseUrl);

  // ① <base>：必须在所有相对引用之前，所以插在 <head> 开标签后
  const baseTag = `<base href="${escapeAttr(base.href)}">`;
  let out = /<head[^>]*>/i.test(html)
    ? html.replace(/<head[^>]*>/i, (tag) => tag + baseTag)
    : baseTag + html;

  // ② 链接改写：只动 <a href>，别碰 src（src 靠 base 就够，改写会让浏览器
  //    以为是跨域脚本而增加复杂度）
  out = out.replace(/<a\b([^>]*?)\bhref\s*=\s*(["'])([^"']*)\2/gi, (match, before, quote, href) => {
    if (/^(?:javascript|mailto|tel|data|blob):/i.test(href)) return match;
    if (href.startsWith("#")) return match;
    let absolute;
    try {
      absolute = new URL(href, base).href;
    } catch {
      return match;
    }
    if (absolute.startsWith("http://127.0.0.1") || absolute.startsWith("http://localhost")) return match;
    const token = Buffer.from(absolute, "utf8")
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    return `<a${before}href=${quote}${PAGE_BASE}${token}${quote}`;
  });

  return out;
}

function escapeAttr(value) {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}
