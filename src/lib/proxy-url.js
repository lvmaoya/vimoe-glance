/**
 * 代理地址的编解码。
 *
 * 浏览器侧需要把任意 URL 塞进路径段，所以用 base64url；
 * 宿主侧解回原始地址。两端共用同一份实现，避免写法漂移。
 *
 * 为什么不用 encodeURIComponent：它会把整个 URL 变成一长串 %XX，
 * 路由匹配和日志都不好看；base64url 只含 [A-Za-z0-9_-]，不会碰到路径分隔符。
 */

const PREFIX = "/dsh-glance/page/";

export function encodeTarget(url) {
  const bytes = new TextEncoder().encode(url);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeTarget(token) {
  try {
    let b64 = String(token).replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const binary = atob(b64);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/** 拼出 iframe 用的代理地址。 */
export function proxied(url) {
  return PREFIX + encodeTarget(url);
}
