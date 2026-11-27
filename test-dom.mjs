/**
 * 极小的 DOM 桩，只为在 Node 里测 feed 解析。
 *
 * 不装 jsdom 的原因：feed.js 只用到 DOMParser + querySelector(All) + textContent
 * + getAttribute，为这点功能拉一个完整 DOM 实现不划算。
 *
 * 这个桩只支持这些选择器形态：
 *   "entry" "item" "content" "summary" "link" "title" "id" "guid"
 *   "description" "encoded" "parsererror" "script,style,noscript"（逗号列表）
 * 够用即可，不追求通用。
 */

class TextNode {
  constructor(value) {
    this.nodeType = 3;
    this.nodeValue = value;
    this.textContent = value;
    // 文本节点没有子节点，rich.js 递归时会读 childNodes
    this.childNodes = [];
    this.children = [];
  }
}

class El {
  constructor(name, attrs = {}) {
    this.nodeType = 1; // 真实 DOM 里元素节点是 1，文本是 3
    this.nodeName = name;
    this.tagName = name;
    this.attributes = attrs;
    this.children = [];
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
  }

  /** 真实 DOM 里 childNodes 含文本节点，children 只有元素。 */
  get childNodes() {
    return this.children;
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  get textContent() {
    return this.children
      .map((child) => (child instanceof TextNode ? child.nodeValue : child.textContent))
      .join("");
  }

  get innerHTML() {
    return this.textContent;
  }

  _all(out = []) {
    for (const child of this.children) {
      if (child instanceof El) {
        out.push(child);
        child._all(out);
      }
    }
    return out;
  }

  querySelectorAll(selector) {
    // 真实浏览器的 CSS 选择器里 `dc:creator` 会抛错（dc 被当成伪类）。
    // 桩如果放行，就会漏掉线上必崩的 bug —— 所以这里也要抛。
    for (const part of String(selector).split(",")) {
      const name = part.trim();
      if (name.includes(":") && !/^[\w-]+:[\w-]+$/.test(name.split(":").pop() ?? "")) {
        // 形如 a:first-child 这种合法伪类不管；含未知伪类就抛
        if (/^[a-z]+:/i.test(name)) {
          throw new SyntaxError(
            `Failed to execute 'querySelector' on 'Element': '${name}' is not a valid selector.`,
          );
        }
      }
    }

    const wanted = new Set(
      String(selector)
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
    );
    return this._all().filter((node) => wanted.has(node.tagName));
  }

  remove() {
    const parent = this._parent;
    if (!parent) return;
    const at = parent.children.indexOf(this);
    if (at >= 0) parent.children.splice(at, 1);
  }

  /** htmlToText 用它给块级元素后面补换行。 */
  insertAdjacentText(where, text) {
    if (where !== "afterend") return;
    const parent = this._parent;
    if (!parent) return;
    const at = parent.children.indexOf(this);
    if (at >= 0) parent.children.splice(at + 1, 0, new TextNode(text));
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  /** 按字面名字匹配，不解析冒号 —— 命名空间前缀要用这个。 */
  getElementsByTagName(name) {
    return this._all().filter((node) => node.tagName === name);
  }
}

/** 够用的 XML 解析：认标签、属性、CDATA、纯文本。不处理命名空间前缀以外的语法。 */
function parseXml(source) {
  let index = 0;
  const root = new El("#document");
  const stack = [root];
  const top = () => stack[stack.length - 1];

  while (index < source.length) {
    const lt = source.indexOf("<", index);
    if (lt < 0) {
      const tail = source.slice(index);
      if (tail.trim()) top().children.push(new TextNode(tail));
      break;
    }
    if (lt > index) {
      const text = source.slice(index, lt);
      if (text.trim()) top().children.push(new TextNode(text));
    }

    if (source.startsWith("<![CDATA[", lt)) {
      const end = source.indexOf("]]>", lt);
      const raw = source.slice(lt + 9, end < 0 ? source.length : end);
      top().children.push(new TextNode(raw));
      index = end < 0 ? source.length : end + 3;
      continue;
    }

    if (source.startsWith("<?", lt)) {
      const end = source.indexOf("?>", lt);
      index = end < 0 ? source.length : end + 2;
      continue;
    }

    if (source.startsWith("<!", lt)) {
      // DOCTYPE 之类的声明，不属于元素树
      const end = source.indexOf(">", lt);
      index = end < 0 ? source.length : end + 1;
      continue;
    }

    if (source.startsWith("<!--", lt)) {
      const end = source.indexOf("-->", lt);
      index = end < 0 ? source.length : end + 3;
      continue;
    }

    const gt = source.indexOf(">", lt);
    if (gt < 0) break;
    const raw = source.slice(lt + 1, gt).trim();

    if (raw.startsWith("/")) {
      if (stack.length > 1) stack.pop();
    } else {
      const selfClosing = raw.endsWith("/");
      const body = selfClosing ? raw.slice(0, -1).trim() : raw;
      const space = body.search(/\s/);
      const name = space < 0 ? body : body.slice(0, space);
      const attrs = {};
      if (space > 0) {
        for (const match of body.slice(space).matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) {
          attrs[match[1]] = match[2];
        }
      }
      const node = new El(name, attrs);
      node._parent = top();
      top().children.push(node);
      if (!selfClosing) stack.push(node);
    }
    index = gt + 1;
  }

  return root;
}

/** 按 DOMParser 的行为返回一个带 documentElement 的文档。 */
export class FakeDOMParser {
  parseFromString(source, mime) {
    // text/html 模式（htmlToText 用）：不做 feed 校验，永远给一个能用的文档
    if (mime === "text/html") {
      const root = parseXml(String(source));
      const documentElement = root.children.find((child) => child instanceof El) ?? null;
      root.documentElement = documentElement;
      root.body = root.querySelector("body") ?? documentElement;
      return root;
    }

    const root = parseXml(String(source));
    const documentElement = root.children.find((child) => child instanceof El) ?? null;

    // 模拟 DOMParser 对坏内容的处理：根不是 feed 就造一个 parsererror。
    // 真实浏览器对纯 HTML 也会给 parsererror（XML 解析失败）。
    const name = documentElement?.tagName?.toLowerCase() ?? "";
    const looksLikeFeed = name === "feed" || name === "rss" || name === "rdf";
    if (!documentElement || !looksLikeFeed) {
      const doc = new El("#document");
      const error = new El("parsererror");
      error.children.push(new TextNode("bad xml"));
      doc.children.push(error);
      doc.children.push(new El("html"));
      doc.documentElement = doc.children[1];
      doc.querySelector = (sel) => (sel === "parsererror" ? error : null);
      doc.querySelectorAll = () => [];
      return doc;
    }

    root.documentElement = documentElement;
    // text/html 模式下浏览器会补出 body，feed.js 依赖 doc.body
    root.body = root.querySelector("body") ?? documentElement;
    return root;
  }
}

export function installDom() {
  globalThis.DOMParser = FakeDOMParser;
}
