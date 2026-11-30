/**
 * Todo 数据层。
 *
 * 只有一个列表：数组顺序就是显示顺序，不再有 order 字段要维护。
 * 拖动排序 = 在数组里 splice，简单到不会有边界情况。
 *
 * 数据只存浏览器 localStorage，不往宿主发任何请求。
 */

const KEY = "__dg_data";
const SCHEMA = 3;

/** 合法的时间戳：正数且不是未来太远（容一点时钟漂移） */
function isTime(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value < Date.now() + 864e5;
}

export function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * 默认订阅源（两级结构）。
 *
 * 全部实测过（2026-11）：
 *   - HTTP 200、条目数正常、未被 Cloudflare 拦截
 *   - **正文是全文**（去标签后中位字符数 > 1400），点开能直接读完
 *   - 有日期字段（否则排序会错）
 *   - **最近在更新** —— 这一条最容易忽略：
 *     酷壳最新文章停在 43 个月前，Brendan Gregg 停在 10 个月前，
 *     都被剔掉了。光看"能不能抓到"会把这些死源当成好源。
 *
 * V2EX 单独做成分组：它有 10 个可用板块（实测），
 * 全站混着二手交易和生活帖，分组后可以只留技术板块。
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
    url: "https://tech.meituan.com/rss.xml",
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
    note: "社区 · 10 个板块",
    children: [
      { title: "技术", url: "https://www.v2ex.com/feed/tab/tech.xml" },
      { title: "创意", url: "https://www.v2ex.com/feed/tab/creative.xml" },
      { title: "问与答", url: "https://www.v2ex.com/feed/tab/qna.xml" },
      { title: "酷工作", url: "https://www.v2ex.com/feed/tab/jobs.xml" },
      { title: "交易", url: "https://www.v2ex.com/feed/tab/deals.xml" },
      { title: "城市", url: "https://www.v2ex.com/feed/tab/city.xml" },
      { title: "Python", url: "https://www.v2ex.com/feed/python.xml" },
      { title: "Go", url: "https://www.v2ex.com/feed/go.xml" },
      { title: "Apple", url: "https://www.v2ex.com/feed/tab/apple.xml" },
      { title: "全站", url: "https://www.v2ex.com/index.xml" },
    ],
  },
];

/**
 * 备选源 —— 也全部实测过，只是不放进默认（默认太多会让设置页太长）。
 * 用户想加可以从这里复制。
 */
export const EXTRA_SOURCES = [
  { title: "fly.io", url: "https://fly.io/blog/feed.xml", note: "15396 字 · 4 天前" },
  { title: "Netflix Tech", url: "https://netflixtechblog.com/feed", note: "16352 字 · 9 天前" },
  { title: "Cloudflare", url: "https://blog.cloudflare.com/rss/", note: "12015 字 · 2 天前" },
  { title: "GitHub Blog", url: "https://github.blog/feed/", note: "9224 字 · 1 天前" },
  { title: "阮一峰周刊", url: "https://feeds.feedburner.com/ruanyifeng", note: "5348 字 · 3 小时前" },
  { title: "爱范儿", url: "https://www.ifanr.com/feed", note: "4241 字 · 1 分钟前" },
];

/**
 * 首次打开的默认数据。
 * 只在没有任何存档时生效，用户删掉不会自己长回来。
 */
export function emptyData() {
  return {
    schema: SCHEMA,
    todos: [],
    sources: DEFAULT_SOURCES.map(withIds),
    // 小窗里显示哪个源。null 表示还没选过，取第一个叶子
    activeSourceId: null,
  };
}

/** 递归补 id，并把 children 也补全。导出是给宿主侧铺默认源用的。 */
export function withIds(item) {
  const node = { id: newId(), title: item.title };
  if (typeof item.url === "string") node.url = item.url;
  if (Array.isArray(item.children)) node.children = item.children.map(withIds);
  return node;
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
        // 老数据没有这两个字段，读进来是 undefined —— 统计那边要能接受这种
        createdAt: isTime(t.createdAt) ? t.createdAt : undefined,
        doneAt: isTime(t.doneAt) ? t.doneAt : undefined,
      }));

    // 兼容旧版 sites 字段（那时存的是普通网址）；迁移过来时补成 feed 地址
    const rawSources = Array.isArray(parsed.sources)
      ? parsed.sources
      : Array.isArray(parsed.sites)
        ? parsed.sites
        : [];

    const sources = normalizeSources(rawSources);
    // 存的是 id，但如果那个源已经被删了，这里就落空 —— 由调用方回落到第一个叶子
    const activeSourceId = typeof parsed.activeSourceId === "string" ? parsed.activeSourceId : null;

    return { schema: SCHEMA, todos, sources, activeSourceId };
  } catch {
    return emptyData();
  }
}

