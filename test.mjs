// 数据层测试：纯函数，不碰网络也不碰 DOM。
//
//   node test.mjs

import { readFileSync } from "node:fs";
import { installDom } from "./test-dom.mjs";
import { MIN_HEIGHT, MIN_WIDTH, HEAD_HEIGHT, clampGeometry, moveBy, resizeBy } from "./src/lib/geometry.js";

installDom();
const { htmlToText, parseFeed, relativeTime } = await import("./src/lib/feed.js");
const { renderRich, richToText } = await import("./src/lib/rich.js");
import * as T from "./src/lib/todos.js";

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = "") => {
  if (cond) {
    pass += 1;
    console.log("  ok   " + name);
  } else {
    fail += 1;
    console.log("  FAIL " + name + (detail ? " — " + detail : ""));
  }
};

let d = T.emptyData();
ok("初始为空", d.todos.length === 0);

d = T.addTodo(d, "写文档");
d = T.addTodo(d, "买牛奶");
ok("加了 2 条", d.todos.length === 2, d.todos.length);
ok("新的在最上面", d.todos[0].text === "买牛奶", d.todos[0].text);
ok("空白不添加", T.addTodo(d, "   ").todos.length === 2);
ok("超长截断", T.addTodo(d, "x".repeat(600)).todos[0].text.length === 500);

const id = d.todos[0].id;
d = T.toggleTodo(d, id);
ok("勾选完成", d.todos.find((t) => t.id === id).done === true);
d = T.toggleTodo(d, id);
ok("再点取消", d.todos.find((t) => t.id === id).done === false);

d = T.updateTodo(d, id, { text: "买牛奶和面包" });
ok("改文字", d.todos.find((t) => t.id === id).text === "买牛奶和面包");
ok(
  "改文字去掉首尾空格",
  T.updateTodo(d, id, { text: "  空格  " }).todos.find((t) => t.id === id).text === "空格",
);

// —— 拖动排序：数组顺序就是显示顺序 ——
const order = (x) => x.todos.map((t) => t.text).join(",");
let s = T.emptyData();
s = T.addTodo(s, "A");
s = T.addTodo(s, "B");
s = T.addTodo(s, "C");
ok("初始顺序 C,B,A", order(s) === "C,B,A", order(s));

const aId = s.todos.find((t) => t.text === "A").id;
ok("把 A 拖到最前", order(T.moveTodo(s, aId, 0)) === "A,C,B", order(T.moveTodo(s, aId, 0)));
ok("把 A 拖到中间", order(T.moveTodo(s, aId, 1)) === "C,A,B", order(T.moveTodo(s, aId, 1)));
ok("把 A 拖到末尾", order(T.moveTodo(s, aId, 3)) === "C,B,A", order(T.moveTodo(s, aId, 3)));

const cId = s.todos.find((t) => t.text === "C").id;
ok("往下拖一格", order(T.moveTodo(s, cId, 1)) === "B,C,A", order(T.moveTodo(s, cId, 1)));

// 下标越界不该炸
ok("负下标收敛", order(T.moveTodo(s, aId, -5)) === "A,C,B", order(T.moveTodo(s, aId, -5)));
ok("超长下标收敛", order(T.moveTodo(s, aId, 99)) === "C,B,A", order(T.moveTodo(s, aId, 99)));
ok("未知 id 原样返回", T.moveTodo(s, "nope", 0) === s);

// —— 其余 ——
let cl = T.emptyData();
cl = T.addTodo(cl, "x");
cl = T.toggleTodo(cl, cl.todos[0].id);
ok("清空已完成", T.clearDone(cl).todos.length === 0);
ok("计数只看未完成", T.remainingCount(cl) === 0);
ok("已完成计数", T.doneCount(cl) === 1);

let rm = T.emptyData();
rm = T.addTodo(rm, "删我");
ok("删除", T.removeTodo(rm, rm.todos[0].id).todos.length === 0);

// ——————————————————————————————
// 面板几何
// ——————————————————————————————
console.log("\n【面板几何】");
const V = { width: 1400, height: 900 };

// 最小尺寸
let g = clampGeometry({left:100,top:100,width:100,height:100}, "resize", V);
ok("宽度不小于最小值", g.width===MIN_WIDTH, g.width);
ok("高度不小于最小值", g.height===MIN_HEIGHT, g.height);

