/**
 * 待办统计。
 *
 * 只在设置里看，不参与主界面的任何逻辑，所以做成纯函数：
 * 输入 todos，输出一组数字，方便直接测。
 *
 * 注意数据里没有时间戳（todo 只有 id / text / done），
 * 所以这里统计不了"今天完成了几个"或"平均耗时"。
 * 想要那些指标得先给 todo 加 createdAt / doneAt 字段，
 * 那是改数据结构的事，不在统计本身。
 */

/** 与界面一致的排序：未完成在前、完成在后 */
export function summarize(todos) {
  const list = Array.isArray(todos) ? todos : [];
  const total = list.length;
  const done = list.filter((t) => t.done === true).length;
  const open = total - done;
  const rate = total === 0 ? 0 : Math.round((done / total) * 100);

  // 最长/最短的那条 —— 用字符数当"信息量"的粗代理，够用且不需要分词
  let longest = null;
  let shortest = null;
  for (const todo of list) {
    const len = String(todo.text ?? "").length;
    if (!len) continue;
    if (!longest || len > String(longest.text).length) longest = todo;
    if (!shortest || len < String(shortest.text).length) shortest = todo;
  }

  return { total, done, open, rate, longest, shortest };
}

/**
 * 最近添加的几条。
 * 新条目是 unshift 到数组头的，所以数组前几项就是最新的 —— 不需要时间戳。
 */
export function recent(todos, count = 3) {
  return (Array.isArray(todos) ? todos : []).slice(0, Math.max(0, count));
}
