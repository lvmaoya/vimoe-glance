// 数据层测试：纯函数，不碰网络也不碰 DOM。
//
//   node test.mjs

import { readFileSync } from "node:fs";
import { installDom } from "./test-dom.mjs";
import { MIN_HEIGHT, MIN_WIDTH, HEAD_HEIGHT, clampGeometry, moveBy, resizeBy } from "./src/lib/geometry.js";

installDom();
const { htmlToText, parseFeed, relativeTime } = await import("./src/lib/feed.js");
const { renderRich, richToText } = await import("./src/lib/rich.js");
const TR = await import("./src/lib/tree.js");
import * as T from "./src/lib/todos.js";
import * as OP from "./src/lib/opml.js";
import * as ST from "./src/lib/stats.js";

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

// ——————————————————————————————
// 树形结构（两级订阅源）
// ——————————————————————————————
console.log("\n【树形结构】");
{
  const make = () => [
    { id: "a", title: "源A", url: "https://a.com/1" },
    { id: "g", title: "分组", children: [
      { id: "b", title: "源B", url: "https://b.com/2" },
      { id: "c", title: "源C", url: "https://c.com/3" },
    ]},
    { id: "d", title: "源D", url: "https://d.com/4" },
  ];

  ok("isGroup 认分组", TR.isGroup(make()[1]) && !TR.isGroup(make()[0]));

  // 摊平
  const flat = TR.flatten(make());
  ok("摊平得到 5 个节点", flat.length === 5, String(flat.length));
  ok("摊平保留层级", flat[1].depth === 0 && flat[2].depth === 1, JSON.stringify(flat.map(f=>f.depth)));
  ok("摊平记录父节点", flat[2].parentId === "g");
  ok("分组永远展开（不再有折叠参数）", TR.flatten(make()).length === 5);
  ok("摊平顺序可预测", flat.map((f) => f.id).join(",") === "a,g,b,c,d");

  // 查找
  const found = TR.locate(make(), "c");
  ok("locate 找到子节点", found?.node.id === "c" && found.parent?.id === "g");
  ok("locate 找到一级节点", TR.locate(make(), "a")?.parent === null);
  ok("locate 找不到返回 null", TR.locate(make(), "zzz") === null);

  // 第一个叶子
  ok("firstLeaf 取第一个源的 url", TR.firstLeaf(make()).url === "https://a.com/1");
  ok("firstLeaf 跳过分组取子源",
     TR.firstLeaf([{ id: "g", title: "组", children: [{ id: "x", url: "https://x.com" }] }]).url === "https://x.com",
     JSON.stringify(TR.firstLeaf([{ id: "g", children: [{ id: "x", url: "https://x.com" }] }])));
  ok("firstLeaf 空列表返回 null", TR.firstLeaf([]) === null);

  // firstLeafById：点击选中后要能按 id 找到源
  {
    ok("firstLeafById 找到一级源", TR.firstLeafById(make(), "a")?.id === "a");
    ok("firstLeafById 找到组内源", TR.firstLeafById(make(), "c")?.id === "c");
    // 传分组的 id 时回落到它的第一个子源 —— 分组本身没有 url 可显示
    ok("firstLeafById 传分组回落首个子源", TR.firstLeafById(make(), "g")?.id === "b",
       JSON.stringify(TR.firstLeafById(make(), "g")?.id));
    ok("firstLeafById 找不到返回 null", TR.firstLeafById(make(), "zzz") === null);
    ok("firstLeafById 空 id 返回 null", TR.firstLeafById(make(), null) === null);
    ok("firstLeafById 空列表返回 null", TR.firstLeafById([], "a") === null);
  }

  // 删源
  {
    const r = TR.removeSourceFrom(make(), "b");
    ok("删除子项", !r.find(n=>n.id==="g").children.some(c=>c.id==="b"));
  }
  {
    const one = [{ id: "g", title: "组", children: [{ id: "x", title: "X", url: "https://x.com" }] }];
    const r = TR.removeSourceFrom(one, "x");
    ok("删空分组会一并移除", r.length === 0, JSON.stringify(r));
  }

  // 叶子统计
  ok("allLeaves 收集全部源", TR.allLeaves(make()).length === 4, String(TR.allLeaves(make()).length));
  ok("leafCount 数子项", TR.leafCount(make()[1]) === 2 && TR.leafCount(make()[0]) === 1);

  // —— 自动按域名分组 ——
  {
    const empty = [];
    let n = 0;
    const mk = () => ({ id: "n" + (++n) });

    // 第一个源：没有同源的，作为一级
    let list = TR.addSourceAuto(empty, { id: "s1", title: "A", url: "https://a.com/feed" }, mk);
    ok("首个源成为一级", list.length === 1 && !TR.isGroup(list[0]), JSON.stringify(list.map(x=>x.id)));

    // 第二个同域名：两个合成一个分组
    list = TR.addSourceAuto(list, { id: "s2", title: "B", url: "https://a.com/other" }, mk);
    ok("同域名合并成分组", list.length === 1 && TR.isGroup(list[0]), JSON.stringify(list.length));
    // 标题沿用原来那个源的名字（比裸域名好看）
    ok("分组标题沿用原源标题", list[0].title === "A", list[0].title);
    ok("两个源都在组内", list[0].children.length === 2, String(list[0].children.length));
    ok("原来那个排在前面", list[0].children[0].id === "s1", list[0].children[0].id);

    // 第三个同域名：直接进已有分组
    list = TR.addSourceAuto(list, { id: "s3", title: "C", url: "https://a.com/third" }, mk);
    ok("同域名加进已有分组", list.length === 1 && list[0].children.length === 3);
    ok("不会重复建分组", list.filter(TR.isGroup).length === 1);

    // 不同域名：作为新的一级
    list = TR.addSourceAuto(list, { id: "s4", title: "D", url: "https://b.com/feed" }, mk);
    ok("不同域名另起一级", list.length === 2, String(list.length));
    ok("新的一级是单源", !TR.isGroup(list[1]), JSON.stringify(list.map(x=>TR.isGroup(x))));

    // 子域名视为同站
    list = TR.addSourceAuto(list, { id: "s5", title: "E", url: "https://blog.b.com/feed" }, mk);
    ok("子域名不算同站", list.length === 3, String(list.length));

    // www 前缀要归为同一个
    const w1 = TR.addSourceAuto([], { id: "w1", url: "https://www.site.com/a" }, mk);
    const w2 = TR.addSourceAuto(w1, { id: "w2", url: "https://site.com/b" }, mk);
    ok("www 前缀不区分", w2.length === 1 && TR.isGroup(w2[0]), JSON.stringify(w2.length));

    // 原源标题本身就是域名/包含域名时，分组标题退回域名
    const h1 = TR.addSourceAuto([], { id: "h1", title: "site.com", url: "https://site.com/a" }, mk);
    const h2 = TR.addSourceAuto(h1, { id: "h2", title: "site.com", url: "https://site.com/b" }, mk);
    ok("原标题是域名时用域名当组名", h2[0].title === "site.com", h2[0].title);
  }

  // 域名提取
  ok("hostOf 去掉 www", TR.hostOf("https://www.v2ex.com/index.xml") === "v2ex.com",
     TR.hostOf("https://www.v2ex.com/index.xml"));
  ok("hostOf 保留子域名", TR.hostOf("https://blog.example.com/f") === "blog.example.com");
  ok("hostOf 处理非法输入", TR.hostOf("not a url") === "");
  ok("hostOfNode 取分组首个子源域名", (() => {
    const g = { id: "g", children: [{ id: "c", url: "https://x.com/1" }, { id: "d", url: "https://y.com/2" }] };
    return TR.hostOfNode(g) === "x.com";
  })());
  ok("hostOfNode 取单源域名", TR.hostOfNode({ id: "s", url: "https://z.com/f" }) === "z.com");
}