// 不能超出视口
g = clampGeometry({left:100,top:100,width:5000,height:5000}, "resize", V);
ok("宽度不超过视口", g.width <= V.width-8, g.width);
ok("高度不超过视口", g.height <= V.height-8, g.height);

// 拖动：只保证标题栏可见
g = clampGeometry({left:100,top:2000,width:420,height:520}, "move", V);
ok("拖动时 top 不越过标题栏高度", g.top <= V.height-HEAD_HEIGHT, g.top);
ok("拖动时 top 不为负", g.top >= 0, g.top);
ok("拖动时 left 为负被收敛", clampGeometry({left:-500,top:0,width:420,height:520},"move",V).left===0);

// 缩放时整个面板都要在视口内
g = clampGeometry({left:1300,top:800,width:420,height:520}, "resize", V);
ok("缩放时 left 保证面板完整", g.left + g.width <= V.width, `${g.left}+${g.width}=${g.left+g.width} vs ${V.width}`);
ok("缩放时 top 保证面板完整", g.top + g.height <= V.height, `${g.top}+${g.height} vs ${V.height}`);

// 贴边状态（null）要保留
g = clampGeometry({left:null,top:null,width:420,height:520}, "move", V);
ok("null 位置保持 null（贴右下角）", g.left===null && g.top===null, JSON.stringify(g));

// moveBy
g = moveBy({left:100,top:100,width:420,height:520}, 50, 30, V);
ok("右下移动正确", g.left===150 && g.top===130, JSON.stringify(g));
g = moveBy({left:0,top:0,width:420,height:520}, -100, -100, V);
ok("左上越界收敛到 0", g.left===0 && g.top===0, JSON.stringify(g));

// resizeBy
g = resizeBy({left:100,top:100,width:420,height:520}, "e", 100, 0, V);
ok("往东变宽", g.width===520 && g.left===100, JSON.stringify(g));
g = resizeBy({left:100,top:100,width:420,height:520}, "s", 0, 100, V);
ok("往南变高", g.height===620 && g.top===100, JSON.stringify(g));
g = resizeBy({left:100,top:100,width:420,height:520}, "w", -50, 0, V);
ok("往西：宽度增加且左边左移", g.width===470 && g.left===50, JSON.stringify(g));
g = resizeBy({left:100,top:100,width:420,height:520}, "n", 0, -50, V);
ok("往北：高度增加且上边上移", g.height===570 && g.top===50, JSON.stringify(g));
g = resizeBy({left:100,top:100,width:420,height:520}, "nw", -50, -50, V);
ok("左上角同时生效", g.width===470 && g.height===570 && g.left===50 && g.top===50, JSON.stringify(g));
g = resizeBy({left:100,top:100,width:420,height:520}, "se", 9999, 9999, V);
ok("东南放大被视口限制", g.width <= V.width-8 && g.height <= V.height-8, JSON.stringify(g));
g = resizeBy({left:100,top:100,width:MIN_WIDTH,height:MIN_HEIGHT}, "e", -999, 0, V);
ok("缩到最小不再变小", g.width===MIN_WIDTH, g.width);

