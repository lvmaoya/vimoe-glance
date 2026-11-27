// 数据层测试：纯函数，不碰网络也不碰 DOM。
//
//   node test.mjs

import { MIN_HEIGHT, MIN_WIDTH, HEAD_HEIGHT, clampGeometry, moveBy, resizeBy } from "./src/lib/geometry.js";
import { decodeTarget, encodeTarget, proxied } from "./src/lib/proxy-url.js";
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
// 代理地址编解码
// ——————————————————————————————
console.log("\n【代理地址】");
{
  const cases = [
    "https://example.com/",
    "https://www.v2ex.com/t/123456",
    "https://example.com/search?q=%E4%B8%AD%E6%96%87&page=2",
    "http://127.0.0.1:8080/a/b?c=d#frag",
  ];
  for (const url of cases) {
    const token = encodeTarget(url);
    ok(`编码不含非法字符: ${url.slice(0, 32)}`, /^[A-Za-z0-9_-]+$/.test(token), token.slice(0, 20));
    ok(`往返一致: ${url.slice(0, 32)}`, decodeTarget(token) === url, decodeTarget(token));
  }
  ok("中文查询串往返正确", decodeTarget(encodeTarget("https://a.com/?q=中文")) === "https://a.com/?q=中文");
  ok("坏 token 返回 null", decodeTarget("!!!not-base64!!!") === null);
  ok("空 token 返回 null", decodeTarget("") === "");
  ok("proxied 前缀正确", proxied("https://x.com/").startsWith("/dsh-glance/page/"));
}

console.log("\n结果:", pass, "通过 /", fail, "失败");
process.exit(fail ? 1 : 0);