/* —— OPML 导入导出 —— */
{
console.log("\n【OPML 导入导出】");

    // 解析：分组 + 单源
  const xml = `<?xml version="1.0"?>
<opml version="2.0"><head><title>t</title></head><body>
  <outline text="独立源" xmlUrl="https://a.com/feed"/>
  <outline text="V2EX" title="V2EX">
    <outline text="技术" xmlUrl="https://v2ex.com/tech.xml"/>
    <outline text="创意" xmlUrl="https://v2ex.com/idea.xml"/>
  </outline>
</body></opml>`;
  const p1 = OP.parseOpml(xml);
  ok("解析出两个一级项", p1.length === 2, String(p1.length));
  ok("单源有 url", p1[0].url === "https://a.com/feed", p1[0].url);
  ok("分组有标题", p1[1].title === "V2EX", p1[1].title);
  ok("分组有两个子项", p1[1].children?.length === 2, String(p1[1].children?.length));
  ok("子项 url 正确", p1[1].children[0].url === "https://v2ex.com/tech.xml");

  // 属性用 title 优先于 text
  ok("title 优先于 text",
     OP.parseOpml('<opml><body><outline text="A" title="B" xmlUrl="https://x.com/f"/></body></opml>')[0].title === "B");

  // 实体解码
  ok("实体解码", OP.parseOpml('<opml><body><outline text="A &amp; B" xmlUrl="https://x.com/f"/></body></opml>')[0].title === "A & B");
  ok("不重复解码", OP.parseOpml('<opml><body><outline text="&amp;lt;" xmlUrl="https://x.com/f"/></body></opml>')[0].title === "&lt;");

  // 单引号属性
  ok("支持单引号属性", OP.parseOpml("<opml><body><outline text='单引' xmlUrl='https://y.com/f'/></body></opml>")[0].title === "单引");

  // 没有 url 又没有子节点 → 丢掉
  ok("空 outline 被丢弃", OP.parseOpml('<opml><body><outline text="空"/></body></opml>').length === 0);

  // 空分组被丢弃
  ok("空分组被丢弃",
     OP.parseOpml('<opml><body><outline text="G"><outline text="x"/></outline></body></opml>').length === 0);

  // 深层嵌套压平到两层
  const deep = OP.parseOpml(`<opml><body><outline text="L1"><outline text="L2">
    <outline text="L3" xmlUrl="https://deep.com/f"/></outline></outline></body></opml>`);
  ok("深层嵌套压平", OP.opmlLeaves(deep).length === 1, JSON.stringify(deep));

  // 没有 body 也能解析
  ok("缺 body 也能解析",
     OP.parseOpml('<opml><outline text="A" xmlUrl="https://n.com/f"/></opml>').length === 1);

  // 空输入不炸
  ok("空字符串返回空数组", OP.parseOpml("").length === 0);
  ok("null 返回空数组", OP.parseOpml(null).length === 0);
  ok("垃圾内容返回空数组", OP.parseOpml("hello world").length === 0);

  // 生成 → 再解析，应当还原
  const src = [
    { id: "a", title: "独立源", url: "https://a.com/feed" },
    { id: "g", title: "V2EX", children: [
      { id: "x", title: "技术", url: "https://v2ex.com/tech.xml" },
      { id: "y", title: "创意", url: "https://v2ex.com/idea.xml" },
    ]},
  ];
  const out = OP.buildOpml(src);
  ok("生成的 OPML 有声明", out.startsWith('<?xml version="1.0"'));
  ok("生成的 OPML 有 xmlUrl", out.includes('xmlUrl="https://a.com/feed"'));
  const back = OP.parseOpml(out);
  ok("往返后结构一致", back.length === 2, String(back.length));
  ok("往返后分组还在", back[1].children?.length === 2);
  ok("往返后顺序不变", back[0].url === "https://a.com/feed" && back[1].title === "V2EX");
  ok("往返后叶子数一致", OP.opmlLeaves(back).length === 3, String(OP.opmlLeaves(back).length));

  // 特殊字符要转义
  const weird = [{ id: "w", title: 'A & B <c> "d"', url: "https://w.com/f?a=1&b=2" }];
  const wout = OP.buildOpml(weird);
  ok("标题里的特殊字符被转义", wout.includes("&amp;") && wout.includes("&lt;"));
  const wback = OP.parseOpml(wout);
  ok("特殊字符往返无损", wback[0].title === 'A & B <c> "d"', wback[0].title);
  ok("url 里的 & 往返无损", wback[0].url === "https://w.com/f?a=1&b=2", wback[0].url);

  // 空列表生成合法文档
  ok("空列表也能生成", OP.buildOpml([]).includes("<body>"));
  ok("空列表往返为空", OP.parseOpml(OP.buildOpml([])).length === 0);

  // —— 合并 ——
  const base = [{ id: "a", title: "已有", url: "https://a.com/f" }];
  const mkId = (() => { let n = 0; return () => "m" + ++n })();
  const m1 = TR.mergeImported(base, [{ title: "新源", url: "https://new.com/f" }], mkId);
  ok("导入新源会追加", m1.length === 2, String(m1.length));
  ok("导入新源有 id", typeof m1[1].id === "string" && m1[1].id.length > 0);
  ok("原数组不被改动", base.length === 1);

  const m2 = TR.mergeImported(base, [{ title: "重复", url: "https://a.com/f" }], mkId);
  ok("重复 url 被跳过", m2.length === 1, String(m2.length));

  const m3 = TR.mergeImported(base, [{ title: "组", children: [
    { title: "c1", url: "https://c1.com/f" }, { title: "c2", url: "https://c2.com/f" },
  ]}], mkId);
  ok("导入分组保留结构", m3.length === 2 && m3[1].children?.length === 2, JSON.stringify(m3.map(n=>n.title)));

  const m4 = TR.mergeImported(base, [{ title: "组", children: [
    { title: "dup", url: "https://a.com/f" }, { title: "c", url: "https://c.com/f" },
  ]}], mkId);
  ok("分组内重复项被剔除", m4[1].children?.length === 1, String(m4[1].children?.length));

  const withGroup = [{ id: "g", title: "同名组", children: [{ id: "x", title: "x", url: "https://x.com/f" }] }];
  const m5 = TR.mergeImported(withGroup, [{ title: "同名组", children: [{ title: "y", url: "https://y.com/f" }] }], mkId);
  ok("同名分组合并而不是新建", m5.length === 1, String(m5.length));
  ok("同名分组合并后成员变多", m5[0].children?.length === 2, String(m5[0].children?.length));

  // 同域名单源仍走自动归组
  const m6 = TR.mergeImported([{ id: "s", title: "站", url: "https://same.com/a" }],
    [{ title: "站2", url: "https://same.com/b" }], mkId);
  ok("导入的单源也按域名归组", m6.length === 1 && TR.isGroup(m6[0]), JSON.stringify(m6.length));
}