// ——————————————————————————————
// Feed 解析（用真实抓下来的夹具）
// ——————————————————————————————
console.log("\n【Feed 解析】");
{
  // —— Atom（V2EX） ——
  const atom = parseFeed(readFileSync("test-fixtures/v2ex-atom.xml", "utf8"));
  ok("Atom 能解析出条目", atom.items.length > 40, String(atom.items.length));
  ok("Atom 读到 feed 标题", atom.title === "V2EX", atom.title);

  const first = atom.items[0];
  ok("Atom 条目有标题", !!first.title && first.title !== "（无标题）", first.title?.slice(0, 30));
  ok("Atom 条目有链接", first.link.startsWith("https://www.v2ex.com/t/"), first.link);
  ok("Atom 条目有日期", !Number.isNaN(new Date(first.date).getTime()), first.date);
  ok("Atom 条目有作者", !!first.author, first.author);
  // 不同帖子正文长短差别很大（16 ~ 19901 字符），所以看整体而不是首条
  const lens = atom.items.map((i) => i.content.length);
  ok("Atom 条目带正文", lens.filter((n) => n > 0).length === lens.length, "有正文的条数=" + lens.filter((n) => n > 0).length);
  ok("Atom 有长文条目", Math.max(...lens) > 1000, "最长=" + Math.max(...lens));
  ok("Atom id 唯一", new Set(atom.items.map((i) => i.id)).size === atom.items.length);

  // —— RSS 2.0（sspai） ——
  const rss = parseFeed(readFileSync("test-fixtures/sspai-rss.xml", "utf8"));
  ok("RSS 能解析出条目", rss.items.length >= 1, String(rss.items.length));
  ok("RSS 条目有标题", !!rss.items[0].title, rss.items[0].title?.slice(0, 30));
  ok("RSS 条目有链接", rss.items[0].link.startsWith("http"), rss.items[0].link?.slice(0, 40));

  // —— 坏输入 ——
  let threw = false;
  try { parseFeed("<!DOCTYPE html><html><body>not a feed</body></html>"); } catch { threw = true; }
  ok("非 feed 内容会报错", threw);

  // —— 命名空间前缀（真实崩过一次） ——
  {
    const zb = parseFeed(readFileSync("test-fixtures/zhoubao-rss.xml", "utf8"));
    ok("带 dc: 命名空间的源能解析", zb.items.length > 5, String(zb.items.length));
    ok("读到该源标题", zb.title === "潮流周刊", zb.title);
    ok("条目有日期", !Number.isNaN(new Date(zb.items[0].date).getTime()), zb.items[0].date);
    ok("条目有正文", zb.items[0].content.length > 500, "长度=" + zb.items[0].content.length);

    // 这份源把 HTML 转义了一层，不先解码的话正文会显示成 &lt;img
    const body = htmlToText(zb.items[0].content);
    ok("转义过的正文能还原", !/&lt;|&gt;|&quot;/.test(body), body.slice(0, 60));
    ok("还原后没有标签残留", !/<[a-z]/i.test(body), body.slice(0, 60));
    ok("正文有实际内容", body.length > 100, "长度=" + body.length);
  }

}

console.log("\n【HTML 转文本】");
{
  ok("去掉标签", htmlToText("<p>你好</p>").includes("你好") && !htmlToText("<p>你好</p>").includes("<p>"));
  ok("段落之间换行", /\n/.test(htmlToText("<p>一</p><p>二</p>")), JSON.stringify(htmlToText("<p>一</p><p>二</p>")));
  ok("丢弃 script", !htmlToText("<p>a</p><script>alert(1)</script>").includes("alert"));
  ok("丢弃 style", !htmlToText("<style>.x{color:red}</style><p>a</p>").includes("color"));
  ok("空输入给空串", htmlToText("") === "");
  ok("压缩多余空行", !/\n{3,}/.test(htmlToText("<p>a</p><br><br><br><p>b</p>")));
}

console.log("\n【相对时间】");
{
  const now = new Date("2026-11-27T12:00:00Z").getTime();
  ok("刚刚", relativeTime("2026-11-27T11:59:40Z", now) === "刚刚");
  ok("分钟前", relativeTime("2026-11-27T11:30:00Z", now) === "30 分钟前", relativeTime("2026-11-27T11:30:00Z", now));
  ok("小时前", relativeTime("2026-11-27T09:00:00Z", now) === "3 小时前", relativeTime("2026-11-27T09:00:00Z", now));
  ok("昨天", relativeTime("2026-11-26T06:00:00Z", now) === "昨天", relativeTime("2026-11-26T06:00:00Z", now));
  ok("几天前", relativeTime("2026-11-24T12:00:00Z", now) === "3 天前", relativeTime("2026-11-24T12:00:00Z", now));
  ok("超过一周给日期", /月.*日/.test(relativeTime("2026-11-01T12:00:00Z", now)), relativeTime("2026-11-01T12:00:00Z", now));
  ok("空值给空串", relativeTime("", now) === "");
  ok("坏日期给空串", relativeTime("not-a-date", now) === "");
}