/**
 * 读盘时修正源列表。
 *
 * 宽度优先地逐层校验：单源必须有 url，分组的 children 递归处理，
 * children 全坏掉的分组直接丢掉。老版本的扁平数组（没有 children）
 * 原样兼容 —— 不主动改写成分组，避免用户升级后看见结构突变。
 */
function normalizeSources(list) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item !== "object") continue;
    const title = typeof item.title === "string" && item.title ? item.title : "";

    if (Array.isArray(item.children)) {
      const children = normalizeSources(item.children);
      if (!children.length) continue;
      out.push({ id: typeof item.id === "string" ? item.id : newId(), title: title || "分组", children });
      continue;
    }

    if (typeof item.url !== "string") continue;
    out.push({
      id: typeof item.id === "string" ? item.id : newId(),
      url: item.url,
      title: title || item.url,
    });
  }
  return out;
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
  return {
    ...data,
    todos: [
      // createdAt 用毫秒时间戳：统计要按日期分组，字符串日期不好排序也不好比较
      { id: newId(), text: trimmed, done: false, createdAt: Date.now() },
      ...data.todos,
    ],
  };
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
  return {
    ...data,
    todos: data.todos.map((t) => {
      if (t.id !== id) return t;
      const done = !t.done;
      // 撤销完成时把 doneAt 清掉，避免留下一条"做完了但又没做完"的记录
      return { ...t, done, doneAt: done ? Date.now() : undefined };
    }),
  };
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

/* —— 按天浏览 —— */

const DAY_MS = 864e5;

/** 时间戳归到当天零点。用本地时区，跨时区不该改变"这是哪一天"。 */
export function dayStart(time) {
  const d = new Date(time);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** 今天零点 */
export function todayStart(now = Date.now()) {
  return dayStart(now);
}

/** 加减天数。用 Date 构造器而不是加减毫秒 —— 夏令时那天不是 24 小时。 */
export function shiftDay(start, delta) {
  const d = new Date(start);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta).getTime();
}

/**
 * 标题文案：一律给具体日期。
 *
 * 不用「今天 / 昨天」这类相对说法 —— 翻着看的时候，
 * 「今天」和「昨天」要用户自己在脑子里换算成日期，
 * 而且"哪一份是哪天"的对照关系在连翻几下之后就断了。
 * 直接显示「11月27日 周五」永远没有歧义。
 *
 * now 参数保留是为了调用方签名稳定（PanelHead 会传），
 * 但现在不再参与计算。
 */
export function dateLabel(start, now = Date.now()) {
  const d = new Date(start);
  const md = todayLabel(d);
  // 不是今年的补上年份 —— 否则「5月3日」和去年那天长得一模一样
  return d.getFullYear() === new Date(now).getFullYear() ? md : `${d.getFullYear()}年${md}`;
}

/** 只留某一天创建的待办。start 为 null 表示不过滤。 */
export function todosOnDay(todos, start) {
  if (start === null || start === undefined) return Array.isArray(todos) ? todos : [];
  return (Array.isArray(todos) ? todos : []).filter((t) => {
    // 没有 createdAt 的老数据显示不了日期，任何具体的一天都不包含它
    if (typeof t.createdAt !== "number" || t.createdAt <= 0) return false;
    return dayStart(t.createdAt) === start;
  });
}

/** 有记录的日期（新在前），用来知道能往前翻到哪 */
export function daysWithTodos(todos) {
  const set = new Set();
  for (const t of Array.isArray(todos) ? todos : []) {
    if (typeof t.createdAt === "number" && t.createdAt > 0) set.add(dayStart(t.createdAt));
  }
  return [...set].sort((a, b) => b - a);
}
