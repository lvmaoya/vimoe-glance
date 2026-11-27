/**
 * Todo 数据层。
 *
 * 只有一个列表：数组顺序就是显示顺序，不再有 order 字段要维护。
 * 拖动排序 = 在数组里 splice，简单到不会有边界情况。
 *
 * 数据只存浏览器 localStorage，不往宿主发任何请求。
 */

const KEY = "__dg_data";
const SCHEMA = 2;

export function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * 首次打开的默认数据。
 *
 * 预置 V2EX 全站：空着的话「订阅」页第一眼是白板。
 * 只在没有任何存档时生效，用户删掉不会自己长回来。
 */
export function emptyData() {
  return {
    schema: SCHEMA,
    todos: [],
    sources: [
      {
        id: newId(),
        title: "V2EX",
        url: "https://www.v2ex.com/index.xml",
      },
    ],
  };
}

/** 读盘。任何异常都回落到空数据 —— 坏数据不该让界面打不开。 */
export function loadData() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyData();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return emptyData();

    const todos = (Array.isArray(parsed.todos) ? parsed.todos : [])
      .filter((t) => t && typeof t.text === "string")
      .map((t) => ({
        id: typeof t.id === "string" ? t.id : newId(),
        text: t.text.slice(0, 500),
        done: t.done === true,
      }));

    // 兼容旧版 sites 字段（那时存的是普通网址）；迁移过来时补成 feed 地址
    const rawSources = Array.isArray(parsed.sources)
      ? parsed.sources
      : Array.isArray(parsed.sites)
        ? parsed.sites
        : [];

    const sources = rawSources
      .filter((s) => s && typeof s.url === "string")
      .map((s) => ({
        id: typeof s.id === "string" ? s.id : newId(),
        url: s.url,
        title: typeof s.title === "string" && s.title ? s.title : s.url,
      }));

    return { schema: SCHEMA, todos, sources };
  } catch {
    return emptyData();
  }
}

export function saveData(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* 存不了就算了，不弹窗打断 */
  }
}

/** 新任务放最上面 —— 刚写的那条应该一眼看见。 */
export function addTodo(data, text) {
  const trimmed = String(text ?? "").trim().slice(0, 500);
  if (!trimmed) return data;
  return { ...data, todos: [{ id: newId(), text: trimmed, done: false }, ...data.todos] };
}

export function updateTodo(data, id, patch) {
  return {
    ...data,
    todos: data.todos.map((t) =>
      t.id === id
        ? { ...t, ...patch, text: patch.text !== undefined ? String(patch.text).trim().slice(0, 500) : t.text }
        : t,
    ),
  };
}

export function removeTodo(data, id) {
  return { ...data, todos: data.todos.filter((t) => t.id !== id) };
}

export function toggleTodo(data, id) {
  return { ...data, todos: data.todos.map((t) => (t.id === id ? { ...t, done: !t.done } : t)) };
}

export function clearDone(data) {
  return { ...data, todos: data.todos.filter((t) => !t.done) };
}

/** 把 id 挪到 toIndex（数组下标）。越界自己收敛，不抛错。 */
export function moveTodo(data, id, toIndex) {
  const from = data.todos.findIndex((t) => t.id === id);
  if (from < 0) return data;
  const todos = [...data.todos];
  const [moving] = todos.splice(from, 1);
  const to = Math.max(0, Math.min(toIndex, todos.length));
  todos.splice(to, 0, moving);
  return { ...data, todos };
}

export function remainingCount(data) {
  return data.todos.filter((t) => !t.done).length;
}

export function doneCount(data) {
  return data.todos.filter((t) => t.done).length;
}

/** 标题栏用：今天 + 月日 + 星期，如「8月14日 周四」。 */
export function todayLabel(date = new Date()) {
  const weekday = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][date.getDay()];
  return `${date.getMonth() + 1}月${date.getDate()}日 ${weekday}`;
}
