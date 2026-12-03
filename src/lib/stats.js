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
 * 新条目是 unshift 到数组头的，所以数组前几项就是最新的。
 */
export function recent(todos, count = 3) {
  return (Array.isArray(todos) ? todos : []).slice(0, Math.max(0, count));
}

/* —— 按日期分组 —— */

/** 把时间戳归到当天零点，用作分组键 */
function dayKey(time) {
  const d = new Date(time);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * 日期标题。一律给具体日期加周几，如「12月3日 周三」。
 *
 * 原来是相对日期，但统计面板是往回看的地方 —— 相对说法要人自己
 * 换算，翻两条就要在心里数一遍"前天是几号"。具体日期没有歧义。
 *
 * 周几和标题栏的 dateLabel 保持一致：往回看时"那天是周几"往往比
 * 具体日号更有辨识度（"哦是那个周三"）。两处格式一样也省得用户
 * 在两个地方读两种写法。
 *
 * 今年内不显示年份，跨年才带上，否则每年 1 月会出现一堆
 * "2025年12月"和"2026年1月"，而实际上只需要区分年份。
 */
export function dayLabel(key, now = Date.now()) {
  const d = new Date(key);
  const weekday = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][d.getDay()];
  const md = `${d.getMonth() + 1}月${d.getDate()}日 ${weekday}`;
  return d.getFullYear() === new Date(now).getFullYear() ? md : `${d.getFullYear()}年${md}`;
}

/**
 * 按创建日期分组。
 *
 * 返回 [{ key, label, todos }]，新的日期在前。
 * 没有 createdAt 的老数据统一归到一组，label 是"更早"
 * —— 不猜它的日期，也不假装它属于今天。
 */
export function groupByDay(todos, now = Date.now()) {
  const list = Array.isArray(todos) ? todos : [];
  const buckets = new Map();
  const undated = [];

  for (const todo of list) {
    if (typeof todo?.createdAt === "number" && todo.createdAt > 0) {
      const key = dayKey(todo.createdAt);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(todo);
    } else {
      undated.push(todo);
    }
  }

  const groups = [...buckets.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([key, items]) => ({ key, label: dayLabel(key, now), todos: items }));

  // "更早"永远排最后 —— 它不是一个具体日期，放在时间轴上没有位置
  if (undated.length) groups.push({ key: 0, label: "更早", todos: undated });
  return groups;
}

/** 某一组的完成情况，给折叠标题用 */
export function groupStat(todos) {
  const total = todos?.length ?? 0;
  const done = (todos ?? []).filter((t) => t.done === true).length;
  return { total, done, open: total - done };
}
