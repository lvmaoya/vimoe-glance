// 数据层测试：纯函数，不碰网络也不碰 DOM。
//
//   node test.mjs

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

console.log("\n结果:", pass, "通过 /", fail, "失败");
process.exit(fail ? 1 : 0);
