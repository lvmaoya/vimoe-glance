// 冒烟测试：不打真实网络以外的桩，直接驱动插件的 apply()，
// 用假 ctx 捕获路由，再用假 req/res 打真实上游。
//
//   node test.mjs

import { apply, name } from "./index.js";

let failures = 0;

function check(label, condition, detail) {
  if (condition) {
    console.log(`  ok   ${label}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${label}${detail === undefined ? "" : ` — ${detail}`}`);
  }
}

// ——————————————————————————————————————————————
// 假 ctx：只实现插件用到的那几样
// ——————————————————————————————————————————————

const routes = new Map();
const listeners = new Map();

const ctx = {
  logger: { info() {}, warn: (message) => console.log(`  warn ${message}`) },
  on(event, listener) {
    if (!listeners.has(event)) listeners.set(event, []);
    listeners.get(event).push(listener);
    return () => {
      const list = listeners.get(event);
      const at = list.indexOf(listener);
      if (at !== -1) list.splice(at, 1);
    };
  },
  effect(run, label) {
    const dispose = run();
    void dispose;
    void label;
  },
  inject(_deps, callback) {
    callback(ctx);
  },
};
ctx.effect = (run) => {
  const dispose = run();
  return { dispose };
};

function mount() {
  const webServer = {
    register(route) {
      routes.set(route.path, route.handler);
      return () => routes.delete(route.path);
    },
  };
  const scroll = Object.create(ctx);
  scroll.webServer = webServer;
  scroll.effect = ctx.effect;
  scroll.inject = ctx.inject;
  scroll.on = ctx.on;
  ctx.inject = (_deps, callback) => callback(scroll);
  apply(ctx);
}

// ——————————————————————————————————————————————
// 假 req/res
// ——————————————————————————————————————————————

function makeRes() {
  const chunks = [];
  const response = {
    statusCode: 0,
    headers: {},
    writeHead(code, headers) {
      response.statusCode = code;
      Object.assign(response.headers, headers ?? {});
      return response;
    },
    end(body) {
      if (body !== undefined) chunks.push(Buffer.isBuffer(body) ? body : Buffer.from(String(body)));
      response.body = Buffer.concat(chunks);
    },
  };
  return response;
}

async function hit(path, { method = "GET", host = "127.0.0.1:43120", extra = {} } = {}) {
  const handler = routes.get(path.split("?")[0]);
  if (handler === undefined) throw new Error(`route not registered: ${path}`);
  const res = makeRes();
  await handler({ method, url: path, headers: { host, ...extra } }, res);
  return res;
}

function json(response) {
  try {
    return JSON.parse(response.body.toString("utf8"));
  } catch (err) {
    return null;
  }
}

// ——————————————————————————————————————————————
// 跑
// ——————————————————————————————————————————————

console.log(`\n${name}\n`);

mount();

check("注册了四个 API 路由 + 前端脚本", routes.size === 5, `实际 ${routes.size}: ${[...routes.keys()].join(", ")}`);
check("注入行已登记", (listeners.get("webserver/index-inject") ?? []).length === 1);

// 注入行只推一条
{
  const table = [];
  for (const listener of listeners.get("webserver/index-inject") ?? []) listener(table);
  check("注入行推入一条 script 行", table.length === 1 && table[0].kind === "script", JSON.stringify(table));
  for (const listener of listeners.get("webserver/index-inject") ?? []) listener(table);
  check("重复收集不重复推", table.length === 1);
}

// 前端脚本可取
{
  const response = await hit("/dsh-glance/client.js");
  check("client.js 200", response.statusCode === 200, String(response.statusCode));
  check(
    "client.js 是 JS",
    String(response.headers["content-type"] ?? "").includes("javascript"),
    response.headers["content-type"],
  );
  check("client.js 非空", response.body.length > 50_000, `${response.body.length} 字节`);
}

// 筛选结构（纯本地常量，不碰上游）
{
  const response = await hit("/dsh-glance/api/feeds");
  const payload = json(response);
  check("筛选结构 200", response.statusCode === 200, String(response.statusCode));
  const groups = payload?.groups ?? [];
  check("有分组", groups.length >= 5, `实际 ${groups.length}`);
  check(
    "首两项是 最热 / 最新",
    groups[0]?.id === "hot" && groups[1]?.id === "latest",
    groups.slice(0, 2).map((g) => g.id).join(","),
  );
  // 热榜 / 最新 用同名 child 表示「自己就是选项」，与节点分组同构
  const nodeGroups = groups.filter((g) => (g.children ?? []).length > 0);
  const nodeCount = nodeGroups.reduce((sum, g) => sum + g.children.length, 0);
  check("节点分组与节点数", nodeGroups.length >= 4 && nodeCount >= 30, `${nodeGroups.length} 组 / ${nodeCount} 节点`);
  check(
    "热榜与最新自身可选",
    groups[0]?.children?.[0]?.id === "hot" && groups[1]?.children?.[0]?.id === "latest",
    `${JSON.stringify(groups[0]?.children)} / ${JSON.stringify(groups[1]?.children)}`,
  );
  check(
    "节点 id 合法",
    nodeGroups.every((g) => g.children.every((c) => /^[a-z0-9][a-z0-9-]*$/.test(c.id))),
    "全部通过",
  );
  check(
    "每个节点都有标签",
    nodeGroups.every((g) => g.children.every((c) => typeof c.label === "string" && c.label.length > 0)),
    "全部通过",
  );
}

