/**
 * Feed 解析。
 *
 * 同时吃 RSS 2.0 和 Atom —— V2EX 用的是 Atom（条目叫 <entry>），
 * 很多博客用 RSS 2.0（条目叫 <item>），两边都得认。
 *
 * 用 DOMParser 而不是正则：feed 里的正文常常带 HTML，正则会被嵌套标签搞乱。
 */

/** 优先拿正文，退而求其次拿摘要。 */
function pickContent(entry, kind) {
  if (kind === "atom") {
    const content = entry.querySelector("content");
    // type="xhtml" 时内容包在 <div> 里，textContent 会把标签吃掉，
    // 所以要 innerHTML 取原文
    if (content) {
      if (content.getAttribute("type") === "xhtml") {
        const div = content.querySelector("div");
        return div ? div.innerHTML : content.innerHTML;
      }
      return content.textContent ?? "";
    }
    const summary = entry.querySelector("summary");
    return summary?.textContent ?? "";
  }

  const encoded = entry.querySelector("encoded"); // content:encoded
  if (encoded?.textContent) return encoded.textContent;
  const description = entry.querySelector("description");
  return description?.textContent ?? "";
}

function pickLink(entry, kind) {
  if (kind === "atom") {
    // <link rel="alternate" href="...">，没有 rel 的也算
    const links = [...entry.querySelectorAll("link")];
    const alternate = links.find((l) => (l.getAttribute("rel") ?? "alternate") === "alternate");
    return alternate?.getAttribute("href") ?? links[0]?.getAttribute("href") ?? "";
  }
  return entry.querySelector("link")?.textContent?.trim() ?? "";
}

function pickText(entry, ...names) {
  for (const name of names) {
    const node = entry.querySelector(name);
    if (node?.textContent) return node.textContent.trim();
  }
  return "";
}

/**
 * 解析一份 feed。
 * @returns {{title: string, items: Array<{id,title,link,date,author,content}>}}
 */
export function parseFeed(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, "application/xml");

  // 解析失败时 DOMParser 会给一个含 parsererror 的文档
  if (doc.querySelector("parsererror")) {
    throw new Error("不是合法的 XML，可能不是订阅地址");
  }

  const atom = doc.documentElement?.tagName === "feed";
  const kind = atom ? "atom" : "rss";
  const entries = [...doc.querySelectorAll(atom ? "entry" : "item")];

  const feedTitle = pickText(doc.documentElement, "title") || "";

  const items = entries.map((entry, index) => {
    const date =
      pickText(entry, "published", "updated", "pubDate", "dc:date") || "";
    return {
      // Atom 的 <id> 是 tag: 开头，够唯一；RSS 常常没有 id，用链接兜底
      id: pickText(entry, "id", "guid") || pickLink(entry, kind) || `p${index}`,
      title: pickText(entry, "title") || "（无标题）",
      link: pickLink(entry, kind),
      date,
      author: pickText(entry, "name", "author", "dc:creator"),
      content: pickContent(entry, kind),
    };
  });

  return { title: feedTitle, items };
}

/**
 * HTML 正文转纯文本。
 *
 * feed 里的正文是 HTML 片段，直接塞进 React 会显示成标签。
 * 用 dangerouslySetInnerHTML 又等于执行外部内容里的脚本 —— 不值得为这点排版冒险。
 * 所以降级成文本：段落之间换行，读起来够用。
 */
export function htmlToText(html) {
  if (!html) return "";

  // 用 DOMParser 而不是临时 div：不挂到文档上，图片/脚本都不会触发加载
  const doc = new DOMParser().parseFromString(
    `<body>${html}</body>`,
    "text/html",
  );
  // 脚本、样式直接丢掉
  for (const node of doc.querySelectorAll("script,style,noscript")) node.remove();

  // 块级元素后面补换行，否则所有段落会粘成一行
  for (const node of doc.querySelectorAll("p,div,br,li,h1,h2,h3,h4,h5,h6,tr")) {
    node.insertAdjacentText("afterend", "\n");
  }

  const text = doc.body?.textContent ?? "";
  return text
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 相对时间：3 分钟前 / 2 小时前 / 昨天 / 11月20日。 */
export function relativeTime(iso, now = Date.now()) {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";

  const diff = now - then;
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diff < minute) return "刚刚";
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 2 * day) return "昨天";
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前`;

  const date = new Date(then);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}