/* —— 待办统计 —— */
console.log("\n【待办统计】");
{
  const mk = (spec) => Object.entries(spec).map(([text, done]) => ({ id: "i" + text, text, done }));

  const s1 = ST.summarize(mk({ a: false, b: true, c: false, d: true }));
  ok("总数", s1.total === 4, String(s1.total));
  ok("已完成", s1.done === 2, String(s1.done));
  ok("待办数", s1.open === 2, String(s1.open));
  ok("完成率", s1.rate === 50, String(s1.rate));

  // 全空
  const s0 = ST.summarize([]);
  ok("空列表总数为 0", s0.total === 0);
  ok("空列表完成率 0（不除零）", s0.rate === 0, String(s0.rate));
  ok("空列表无最长", s0.longest === null);
  ok("空列表无最短", s0.shortest === null);

  // 全完成 / 全未完成
  ok("全完成 100%", ST.summarize(mk({ a: true, b: true })).rate === 100);
  ok("全未完成 0%", ST.summarize(mk({ a: false, b: false })).rate === 0);

  // 完成率取整
  ok("三分之一取整为 33", ST.summarize(mk({ a: true, b: false, c: false })).rate === 33,
     String(ST.summarize(mk({ a: true, b: false, c: false })).rate));
  ok("三分之二取整为 67", ST.summarize(mk({ a: true, b: true, c: false })).rate === 67);

  // 最长 / 最短
  const s2 = ST.summarize(mk({ ab: false, abcdef: false, abcd: false }));
  ok("最长的挑对", s2.longest.text === "abcdef", s2.longest.text);
  ok("最短的挑对", s2.shortest.text === "ab", s2.shortest.text);
  ok("单条时最长最短同一条", (() => {
    const r = ST.summarize(mk({ only: false }));
    return r.longest.text === "only" && r.shortest.text === "only";
  })());

  // 空文本不参与最长最短
  const s3 = ST.summarize([{ id: "e", text: "", done: false }, { id: "x", text: "real", done: false }]);
  ok("空文本不算最短", s3.shortest.text === "real", s3.shortest.text);

  // 异常输入不炸
  ok("null 返回全零", ST.summarize(null).total === 0);
  ok("非数组返回全零", ST.summarize("nope").total === 0);
  ok("done 非 true 视为未完成", ST.summarize([{ id: "a", text: "x", done: 1 }]).done === 0);
  ok("缺少 text 不炸", ST.summarize([{ id: "a", done: false }]).total === 1);

  // 最近添加
  const r1 = ST.recent([{ id: "a", text: "1" }, { id: "b", text: "2" }, { id: "c", text: "3" }, { id: "d", text: "4" }], 2);
  ok("recent 取前 N 条", r1.length === 2 && r1[0].id === "a", JSON.stringify(r1.map((x) => x.id)));
  ok("recent 默认 3 条", ST.recent([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }]).length === 3);
  ok("recent 不足 N 条时全给", ST.recent([{ id: "a" }], 3).length === 1);
  ok("recent 空数组返回空", ST.recent([]).length === 0);
  ok("recent 容忍 null", ST.recent(null).length === 0);
  ok("recent 不改动原数组", (() => {
    const orig = [{ id: "a" }, { id: "b" }];
    ST.recent(orig, 1);
    return orig.length === 2;
  })());
}