// ——————————————————————————————
// 富文本渲染（白名单安全）
// ——————————————————————————————
console.log("\n【富文本渲染】");
{
  // React 的 createElement 产物：{type, props:{children}}
  const asArray = (x) => (Array.isArray(x) ? x : x === undefined || x === null ? [] : [x]);
  const collect = (nodes, acc = []) => {
    for (const node of asArray(nodes)) {
      if (typeof node === "string") continue;
      if (!node || typeof node !== "object") continue;
      if (node.type) acc.push(node.type);
      collect(node.props?.children, acc);
    }
    return acc;
  };

  const tags = (html) => collect(renderRich(html));

  // —— 保留的标签 ——
  ok("保留段落", tags("<p>a</p>").includes("p"));
  ok("保留强调", tags("<p><strong>a</strong></p>").includes("strong"));
  ok("保留行内代码", tags("<p><code>x</code></p>").includes("code"));
  ok("保留代码块", tags("<pre><code>x</code></pre>").includes("pre"));
  ok("保留列表", tags("<ul><li>a</li></ul>").includes("li"));
  ok("保留标题", tags("<h2>a</h2>").includes("h2"));
  ok("保留引用", tags("<blockquote>a</blockquote>").includes("blockquote"));
  ok("保留图片", tags('<img src="https://a.com/x.png">').includes("img"));
  ok("保留表格", tags("<table><tr><td>a</td></tr></table>").includes("table"));

  // —— 安全：这些绝不能出现 ——
  ok("挡掉 script", !tags("<script>alert(1)</script>").includes("script"));
  ok("挡掉 style", !tags("<style>.x{}</style>").includes("style"));
  ok("挡掉 iframe", !tags('<iframe src="https://evil.com"></iframe>').includes("iframe"));
  ok("挡掉 form", !tags("<form><input></form>").includes("form"));
  ok("挡掉 object", !tags("<object></object>").includes("object"));

  // —— 危险协议 ——
  const findLink = (html) => {
    const walk = (nodes) => {
      for (const node of asArray(nodes)) {
        if (!node || typeof node !== "object") continue;
        if (node.type === "a" && node.props?.href) return node.props.href;
        const found = walk(node.props?.children);
        if (found) return found;
      }
      return null;
    };
    return walk(renderRich(html));
  };
  ok("挡掉 javascript: 链接", findLink('<a href="javascript:alert(1)">x</a>') === null);
  ok("挡掉 data:text 链接", findLink('<a href="data:text/html,<script>x</script>">x</a>') === null);
  ok("保留 http 链接", findLink('<a href="https://a.com/x">x</a>') === "https://a.com/x");
  ok("外链带 noreferrer", (() => {
    const walk = (nodes) => {
      for (const node of asArray(nodes)) {
        if (!node || typeof node !== "object") continue;
        if (node.type === "a" && node.props?.href) return node.props;
        const f = walk(node.props?.children);
        if (f) return f;
      }
      return null;
    };
    const p = walk(renderRich('<a href="https://a.com">x</a>'));
    return p?.target === "_blank" && /noreferrer/.test(p?.rel ?? "");
  })());

  // —— 不认识的标签：内容不能丢 ——
  {
    // 不认识的标签降级成 Fragment，直接递归取出文本比对
    const texts = (nodes, acc = []) => {
      for (const node of Array.isArray(nodes) ? nodes : nodes == null ? [] : [nodes]) {
        if (typeof node === "string") { acc.push(node); continue; }
        if (!node || typeof node !== "object") continue;
        texts(node.props?.children, acc);
      }
      return acc.join("");
    };
    const got = texts(renderRich("<article><p>正文在这里</p></article>"));
    ok("不认识的标签保留内容", got.includes("正文在这里"), JSON.stringify(got));
  }

  // —— 真实数据 ——
  {
    const zb = parseFeed(readFileSync("test-fixtures/v2ex-atom.xml", "utf8"));
    const withCode = zb.items.find((i) => /<code/.test(i.content));
    if (withCode) {
      const t = tags(withCode.content);
      ok("真实条目里代码块被保留", t.includes("code") || t.includes("pre"), JSON.stringify(t.slice(0, 8)));
    } else {
      ok("真实条目里代码块被保留", true, "（本条无代码）");
    }
    ok("真实条目能渲染", renderRich(withCode?.content)?.length > 0);
  }

  // —— 空值 ——
  ok("空输入返回 null", renderRich("") === null);
  ok("htmlToText 与 richToText 一致", htmlToText("<p>a</p>") === richToText("<p>a</p>"));
}

console.log("\n结果:", pass, "通过 /", fail, "失败");
process.exit(fail ? 1 : 0);
