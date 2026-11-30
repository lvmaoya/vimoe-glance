/**
 * 给 agent 用的日期解析。
 *
 * 模型的输入是自然语言（"明天"、"下周一"、"2026-12-05"），
 * 但写进存储的必须是当天零点的毫秒时间戳 —— 界面按天分组
 * 用的是精确到日的时间戳，差几毫秒就会分到不同的桶里。
 *
 * 只支持相对少的几种写法，但都精确：
 *   相对  今天 / 明天 / 后天 / 昨天 / 前天
 *   偏移  +3 / -2 / 3天后 / 2天前
 *   周几  周一…周日（含"下周三"），落到未来最近的那一天
 *   绝对  2026-12-05 / 12-05 / 2026/12/5
 *
 * 失败返回 null，调用方决定是报错还是回落到今天 —— 不猜。
 */

const DAY_MS = 864e5;

/** 某天的零点 */
function startOf(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** 加减天数。用 Date 构造器而不是加减毫秒 —— 夏令时那天不是 24 小时。 */
function addDays(start, delta) {
  const d = new Date(start);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta).getTime();
}

/** 宽松匹配：全角数字、多余空格、中文标点都容错 */
function normalize(input) {
  return String(input ?? "")
    .trim()
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[／]/g, "/")
    .replace(/[－—–]/g, "-")
    .replace(/\s+/g, "");
}

/**
 * 解析成一个"当天零点"的时间戳。
 *
 * @param {string} input 用户/模型给的日期说法
 * @param {number} now   基准时刻，测试时注入
 * @returns {{ start: number, label: string } | null}
 */
export function parseDay(input, now = Date.now()) {
  const raw = normalize(input);
  if (!raw) return null;

  const today = startOf(new Date(now));

  // —— 相对日 ——
  const relative = {
    今天: 0, 今日: 0,
    明天: 1, 明日: 1,
    后天: 2, 後天: 2,
    大后天: 3,
    昨天: -1, 昨日: -1,
    前天: -2,
  };
  if (raw in relative) {
    return { start: addDays(today, relative[raw]), label: raw };
  }

  // —— 纯数字，当作"几天后" ——
  // 模型有时会传 0 / 1 / -1 表示今天/明天/昨天
  if (/^[+-]?\d{1,2}$/.test(raw)) {
    const delta = Number(raw);
    // 限制在 ±60 天，避免把 9999 当成偏移量
    if (Number.isFinite(delta) && Math.abs(delta) <= 60) {
      return { start: addDays(today, delta), label: `${delta} 天后` };
    }
    return null;
  }

  // —— N天前 / N天后 ——
  const offset = raw.match(/^(\d{1,3})天后?$/);
  if (offset) {
    const delta = Number(offset[1]);
    if (delta <= 366) return { start: addDays(today, delta), label: raw };
    return null;
  }
  const back = raw.match(/^(\d{1,3})天前?$/);
  if (back) {
    const delta = Number(back[1]);
    if (delta <= 366) return { start: addDays(today, -delta), label: raw };
    return null;
  }

  // —— 周几 ——
  // "周一"…"周日" / "周天" / "下周三"
  const week = raw.match(/^(下{0,2})(?:周|星期|礼拜)([一二三四五六日天])$/);
  if (week) {
    const table = { 一: 0, 二: 1, 三: 2, 四: 3, 五: 4, 六: 5, 日: 6, 天: 6 };
    const target = table[week[2]];
    // JS 的 getDay() 周日是 0，转成周一为 0
    const current = (new Date(today).getDay() + 6) % 7;
    // 不加"下周"时落到未来最近的那一天；正好是今天就取今天
    let delta = (target - current + 7) % 7;
    // "下周三"表示下个自然周，退化为 +7 后仍落在周三
    if (week[1].length === 1) delta += 7;
    if (week[1].length === 2) delta += 14;
    return { start: addDays(today, delta), label: raw };
  }

  // —— 绝对日期 ——
  // 2026-12-05 / 2026/12/5
  const full = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (full) {
    const [, y, m, d] = full;
    const year = Number(y);
    const month = Number(m) - 1;
    const date = Number(d);
    if (month < 0 || month > 11 || date < 1 || date > 31) return null;
    const built = new Date(year, month, date);
    // 校验没有溢出（比如 2 月 30 日会滚到 3 月）
    if (built.getFullYear() !== year || built.getMonth() !== month || built.getDate() !== date) return null;
    return { start: startOf(built), label: raw };
  }

  // 12-05 / 12/5，年份取基准年；如果算出来是过去，顺延到明年
  const monthDay = raw.match(/^(\d{1,2})[-/](\d{1,2})$/);
  if (monthDay) {
    const month = Number(monthDay[1]) - 1;
    const date = Number(monthDay[2]);
    if (month < 0 || month > 11 || date < 1 || date > 31) return null;
    const year = new Date(now).getFullYear();
    let built = new Date(year, month, date);
    if (built.getMonth() !== month || built.getDate() !== date) return null;
    if (startOf(built) < today) built = new Date(year + 1, month, date);
    return { start: startOf(built), label: raw };
  }

  return null;
}

/** 把时间戳按 yyyy-mm-dd 给模型看，比裸数字好读 */
export function isoDay(start) {
  const d = new Date(start);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}