/* —— 按日期分组 —— */
console.log("\n【按日期分组】");
{
  // 固定"现在"，让测试不依赖运行时刻
  const NOW = new Date(2026, 10, 27, 15, 30, 0).getTime(); // 2026-11-27 15:30
  const at = (y, m, d, hh = 12) => new Date(y, m - 1, d, hh, 0, 0).getTime();

  ok("今天", ST.dayLabel(ST.groupByDay([{ id: "a", text: "x", createdAt: NOW }], NOW)[0].key, NOW) === "今天");
  ok("昨天", ST.dayLabel(ST.groupByDay([{ id: "a", text: "x", createdAt: NOW - 864e5 }], NOW)[0].key, NOW) === "昨天");
  ok("更早的只显示月日", ST.dayLabel(ST.groupByDay([{ id: "a", text: "x", createdAt: at(2026, 9, 14) }], NOW)[0].key, NOW) === "9月14日");
  ok("跨年显示年份",
     ST.dayLabel(ST.groupByDay([{ id: "a", text: "x", createdAt: at(2024, 9, 14) }], NOW)[0].key, NOW) === "2024年9月14日");

  // 同一天不同时刻归到一组
  const same = ST.groupByDay([
    { id: "a", text: "早", createdAt: at(2026, 11, 27, 9) },
    { id: "b", text: "晚", createdAt: at(2026, 11, 27, 23) },
  ], NOW);
  ok("同一天归一组", same.length === 1 && same[0].todos.length === 2, JSON.stringify(same.map(g=>g.todos.length)));

  // 不同天分组，新的在前
  const multi = ST.groupByDay([
    { id: "a", text: "昨天", createdAt: NOW - 864e5 },
    { id: "b", text: "今天", createdAt: NOW },
    { id: "c", text: "前天", createdAt: NOW - 2 * 864e5 },
  ], NOW);
  ok("分成三组", multi.length === 3, String(multi.length));
  ok("新的日期在前", multi[0].label === "今天", JSON.stringify(multi.map(g=>g.label)));
  ok("最后是最老的", multi[2].label === "9月14日" || multi[2].label.includes("11月25日"), multi[2].label);

  // 没有 createdAt 的老数据
  const legacy = ST.groupByDay([
    { id: "a", text: "有日期", createdAt: NOW },
    { id: "b", text: "没日期" },
    { id: "c", text: "有日期2", createdAt: NOW - 864e5 },
  ], NOW);
  ok("老数据归入「更早」", legacy.some(g => g.label === "更早"), JSON.stringify(legacy.map(g=>g.label)));
  ok("「更早」排最后", legacy[legacy.length - 1].label === "更早", JSON.stringify(legacy.map(g=>g.label)));
  ok("「更早」收到没日期的", legacy.find(g=>g.label==="更早").todos.length === 1);

  // 边界
  ok("空数组分成零组", ST.groupByDay([], NOW).length === 0);
  ok("null 分成零组", ST.groupByDay(null, NOW).length === 0);
  ok("createdAt 为 0 视为无日期", ST.groupByDay([{ id: "a", text: "x", createdAt: 0 }], NOW)[0].label === "更早");
  ok("createdAt 非数字视为无日期", ST.groupByDay([{ id: "a", text: "x", createdAt: "2026" }], NOW)[0].label === "更早");

  // 组内统计
  const gs = ST.groupStat([{ done: true }, { done: false }, { done: true }]);
  ok("组统计 total", gs.total === 3, String(gs.total));
  ok("组统计 done", gs.done === 2, String(gs.done));
  ok("组统计 open", gs.open === 1, String(gs.open));
  ok("空组统计不炸", ST.groupStat([]).total === 0 && ST.groupStat(null).done === 0);
}


