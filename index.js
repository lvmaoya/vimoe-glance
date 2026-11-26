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

export const name = "dsh-glance";

const PACKAGE_ROOT = dirname(fileURLToPath(import.meta.url));

// 前端是 Vite 构建产物：源码在 src/，产物在 dist/client.js。
// 没产物时路由会明确报错（提示先 npm run build），而不是悄悄读到旧文件。
const CLIENT_FILE = join(PACKAGE_ROOT, "dist", "client.js");

const ROUTE_PREFIX = "/dsh-glance";
const CLIENT_PATH = `${ROUTE_PREFIX}/client.js`;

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