// 列表：走 JSON API
{
  const response = await hit("/dsh-glance/api/feed?id=hot");
  const payload = json(response);
  check("最热 200", response.statusCode === 200, String(response.statusCode));
  check("最热 ok:true", payload?.ok === true, response.body.toString("utf8").slice(0, 160));
  check("最热有条目", Array.isArray(payload?.items) && payload.items.length > 0, `items=${payload?.items?.length}`);
  const first = payload?.items?.[0];
  check("条目带 id / 标题", Number(first?.id) > 0 && String(first?.title ?? "").length > 0, JSON.stringify(first));
  check("条目带节点与作者字段", "node" in (first ?? {}) && "author" in (first ?? {}), JSON.stringify(Object.keys(first ?? {})));
}

// 节点列表：每个节点固定 10 条（API 上限，实测）
{
  const node = json(await hit("/dsh-glance/api/feed?id=claude"));
  check("节点 200", node?.ok === true, JSON.stringify(node).slice(0, 120));
  check("节点有内容", (node?.items ?? []).length > 0, `items=${(node?.items ?? []).length}`);
  // 多个不同节点应返回不同内容
  const py = json(await hit("/dsh-glance/api/feed?id=python"));
  const a = (node?.items ?? [])[0]?.id;
  const b = (py?.items ?? [])[0]?.id;
  check("不同节点返回不同内容", a !== undefined && b !== undefined && a !== b, `${a} vs ${b}`);
}

// 白名单：非法 id 回落最热，不拼任意路径
{
  const response = await hit("/dsh-glance/api/feed?id=../../etc/passwd");
  const payload = json(response);
  check("非法筛选 id 回落到最热", response.statusCode === 200 && payload?.ok === true, `${response.statusCode}`);
}

// 正文 + 回复（先拿一条 id）
let topicId = 0;
{
  const list = json(await hit("/dsh-glance/api/feed?id=latest"))?.items ?? [];
  topicId = list[0]?.id ?? 0;
  const response = await hit(`/dsh-glance/api/topic?id=${topicId}`);
  const payload = json(response);
  check("正文 200", response.statusCode === 200, String(response.statusCode));
  // 标题必须有；正文 HTML 可能为空（刚发布的主题没有正文），所以只断言字段存在
  check(
    "正文有标题与 html 字段",
    String(payload?.title ?? "").length > 0 && typeof payload?.html === "string",
    JSON.stringify(payload)?.slice(0, 200),
  );

  const replies = json(await hit(`/dsh-glance/api/replies?topicId=${topicId}`));
  check("回复 ok", replies?.ok === true, JSON.stringify(replies)?.slice(0, 200));
}

// 信任栅栏
{
  const remote = await hit("/dsh-glance/api/feed?id=hot", { host: "example.com" });
  check("非回环 Host 被拒", remote.statusCode === 403, String(remote.statusCode));

  const crossSite = await hit("/dsh-glance/api/feed?id=hot", { extra: { "sec-fetch-site": "cross-site" } });
  check("跨站标记被拒", crossSite.statusCode === 403, String(crossSite.statusCode));

  const crossOrigin = await hit("/dsh-glance/api/feed?id=hot", { extra: { origin: "https://evil.example" } });
  check("跨源 Origin 被拒", crossOrigin.statusCode === 403, String(crossOrigin.statusCode));

  const sameOrigin = await hit("/dsh-glance/api/feed?id=hot", { extra: { origin: "http://127.0.0.1:43120" } });
  check("同源 Origin 放行", sameOrigin.statusCode === 200, String(sameOrigin.statusCode));

  const post = await hit("/dsh-glance/api/feed?id=hot", { method: "POST" });
  check("写方法被拒", post.statusCode === 405, String(post.statusCode));

  const badId = await hit("/dsh-glance/api/topic?id=../etc/passwd");
  check("非法 id 被拒", badId.statusCode === 502 || badId.statusCode === 400, String(badId.statusCode));

}

// 缓存：第二次应当命中缓存（不发上游），用耗时粗略判断
{
  const started = Date.now();
  await hit("/dsh-glance/api/feed?id=hot");
  const elapsed = Date.now() - started;
  check("最热二次命中缓存", elapsed < 150, `${elapsed}ms`);
}

console.log(failures === 0 ? "\n全部通过\n" : `\n${failures} 项失败\n`);
process.exitCode = failures === 0 ? 0 : 1;