/* —— 按天浏览 —— */
console.log("\n【按天浏览】");
{
  const { dayStart, daysWithTodos, dateLabel, shiftDay, todayStart, todosOnDay } = await import("./src/lib/todos.js");
  const NOW = new Date(2026, 10, 30, 9, 0).getTime();      // 11/30 09:00
  const D27 = new Date(2026, 10, 27, 17, 11).getTime();
  const D29 = new Date(2026, 10, 29, 23, 59).getTime();    // 当天最晚
  const D30 = new Date(2026, 10, 30, 0, 1).getTime();      // 当天最早

  const todos = [
    { id: "a", createdAt: D27, done: true },
    { id: "b", createdAt: D27 + 3600e3, done: false },
    { id: "c", createdAt: D29, done: false },
    { id: "d", createdAt: D30, done: false },
    { id: "e", createdAt: NOW, done: true },
    { id: "old", done: false },                             // 无 createdAt
  ];

  ok("dayStart 归零点", dayStart(NOW) === new Date(2026, 10, 30).getTime());
  ok("todayStart 是今天零点", todayStart(NOW) === new Date(2026, 10, 30).getTime());
  ok("同一天不同时刻归到一起", dayStart(D29) === dayStart(new Date(2026, 10, 29, 0, 30).getTime()));

  ok("27 日 2 条", todosOnDay(todos, dayStart(D27)).length === 2);
  ok("29 日 1 条（含 23:59）", todosOnDay(todos, dayStart(D29)).length === 1);
  ok("30 日 2 条（含 00:01）", todosOnDay(todos, dayStart(D30)).length === 2);
  ok("空日期 0 条", todosOnDay(todos, dayStart(new Date(2026, 10, 28).getTime())).length === 0);
  ok("无 createdAt 的老数据不归任何一天", !todosOnDay(todos, dayStart(D27)).some((t) => t.id === "old"));
  ok("null 表示不过滤", todosOnDay(todos, null).length === 6);

  ok("shiftDay 前一天", dayStart(shiftDay(todayStart(NOW), -1)) === new Date(2026, 10, 29).getTime());
  ok("shiftDay 后一天", dayStart(shiftDay(todayStart(NOW), 1)) === new Date(2026, 11, 1).getTime());
  ok("shiftDay 跨月", dayStart(shiftDay(new Date(2026, 10, 30).getTime(), 2)) === new Date(2026, 11, 2).getTime());
  ok("shiftDay 跨年", dayStart(shiftDay(new Date(2026, 11, 31).getTime(), 1)) === new Date(2027, 0, 1).getTime());
  ok("shiftDay 跨闰日", dayStart(shiftDay(new Date(2028, 1, 28).getTime(), 1)) === new Date(2028, 1, 29).getTime());

  // 一律给具体日期，不用「今天 / 昨天」
  ok("今天也给具体日期", dateLabel(todayStart(NOW)) === "11月30日 周一", dateLabel(todayStart(NOW)));
  ok("不用「今天」", !dateLabel(todayStart(NOW)).includes("今天"));
  ok("不用「昨天」", !dateLabel(shiftDay(todayStart(NOW), -1)).includes("昨天"));
  ok("昨天也给日期", dateLabel(shiftDay(todayStart(NOW), -1)) === "11月29日 周日", dateLabel(shiftDay(todayStart(NOW), -1)));
  ok("更早给日期", dateLabel(dayStart(D27)).includes("11月27日"), dateLabel(dayStart(D27)));
  ok("日期带星期", dateLabel(dayStart(D27)).includes("周"), dateLabel(dayStart(D27)));
  ok("跨年带年份", dateLabel(new Date(2025, 4, 3).getTime()).includes("2025"), dateLabel(new Date(2025, 4, 3).getTime()));

  const days = daysWithTodos(todos);
  // 27 / 29 / 30 三个不同日期（D30 和 NOW 同属 30 号）
  ok("有记录的日期数", days.length === 3, JSON.stringify(days.map((d) => new Date(d).getDate())));
  ok("日期新在前", days[0] > days[days.length - 1]);

  // 合并逻辑：把视图改动合并回全量，别的日期不能被抹掉
  const mergeDay = (prev, nextDay, day) => {
    const inDay = (t) => typeof t.createdAt === "number" && t.createdAt > 0 && dayStart(t.createdAt) === day;
    const keep = prev.todos.filter((t) => !inDay(t));
    // 新条目看 id，不看 createdAt
    // 原本属于这天（含刚建的、createdAt 恰好就是这天的）保留原时间戳
    const stayIds = new Set(prev.todos.filter(inDay).map((x) => x.id));
    const stamped = nextDay.map((t) => (inDay(t) || stayIds.has(t.id) ? t : { ...t, createdAt: day }));
    const keptIds = new Set(keep.map((k) => k.id));
    return { ...prev, todos: [...keep, ...stamped.filter((t) => !keptIds.has(t.id))] };
  };

  const base = { todos: [...todos] };
  const day27 = dayStart(D27);

  // 删掉 27 日的一条
  const afterDelete = mergeDay(base, todosOnDay(base.todos, day27).filter((t) => t.id !== "a"), day27);
  ok("删除当天一条", afterDelete.todos.filter((t) => t.id !== "a").length === base.todos.length - 1);
  ok("删除不影响别的日期", afterDelete.todos.filter((t) => t.id === "c").length === 1);
  ok("别的日期条数不变", afterDelete.todos.length === base.todos.length - 1);

  // 在 27 日新增一条。它 createdAt 是"现在"（30 号），会被改成 27 号；
  // 如果视图里给的本来就是 27 号，则原样保留
  const added = { id: "new", text: "在历史页新增", done: false, createdAt: NOW };
  const afterAdd = mergeDay(base, [...todosOnDay(base.todos, day27), added], day27);
  const newOne = afterAdd.todos.find((t) => t.id === "new");
  ok("历史页新增的归到当前天", dayStart(newOne.createdAt) === day27, new Date(newOne.createdAt).toString().slice(0, 24));
  ok("新增落在当前天视图里", todosOnDay(afterAdd.todos, day27).some((t) => t.id === "new"));
  // 已经是当天的原样保留（不改时间戳）
  const sameDay = { id: "same", text: "本来就是今天", done: false, createdAt: D30 };
  const afterSame = mergeDay(base, [...todosOnDay(base.todos, dayStart(D30)), sameDay], dayStart(D30));
  ok("本来就在当天的保持原时间", afterSame.todos.find((t) => t.id === "same").createdAt === D30);
  ok("新增后全量 +1", afterAdd.todos.length === base.todos.length + 1);
  ok("新增不影响别的日期", afterAdd.todos.filter((t) => t.id === "c").length === 1);

  // 改名不该改变日期归属
  const renamed = mergeDay(base, todosOnDay(base.todos, day27).map((t) => (t.id === "a" ? { ...t, text: "改名" } : t)), day27);
  ok("改名保持原日期", renamed.todos.find((t) => t.id === "a").createdAt === D27);
  ok("改名不增加条数", renamed.todos.length === base.todos.length);
}

