const KEY = "__dg_prefs";

/** 允许的预设；值不合法就回落默认，避免旧数据把界面搞坏。 */
export const PREFS = [
  {
    key: "theme",
    label: "主题",
    desc: "跟随系统，或强制指定深浅色",
    value: "auto",
    options: [
      { id: "auto", label: "跟随系统" },
      { id: "light", label: "浅色" },
      { id: "dark", label: "深色" },
    ],
  },
  {
    key: "font",
    label: "字号",
    desc: "列表与正文的文字大小",
    value: "md",
    options: [
      { id: "sm", label: "小" },
      { id: "md", label: "标准" },
      { id: "lg", label: "大" },
    ],
  },
  {
    key: "radius",
    label: "圆角",
    desc: "小窗四个角的弧度",
    value: "md",
    options: [
      { id: "sm", label: "直角" },
      { id: "md", label: "圆润" },
      { id: "lg", label: "很圆" },
    ],
  },
  {
    key: "density",
    label: "密度",
    desc: "列表行高，影响一屏能看几条",
    value: "md",
    options: [
      { id: "sm", label: "紧凑" },
      { id: "md", label: "标准" },
      { id: "lg", label: "宽松" },
    ],
  },
];

const DEFAULTS = Object.fromEntries(PREFS.map((p) => [p.key, p.value]));

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw);
    const out = { ...DEFAULTS };
    for (const pref of PREFS) {
      if (pref.options.some((o) => o.id === parsed?.[pref.key])) out[pref.key] = parsed[pref.key];
    }
    return out;
  } catch {
    return { ...DEFAULTS };
  }
}

/** 只存外观，绝不存 feed / topicId / 标题这类「刚在看什么」。 */
export function savePrefs(prefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* 存不了就不存，不影响使用 */
  }
}
