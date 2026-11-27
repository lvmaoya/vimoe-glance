/**
 * OPML 导入导出。
 *
 * OPML 是 RSS 阅读器之间交换订阅列表的通用格式，几乎所有阅读器都认。
 * 用它而不是自定义 JSON，好处是用户能从别处搬进来、也能搬出去。
 *
 * 这里不用 DOMParser：
 *   1. 主线程解析大文件会卡，而我们的列表是世界级的短；
 *   2. 手写扫描器在 node 里能直接测，不用给测试塞一个 DOM 桩。
 *
 * OPML 的结构本身就极简单（body 里一堆 outline，靠嵌套表达分组），
 * 机械生成的标签扫描器足够可靠。
 */

/** 把 &amp; 留到最后再换 —— 否则 "&amp;lt;" 会被还原两次 */
function unescapeOnce(text) {
  return String(text ?? "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");
}

function escapeXml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 从标签文本里取属性表。属性值可能用单引号或双引号。 */
function readAttrs(tag) {
  const out = {};
  const re = /([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(tag))) {
    out[m[1].toLowerCase()] = unescapeOnce(m[3] ?? m[4] ?? "");
  }
  return out;
}

/**
 * 解析 OPML 成我们的两层结构。
 *
 *   [{ id?, title, url? , children?: [...] }]
 *
 * 判定规则：有 xmlUrl 的是源，没有 xmlUrl 但有子节点的是分组。
 * 只支持两层 —— 更深的嵌套会被压平到第二层，因为界面本来就只有两层。
 */
export function parseOpml(xml) {
  const text = String(xml ?? "");
  const bodyStart = text.search(/<body\b/i);
  // 没有 body 就整篇扫 —— 有些导出工具省略 body
  const scope = bodyStart >= 0 ? text.slice(bodyStart) : text;

  const root = [];
  // 栈：每层是 { children } 容器
  const stack = [{ children: root }];
  const top = () => stack[stack.length - 1];

  const re = /<outline\b([^>]*?)(\/?)>|<\/outline\s*>/gi;
  let m;

  while ((m = re.exec(scope))) {
    const whole = m[0];

    if (/^<\/outline/i.test(whole)) {
      if (stack.length > 1) stack.pop();
      continue;
    }

    const attrs = readAttrs(m[1] ?? "");
    const url = (attrs.xmlurl || attrs.url || "").trim();
    const title = (attrs.title || attrs.text || "").trim();

    if (url) {
      // 叶子源。即使被包在多层里，也只挂到最外层分组下（两层上限）
      const node = { title: title || url, url };
      top().children.push(node);
      if (!m[2] && !/\/>$/.test(whole)) {
        // 带 xmlUrl 又没自闭合：极少数工具会这么写，直接当空组处理
        stack.push({ children: [] });
      }
      continue;
    }

    // 分组（或空 outline）
    const group = { title: title || "分组", children: [] };
    top().children.push(group);
    if (!m[2] && !/\/>$/.test(whole)) stack.push({ children: group.children });
  }

  // 收尾：去掉空分组、压平嵌套、去掉没有 url 的残渣
  return normalize(root);
}

/**
 * 递归整理：空分组丢掉；分组里套分组时把孙节点提到当前层。
 * 顺手把没有 url 的叶子丢掉。
 */
function normalize(nodes, depth = 0) {
  const out = [];
  for (const node of nodes) {
    if (Array.isArray(node.children)) {
      const kids = normalize(node.children, depth + 1);
      if (kids.length) out.push({ title: node.title, children: kids });
      continue;
    }
    if (typeof node.url === "string" && node.url) {
      out.push({ title: node.title, url: node.url });
    }
  }
  return out;
}

/** 摊平出所有源，用来去重或统计。 */
export function opmlLeaves(nodes, out = []) {
  for (const node of nodes ?? []) {
    if (Array.isArray(node.children)) opmlLeaves(node.children, out);
    else if (node.url) out.push({ title: node.title, url: node.url });
  }
  return out;
}

/**
 * 生成 OPML。
 * 分组写成带子节点的 outline，单源写成自闭合 outline。
 */
export function buildOpml(sources, title = "速记订阅源") {
  const rows = [];
  for (const node of sources ?? []) {
    if (Array.isArray(node.children)) {
      const kids = node.children
        .filter((c) => typeof c.url === "string" && c.url)
        .map((c) => `      ${leaf(c)}`)
        .join("\n");
      if (!kids) continue;
      rows.push(
        `    <outline text="${escapeXml(node.title)}" title="${escapeXml(node.title)}">\n${kids}\n    </outline>`,
      );
      continue;
    }
    if (typeof node.url === "string" && node.url) rows.push(`    ${leaf(node)}`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>${escapeXml(title)}</title>
  </head>
  <body>
${rows.join("\n")}
  </body>
</opml>
`;
}

function leaf(node) {
  const name = escapeXml(node.title || node.url);
  return `<outline text="${name}" title="${name}" type="rss" xmlUrl="${escapeXml(node.url)}"/>`;
}