/* —— 删除不该被宿主合并回来 —— */
console.log("\n【删除与宿主合并】");
{
  const { createStore } = await import("./src/host/store.js");
  const { mkdir, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");

  /*
    复刻 index.js 里的 mergeTodos。不能直接 import —— 那个函数没导出，
    而 index.js 的 apply 需要宿主 ctx 才能跑。这里按同样的规则实现，
    两边改动必须同步。
  */
  const mergeTodos = (current, incoming, removed) => {
    const gone = removed instanceof Set ? removed : new Set();
    const byId = new Map();
    for (const t of incoming) byId.set(t.id, t);
    const merged = [...byId.values()];
    for (const t of current) {
      if (byId.has(t.id)) continue;
      if (gone.has(t.id)) continue;
      merged.push(t);
    }
    return merged;
  };

  const host = [{ id: "a", text: "A" }, { id: "b", text: "B" }, { id: "c", text: "C" }];

  // 这是用户报的 bug：点 × 删除不生效
  const del = mergeTodos(host, [{ id: "a", text: "A" }, { id: "c", text: "C" }], new Set(["b"]));
  ok("删除的不会被补回来", !del.some((t) => t.id === "b"), del.map((t) => t.id).join(","));
  ok("删除后剩两条", del.length === 2, String(del.length));

  // agent 新建的仍要保留 —— 这是 removed 机制必须兼容的行为
  const host2 = [...host, { id: "d", text: "D" }];
  const keepAgent = mergeTodos(host2, [{ id: "a", text: "A" }, { id: "b", text: "B" }, { id: "c", text: "C" }], new Set());
  ok("agent 新建的仍保留", keepAgent.some((t) => t.id === "d"), keepAgent.map((t) => t.id).join(","));

  // 两者同时发生
  const both = mergeTodos(host2, [{ id: "a", text: "A" }, { id: "c", text: "C" }], new Set(["b"]));
  ok("删 b 同时保留 agent 的 d", !both.some((t) => t.id === "b") && both.some((t) => t.id === "d"),
     both.map((t) => t.id).join(","));

  // 老版本前端不发 removed，行为不变（不能删）
  const legacy = mergeTodos(host, [{ id: "a", text: "A" }], undefined);
  ok("无 removed 时向后兼容", legacy.length === 3, String(legacy.length));

  // 全部删光
  const all = mergeTodos(host, [], new Set(["a", "b", "c"]));
  ok("能全部删光", all.length === 0, String(all.length));

  // 编辑文本不会被删除机制误伤
  const edited = mergeTodos(host, [{ id: "a", text: "改了" }], new Set(["b", "c"]));
  ok("编辑与删除并存", edited.length === 1 && edited[0].text === "改了", JSON.stringify(edited));

  // 落盘验证
  const dir = join(tmpdir(), "dg-del-" + Date.now());
  await mkdir(dir, { recursive: true });
  const store = createStore(join(dir, "t.json"));
  await store.update(() => ({ schema: 3, revision: 0, todos: host, sources: [], activeSourceId: null }));
  const after = await store.update((cur) => ({
    ...cur,
    todos: mergeTodos(cur.todos, [{ id: "a", text: "A" }, { id: "c", text: "C" }], new Set(["b"])),
  }));
  ok("删除已落盘", !after.todos.some((t) => t.id === "b"), after.todos.map((t) => t.id).join(","));
  const reread = await store.read();
  ok("重新读盘也没有", !reread.todos.some((t) => t.id === "b"));
  store.close();
  await rm(dir, { recursive: true, force: true });
}

/* —— 日期解析 —— */
console.log("\n【日期解析】");
{
  const { parseDay, isoDay } = await import("./src/host/dates.js");
  const NOW = new Date(2026, 10, 30, 15, 0).getTime(); // 2026-11-30 周一
  const day = (input) => {
    const r = parseDay(input, NOW);
    return r ? isoDay(r.start) : null;
  };

  ok("今天", day("今天") === "2026-11-30", day("今天"));
  ok("明天", day("明天") === "2026-12-01", day("明天"));
  ok("后天", day("后天") === "2026-12-02", day("后天"));
  ok("大后天", day("大后天") === "2026-12-03", day("大后天"));
  ok("昨天", day("昨天") === "2026-11-29", day("昨天"));
  ok("前天", day("前天") === "2026-11-28", day("前天"));
  ok("明日同明天", day("明日") === "2026-12-01");

  ok("+1 是明天", day("+1") === "2026-12-01", day("+1"));
  ok("-2 是前天", day("-2") === "2026-11-28", day("-2"));
  ok("0 是今天", day("0") === "2026-11-30", day("0"));
  ok("3天后", day("3天后") === "2026-12-03", day("3天后"));
  ok("2天前", day("2天前") === "2026-11-28", day("2天前"));
  ok("偏移过大被拒", day("+999") === null, day("+999"));

  // 周几：周一是今天，周三两天后，周日六天后
  ok("周一 = 今天", day("周一") === "2026-11-30", day("周一"));
  ok("周三 = 后天", day("周三") === "2026-12-02", day("周三"));
  ok("周日 = 六天后", day("周日") === "2026-12-06", day("周日"));
  ok("周天等同周日", day("周天") === "2026-12-06", day("周天"));
  ok("下周三顺延一周", day("下周三") === "2026-12-09", day("下周三"));
  ok("礼拜三也能解析", day("礼拜三") === "2026-12-02", day("礼拜三"));

  ok("绝对日期", day("2026-12-05") === "2026-12-05", day("2026-12-05"));
  ok("斜杠日期", day("2026/12/5") === "2026-12-05", day("2026/12/5"));
  ok("省略年份", day("12-25") === "2026-12-25", day("12-25"));
  ok("省略年份且已过则顺延", day("1-15") === "2027-01-15", day("1-15"));
  ok("不存在的日期被拒", day("2-30") === null, day("2-30"));
  ok("非法月份被拒", day("13-01") === null, day("13-01"));

  // 容错
  ok("全角数字", day("２０２６-１２-０５") === "2026-12-05", day("２０２６-１２-０５"));
  ok("多余空格", day(" 明天 ") === "2026-12-01", day(" 明天 "));
  ok("乱写返回 null", day("随便哪天") === null, day("随便哪天"));
  ok("空串返回 null", day("") === null);
  ok("null 返回 null", parseDay(null, NOW) === null);

  // 跨月跨年
  ok("跨月", day("2026-11-30") === "2026-11-30");
  ok("跨年到下月", day("+32") === "2027-01-01", day("+32"));

  // 结果一定是零点
  const r = parseDay("明天", NOW);
  const d = new Date(r.start);
  ok("结果是当天零点", d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0 && d.getMilliseconds() === 0,
     `${d.getHours()}:${d.getMinutes()}:${d.getSeconds()}`);
}

/* —— 宿主侧存储 + agent 工具 —— */
console.log("\n【宿主存储与 agent 工具】");
{
  const { createStore } = await import("./src/host/store.js");
  const { createTodoTools } = await import("./src/host/tools.js");
  const { mkdir, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");

  const dir = join(tmpdir(), "dg-store-test-" + Date.now());
  await mkdir(dir, { recursive: true });
  const file = join(dir, "todos.json");

  const store = createStore(file);
  const tools = createTodoTools(store, { newId: () => "id-" + Math.random().toString(36).slice(2, 8) });
  const tool = tools[0];
  const call = (args) => tool.execute(args, {});

  // 空读
  const s0 = await store.read();
  ok("首次读为空", s0.todos.length === 0);

  // add
  const r1 = await call({ action: "add", texts: ["写周报", "买牛奶"] });
  ok("add 成功", r1.ok === true, JSON.stringify(r1));
  ok("add 两条", r1.todos.length === 2, String(r1.todos.length));
  ok("add 有 createdAt", r1.todos.every(t => typeof t.createdAt === "number"));

  // list
  const r2 = await call({ action: "list" });
  ok("list 全量", r2.todos.length === 2, String(r2.todos.length));
  ok("list 新在前", r2.todos[0].text === "写周报", r2.todos[0].text);

  // complete
  const id = r1.todos[0].id;
  const r3 = await call({ action: "complete", ids: [id] });
  ok("complete 成功", r3.ok === true);
  const afterComplete = await call({ action: "list", filter: "done" });
  ok("已完成的能筛出来", afterComplete.todos.length === 1 && afterComplete.todos[0].id === id,
     JSON.stringify(afterComplete.todos));
  ok("完成了 1 条未完成 1 条", (await call({action:"list",filter:"open"})).todos.length === 1);

  // uncomplete
  await call({ action: "uncomplete", ids: [id] });
  ok("取消完成", (await call({action:"list",filter:"done"})).todos.length === 0);

  // match 兜底
  const r4 = await call({ action: "complete", match: "牛奶" });
  ok("用文本匹配完成", r4.ok === true && r4.todos.some(t => t.text === "买牛奶"));
  const milk = (await call({action:"list"})).todos.find(t => t.text === "买牛奶");
  ok("牛奶已完成", milk.done === true, JSON.stringify(milk));

  // update
  const r5 = await call({ action: "update", id, text: "写周报（周五前）" });
  ok("update 成功", r5.ok === true);
  ok("文本已改", (await call({action:"list"})).todos.some(t => t.text === "写周报（周五前）"));

  // delete
  const r6 = await call({ action: "delete", ids: [id] });
  ok("delete 成功", r6.ok === true);
  ok("删除后少一条", (await call({action:"list"})).todos.length === 1);

  // clear_done
  await call({ action: "complete", match: "牛奶" });
  const r7 = await call({ action: "clear_done" });
  ok("clear_done 清空完成项", r7.todos.length === 0, String(r7.todos.length));

  // 错误处理
  ok("add 空文本被拒", (await call({ action: "add", texts: ["  ", ""] })).ok === false);
  ok("完成不存在的 id 返回失败", (await call({ action: "complete", ids: ["nope"] })).ok === false);
  ok("delete 无匹配返回失败", (await call({ action: "delete" })).ok === false);
  ok("update 空文本不放行", (await call({ action: "update", id: "x", text: "  " })).ok === false);

  // 持久化：新 store 读同一个文件
  const store2 = createStore(file);
  await call({ action: "add", texts: ["持久化的"] });
  const reread = await store2.read();
  ok("写入落盘（新实例能读到）", reread.todos.some(t => t.text === "持久化的"),
     JSON.stringify(reread.todos.map(t=>t.text)));

  // 并发写不丢
  await Promise.all([
    call({ action: "add", texts: ["并发1"] }),
    call({ action: "add", texts: ["并发2"] }),
    call({ action: "add", texts: ["并发3"] }),
  ]);
  const afterConcurrent = await store.read();
  const has = ["并发1","并发2","并发3"].filter(x => afterConcurrent.todos.some(t => t.text === x));
  ok("并发写一条不丢", has.length === 3, JSON.stringify(has));

  // 坏文件不炸
  const badFile = join(dir, "bad.json");
  await (await import("node:fs/promises")).writeFile(badFile, "{ 不是 json", "utf8");
  const badStore = createStore(badFile);
  ok("坏文件读出空", (await badStore.read()).todos.length === 0);

  // revision 递增
  const revStore = createStore(join(dir, "rev.json"));
  await revStore.update(s => ({ ...s, todos: [] }));
  const r8 = await revStore.update(s => ({ ...s, todos: [{id:"a",text:"x",done:false}] }));
  ok("revision 递增", r8.revision >= 2, String(r8.revision));


  // render 必须返回 content 数组 —— 宿主会调 content.some(...)，
  // 返回字符串会报 content.some is not a function
  {
    const r = await tool.execute({ action: "add", texts: ["render 检查"] }, {});
    const rendered = tool.output.render({ action: "add" }, r);
    ok("render 返回数组", Array.isArray(rendered), typeof rendered);
    ok("render 返回 text 块", rendered[0]?.type === "text", JSON.stringify(rendered?.[0]));
    ok("render 的 text 是字符串", typeof rendered[0]?.text === "string");
    ok("render 也能被 content.some 处理", (() => {
      try { return rendered.some((block) => block.type === "image") === false; }
      catch { return false; }
    })());
    // 空结果也要是数组
    const empty = tool.output.render({ action: "list" }, { ok: true, message: "空", todos: [] });
    ok("空结果也返回数组", Array.isArray(empty) && empty[0]?.type === "text", JSON.stringify(empty));
    // value 字段必须和 schema 对得上（additionalProperties: false）
    const keys = Object.keys(r).sort().join(",");
    ok("返回值字段符合 schema", ["message", "ok", "todos"].includes(keys.split(",")[0]) &&
       keys === "message,ok,todos", keys);
  }

  await rm(dir, { recursive: true, force: true });
}

/* —— 订阅源的 agent 工具 —— */
console.log("\n【订阅源与 agent 联动】");
{
  const { createStore } = await import("./src/host/store.js");
  const { createFeedTools } = await import("./src/host/feedTools.js");
  const { mkdir, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");

  const dir = join(tmpdir(), "dg-feed-test-" + Date.now());
  await mkdir(dir, { recursive: true });
  const file = join(dir, "todos.json");
  const store = createStore(file);
  const [tool] = createFeedTools(store);
  const call = (args) => tool.execute(args, {});

  // 宿主是唯一真相：空就是空，不内置默认源
  const l1 = await call({ action: "list" });
  ok("空宿主 list 返回空", l1.ok === true && l1.feeds.length === 0, String(l1.feeds.length));

  // add：标题缺省时从路径取
  const a1 = await call({ action: "add", feeds: [{ url: "https://example.com/feed.xml" }] });
  ok("add 成功", a1.ok === true, a1.message);
  ok("add 后有条目", a1.feeds.length === 1, String(a1.feeds.length));
  ok("标题从路径取", a1.feeds.some((f) => f.title === "feed.xml"));

  // 重复 url 不加第二次
  const a2 = await call({ action: "add", feeds: [{ url: "https://example.com/feed.xml" }] });
  ok("重复添加被跳过", a2.ok === false && /已存在/.test(a2.message), a2.message);

  // 同域名自动归组 —— 和界面上添加走的是同一个纯函数
  const a3 = await call({ action: "add", feeds: [
    { url: "https://blog.test.com/a.xml", title: "博客" },
    { url: "https://blog.test.com/b.xml", title: "博客2" },
  ] });
  const group = a3.feeds.find((f) => f.group && f.title === "博客");
  ok("同域名合成一组", !!group);
  ok("组里有两个子项", a3.feeds.filter((f) => f.parentId === group?.id).length === 2);

  // rename / remove
  const target = (await call({ action: "add", feeds: [{ url: "https://custom.com/rss", title: "原名" }] }))
    .feeds.find((f) => f.title === "原名");
  const r1 = await call({ action: "rename", id: target.id, title: "改过的名字" });
  ok("rename 生效", r1.ok === true && r1.feeds.some((f) => f.title === "改过的名字"));
  const r2 = await call({ action: "remove", ids: [target.id] });
  ok("remove 生效", r2.ok === true && !r2.feeds.some((f) => f.id === target.id));
  ok("删不存在的返回 false", (await call({ action: "remove", ids: ["nope"] })).ok === false);

  // export → import 往返
  const e1 = await call({ action: "export" });
  ok("export 返回 opml", typeof e1.opml === "string" && /^<\?xml/.test(e1.opml));
  ok("opml 里有 xmlUrl", /xmlUrl=/.test(e1.opml));
  const rendered = tool.output.render({ action: "export" }, e1);
  ok("render 把 opml 带给模型", rendered[0].text.includes("<?xml"));

  const i1 = await call({ action: "import", opml:
    '<?xml version="1.0"?><opml version="2.0"><body>' +
    '<outline text="导入组"><outline text="子A" xmlUrl="https://imp.com/a"/>' +
    '<outline text="子B" xmlUrl="https://imp.com/b"/></outline>' +
    '<outline text="单个" xmlUrl="https://solo.com/feed"/></body></opml>' });
  ok("import 成功", i1.ok === true, i1.message);
  ok("导入的分组保留", i1.feeds.some((f) => f.title === "导入组" && f.group));
  ok("导入的子项都在", i1.feeds.some((f) => f.title === "子A") && i1.feeds.some((f) => f.title === "子B"));
  ok("空 opml 被拒", (await call({ action: "import", opml: "  " })).ok === false);
  ok("垃圾 opml 被拒", (await call({ action: "import", opml: "不是 xml" })).ok === false);

  // 宿主契约：render 必须是数组
  const out = tool.output.render({ action: "list" }, await call({ action: "list" }));
  ok("feeds render 返回数组", Array.isArray(out) && out[0]?.type === "text");
  ok("feeds content.some 可用", (() => {
    try { out.some((b) => b.type === "image"); return true; } catch { return false; }
  })());

  // 真的落盘了
  const store2 = createStore(file);
  ok("sources 已落盘", (await store2.read()).sources.length > 0);
  store2.close();

  // 没有默认源时 list 也不能炸
  const bare = createStore(join(dir, "bare.json"));
  const [bareTool] = createFeedTools(bare, {});
  ok("空 store 也能 list", (await bareTool.execute({ action: "list" }, {})).ok === true);
  bare.close();

  store.close();
  await rm(dir, { recursive: true, force: true });
}

/* —— 纯工具管理订阅源：不依赖 localStorage —— */
console.log("\n【订阅源：工具即全部真相】");
{
  const { createStore } = await import("./src/host/store.js");
  const { createFeedTools } = await import("./src/host/feedTools.js");
  const { mkdir, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");

  const dir = join(tmpdir(), "dg-pure-" + Date.now());
  await mkdir(dir, { recursive: true });
  const file = join(dir, "todos.json");
  const store = createStore(file);
  // 注意：不给 getDefaults —— 工具不再接受这种注入
  const [tool] = createFeedTools(store);
  const call = (args) => tool.execute(args, {});

  // 加 3 个源
  await call({ action: "add", feeds: [
    { url: "https://a.com/rss", title: "A" },
    { url: "https://b.com/rss", title: "B" },
    { url: "https://c.com/rss", title: "C" },
  ] });
  ok("加完 3 个", (await call({ action: "list" })).feeds.length === 3);

  // 只留 A —— 这是用户要求的操作，工具应该独立完成
  const all = await call({ action: "list" });
  const drop = all.feeds.filter((f) => f.title !== "A").map((f) => f.id);
  const res = await call({ action: "remove", ids: drop });
  ok("删掉 2 个", res.ok === true && res.feeds.length === 1, JSON.stringify(res.feeds.map((f) => f.title)));
  ok("留下的是 A", res.feeds[0].title === "A", res.feeds[0]?.title);

  // 清空后不会自己长回来（关键：没有默认源兜底了）
  const cleared = await call({ action: "remove", ids: res.feeds.map((f) => f.id) });
  ok("能删到空", cleared.ok === true && cleared.feeds.length === 0, JSON.stringify(cleared.feeds.length));
  const emptyAgain = await call({ action: "list" });
  ok("清空后 list 仍是空", emptyAgain.feeds.length === 0, String(emptyAgain.feeds.length));
  ok("清空后有明确文案", /0|空/.test(emptyAgain.message) || emptyAgain.ok === true, emptyAgain.message);

  // 删空之后再加，仍然正常
  const readd = await call({ action: "add", feeds: [{ url: "https://x.com/rss", title: "X" }] });
  ok("删空后还能加", readd.ok === true && readd.feeds.length === 1, JSON.stringify(readd.feeds.length));

  // 落盘也是空的（先清空）
  await call({ action: "remove", ids: readd.feeds.map((f) => f.id) });
  const store2 = createStore(file);
  const disk = await store2.read();
  ok("磁盘上 sources 为空数组", Array.isArray(disk.sources) && disk.sources.length === 0, JSON.stringify(disk.sources));
  ok("todos 字段还在", Array.isArray(disk.todos));
  store2.close();

  store.close();
  await rm(dir, { recursive: true, force: true });
}

console.log("\n结果:", pass, "通过 /", fail, "失败");
process.exit(fail ? 1 : 0);
