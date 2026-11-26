/** 宿主侧挂在同源下的只读接口前缀。 */
const PREFIX = "/dsh-glance/api";

/**
 * 探测哪条 origin 能通：桌面端面板从 file:// 加载，浏览器端是同源。
 * 探测走 /feeds（本地常量，不碰上游），一次就够。
 */
const ORIGINS = (() => {
  const list = [];
  try {
    if (location.origin && location.origin !== "null") list.push(location.origin);
  } catch {}
  list.push("http://127.0.0.1:43120", "http://localhost:43120");
  return [...new Set(list)];
})();

let base = null;

async function ensureBase() {
  if (base) return base;
  for (const origin of ORIGINS) {
    try {
      const res = await fetch(`${origin}${PREFIX}/feeds`, {
        credentials: "omit",
        headers: { accept: "application/json" },
      });
      if (!res.ok) continue;
      const data = await res.json();
      if (data && data.ok) {
        base = origin;
        return origin;
      }
    } catch {
      /* 换下一条 */
    }
  }
  throw new Error("找不到宿主（插件可能已卸载）");
}

export async function call(path, params) {
  const origin = await ensureBase();
  const url = new URL(`${origin}${PREFIX}/${path}`);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  const res = await fetch(url, { credentials: "omit", headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`接口返回 ${res.status}`);
  const data = await res.json();
  if (data && data.ok === false) throw new Error(data.error || "接口失败");
  return data;
}
