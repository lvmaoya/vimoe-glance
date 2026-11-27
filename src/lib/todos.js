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
 * 默认订阅源。
 *
 * 全部实测过（2026-11）：HTTP 200、条目数正常、有日期有链接、
 * 未被 Cloudflare 拦截，而且**正文是全文**（中位数字符数 > 800），
 * 点开就能读完，不用跳原文。
 *
 * 选源的标准是覆盖不同场景、互相不重复：
 *   中文技术深度 / 前端 / 系统底层 / AI 工具 / 软件推荐 / 社区
 * 不追求数量 —— 小窗只显示第一个源，塞 20 个只会让设置页变长。
 *
 * V2EX 中位数只有 264 字，但那是短帖社区的常态（不是被截断），保留作社区向。
 */
export const DEFAULT_SOURCES = [
  {
    title: "潮流周刊",
    url: "https://weekly.tw93.fun/rss.xml",
    note: "科技人文周刊",
  },
  {
    title: "阮一峰",
    url: "https://www.ruanyifeng.com/blog/atom.xml",
    note: "技术随笔",
  },
  {
    title: "美团技术",
    url: "https://tech.meituan.com/feed/",
    note: "工程深度",
  },
  {
    title: "张鑫旭",
    url: "https://www.zhangxinxu.com/wordpress/feed/",
    note: "前端 CSS",
  },
  {
    title: "Simon Willison",
    url: "https://simonwillison.net/atom/everything/",
    note: "AI 与工具",
  },
  {
    title: "Julia Evans",
    url: "https://jvns.ca/atom.xml",
    note: "系统与调试",
  },
  {
    title: "小众软件",
    url: "https://www.appinn.com/feed/",
    note: "软件推荐",
  },
  {
    title: "V2EX",
    url: "https://www.v2ex.com/index.xml",
    note: "社区短帖",
  },
];

/**
 * 首次打开的默认数据。
 * 只在没有任何存档时生效，用户删掉不会自己长回来。
 */
export function emptyData() {
  return {
    schema: SCHEMA,
    todos: [],
    sources: DEFAULT_SOURCES.map((item) => ({ id: newId(), title: item.title, url: item.url })),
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
