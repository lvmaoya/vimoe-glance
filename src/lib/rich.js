/**
 * 富文本渲染：把 feed 正文的 HTML 转成 React 元素。
 *
 * 为什么不用 rehype 那一套：完整栈要 226KB（gzip 62KB），
 * 跟整个插件现有体积差不多。而我们要的只是"保留几种标签的样式"，
 * 不需要通用 AST 工具链。
 *
 * 安全性靠**白名单**：允许的标签才渲染，其余一律降级成子节点。
 * 这样 script / style / iframe / onclick 这些东西根本进不来，
 * 比"先 dangerouslySetInnerHTML 再消毒"可控得多。
 */

import { createElement, Fragment } from "react";

/**
 * 允许的标签。
 *
 * 只收正文里真的会出现的排版标签。刻意不收：
 *   - script / style / iframe / object / embed —— 执行或外部资源
 *   - form / input / button —— 交互控件，在阅读视图里没有意义
 *   - video / audio —— 小窗里放不下，也没必要
 */
const ALLOWED = new Set([
  "p", "br", "hr",
  "a", "strong", "b", "em", "i", "u", "s", "del", "ins", "mark",
  "code", "pre", "kbd", "samp",
  "ul", "ol", "li",
  "h1", "h2", "h3", "h4", "h5", "h6",
  "blockquote", "q", "cite",
  "img", "figure", "figcaption",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td",
  "div", "span", "sup", "sub", "small",
]);

/** 属性白名单：只保留展示需要的，事件处理器和 style 一律不带。 */
const ALLOWED_ATTRS = {
  a: ["href", "title"],
  img: ["src", "alt", "title", "width", "height"],
  td: ["colspan", "rowspan"],
  th: ["colspan", "rowspan"],
  ol: ["start"],
  code: ["class"], // 语言标记，如 language-js
  pre: ["class"],
};

/** 只放行 http(s) 和相对地址，挡掉 javascript: / data: 之类的伪协议。 */
function safeHref(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  // 相对地址原样保留（很多 feed 用相对路径）
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) return raw;
  return /^https?:/i.test(raw) ? raw : null;
}

function safeSrc(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  // 图片允许 http(s)；data: 只放行图片类型，挡掉 text/html 之类的伪装
  if (/^data:image\//i.test(raw)) return raw;
  if (/^https?:/i.test(raw)) return raw;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) return raw;
  return null;
}

function propsFor(element, tag) {
  const allowed = ALLOWED_ATTRS[tag];
  if (!allowed) return {};

  const props = {};
  for (const name of allowed) {
    const value = element.getAttribute(name);
    if (value === null) continue;

    if (name === "href") {
      const href = safeHref(value);
      if (href) {
        props.href = href;
        props.target = "_blank";
        props.rel = "noreferrer noopener";
      }
      continue;
    }
    if (name === "src") {
      const src = safeSrc(value);
      if (src) props.src = src;
      continue;
    }
    props[name] = value;
  }

  // 图片挂在正文里，加载失败不该撑破布局
  if (tag === "img") props.loading = "lazy";
  return props;
}

/**
 * 递归转换。不认识的标签**不丢弃**，而是把它自己摘掉、把子节点提上来 ——
 * 这样即使 feed 用了 <article> 或自定义标签，里面的文字也不会消失。
 */
function convert(node, keyPrefix) {
  const out = [];
  let index = 0;

  for (const child of node.childNodes) {
    const key = `${keyPrefix}-${index++}`;

    // 文本节点
    if (child.nodeType === 3) {
      const text = child.nodeValue;
      if (text && text.trim()) out.push(text);
      continue;
    }

    // 只处理元素节点
    if (child.nodeType !== 1) continue;

    const tag = child.tagName.toLowerCase();

    // 这些标签连同内容一起丢掉
    if (tag === "script" || tag === "style" || tag === "noscript" || tag === "template") {
      continue;
    }

    if (!ALLOWED.has(tag)) {
      // 降级：保留内容，去掉自己不认识的这层壳
      out.push(createElement(Fragment, { key }, ...convert(child, key)));
      continue;
    }

    // <br> 和 <hr> 是空元素
    if (tag === "br" || tag === "hr") {
      out.push(createElement(tag, { key }));
      continue;
    }

    const props = propsFor(child, tag);
    out.push(createElement(tag, { key, ...props }, ...convert(child, key)));
  }

  return out;
}

/**
 * 把一段 HTML 转成可以直接放进 JSX 的节点数组。
 * @param {string} html
 * @returns {Array}
 */
export function renderRich(html) {
  if (!html) return null;

  // 有些源把 HTML 再转义一层（&lt;p&gt;），不先解码会被整段当纯文本
  const source = unescapeOnce(html);

  // 用 text/html 解析：不挂在文档上，图片/脚本都不会触发加载
  const doc = new DOMParser().parseFromString(`<body>${source}</body>`, "text/html");
  if (!doc.body) return null;

  return convert(doc.body, "r");
}

/** 只解一层实体，`&amp;` 必须最后解。 */
function unescapeOnce(text) {
  if (!/&(?:lt|gt|amp|quot|#39|#x27);/.test(text)) return text;
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&amp;/g, "&");
}

/** 正文去掉标签后的纯文本，用于列表预览和字数判断。 */
export function richToText(html) {
  if (!html) return "";
  const doc = new DOMParser().parseFromString(`<body>${unescapeOnce(html)}</body>`, "text/html");
  for (const node of doc.querySelectorAll("script,style,noscript")) node.remove();
  for (const node of doc.querySelectorAll("p,div,br,li,h1,h2,h3,h4,h5,h6,tr,blockquote,pre")) {
    node.insertAdjacentText("afterend", "\n");
  }
  return (doc.body?.textContent ?? "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
