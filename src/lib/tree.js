/**
 * 订阅源的树形结构操作。
 *
 * 只有两层：一级是源或分组，二级只能是分组里的源（分组不能再嵌套）。
 * 两层是刻意的上限 —— 订阅源不需要更深，再深界面上也读不清。
 *
 * 数据形状：
 *   [{ id, title, url? , children?: [{ id, title, url }] }]
 *   有 children 的是分组，没有的是单源。
 *
 * 分组在界面上永远展开，没有折叠状态，所以 flatten 一路铺到底。
 */

/** 是不是分组 */
export function isGroup(node) {
  return Array.isArray(node?.children);
}

/** 摊平成 [{ id, depth, parentId, node }]。分组永远展开，所以一路铺到底。 */
export function flatten(nodes, depth = 0, parentId = null, out = []) {
  for (const node of nodes ?? []) {
    out.push({ id: node.id, depth, parentId, node });
    if (isGroup(node)) flatten(node.children, depth + 1, node.id, out);
  }
  return out;
}


/** 找到节点及其所在容器（父数组 + 下标）。找不到返回 null。 */
export function locate(nodes, id) {
  for (let i = 0; i < (nodes ?? []).length; i++) {
    const node = nodes[i];
    if (node.id === id) {
      return { node, list: nodes, index: i, parent: null };
    }
    if (isGroup(node)) {
      const hit = node.children.findIndex((child) => child.id === id);
      if (hit >= 0) {
        return { node: node.children[hit], list: node.children, index: hit, parent: node };
      }
    }
  }
  return null;
}


/**
 * 主窗口要显示的源：第一个叶子节点。
 *
 * 一级第一项如果是分组，就取它第一个子源 —— 这样它既可以是分组
 * （「V2EX 全部」），也可以单拎某个板块出来放在最前面。
 */
/**
 * 按 id 取一个叶子源。分组本身没有 url，传分组的 id 返回它的第一个子源 ——
 * 存选中态时如果存到分组上，界面得有东西可显示。
 */
export function firstLeafById(nodes, id) {
  if (!id) return null;
  for (const node of nodes) {
    if (node.id === id) {
      if (typeof node.url === "string") return node;
      return isGroup(node) ? firstLeaf(node.children) : null;
    }
    if (isGroup(node)) {
      const hit = firstLeafById(node.children, id);
      if (hit) return hit;
    }
  }
  return null;
}

export function firstLeaf(nodes) {
  for (const node of nodes ?? []) {
    if (isGroup(node)) {
      const child = node.children.find((c) => typeof c?.url === "string");
      if (child) return child;
      continue;
    }
    if (typeof node.url === "string") return node;
  }
  return null;
}

/** 只要叶子的 id 列表，用于「分组里还剩几个」。 */
export function leafCount(node) {
  if (!isGroup(node)) return 1;
  return node.children.filter((c) => typeof c?.url === "string").length;
}

function clone(nodes) {
  return nodes.map((n) => (isGroup(n) ? { ...n, children: clone(n.children) } : { ...n }));
}



function pruneEmpty(nodes) {
  return nodes.filter((n) => !(isGroup(n) && n.children.length === 0));
}

/**
 * 提取域名，用于"同域名的放到一起"。
 * 去掉 www. 前缀 —— www.v2ex.com 和 v2ex.com 应该算同一个站。
 */
export function hostOf(url) {
  try {
    return new URL(String(url)).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

/** 分组取第一个子源的域名，单源取自己的。 */
export function hostOfNode(node) {
  if (!isGroup(node)) return hostOf(node.url);
  for (const child of node.children) {
    const host = hostOf(child.url);
    if (host) return host;
  }
  return "";
}

/**
 * 添加一个源，自动跟同域名的归到一起。
 *
 * 三种情况：
 *   1. 已有同域名分组 —— 直接加进那个分组
 *   2. 有个同域名的一级单源 —— 两个合成一个新分组（域名当标题）
 *   3. 都没有 —— 作为一级单源追加到末尾
 *
 * 为什么只合成、不拆开：用户添加第二个同站地址时，
 * 意图几乎总是"这个站的另一个板块"，而不是"我想看两个并列的条目"。
 */
export function addSourceAuto(nodes, source, makeId) {
  const host = hostOf(source.url);
  if (!host) return [...nodes, source];

  // 1. 已有同域名分组
  const groupIndex = nodes.findIndex((n) => isGroup(n) && hostOfNode(n) === host);
  if (groupIndex >= 0) {
    return nodes.map((n, i) =>
      i === groupIndex ? { ...n, children: [...n.children, source] } : n,
    );
  }

  // 2. 同域名的一级单源 → 合成分组，原来那个排前面。
  //    分组标题沿用原来那个源的标题（通常是有意义的名字，如「V2EX」），
  //    比裸域名好看；只有原来那个标题本身就是域名时才用域名。
  const singleIndex = nodes.findIndex((n) => !isGroup(n) && hostOf(n.url) === host);
  if (singleIndex >= 0) {
    const single = nodes[singleIndex];
    const looksLikeHost = !single.title || single.title === host || single.title.includes(host);
    const group = { id: makeId(), title: looksLikeHost ? host : single.title, children: [single, source] };
    const out = [...nodes];
    out[singleIndex] = group;
    return out;
  }

  // 3. 没有同源的，追加到末尾
  return [...nodes, source];
}

/** 删掉一个源；分组因此变空就整个移除。 */
/**
 * 把导入的源并进现有列表。
 *
 * 规则：
 *   1. 按 url 去重 —— 已经在列表里的跳过，不产生重复条目。
 *   2. 导入数据里的分组保留它自己的标题和成员，不按域名重新拆。
 *      用户导进来的分组是他自己整理过的，不该被我们的自动归组规则打散。
 *   3. 同名分组直接合并进去，不新建第二个同名分组。
 *   4. 单个源走 addSourceAuto，享受"同域名自动归组"。
 *
 * 返回新数组（不修改入参）。
 */
export function mergeImported(nodes, imported, makeId) {
  const seen = new Set();
  const collect = (list) => {
    for (const node of list ?? []) {
      if (typeof node.url === "string") seen.add(node.url);
      else collect(node.children);
    }
  };
  collect(nodes);

  const out = (nodes ?? []).map((node) => ({ ...node }));
  const absorbed = (url) => {
    if (!url || seen.has(url)) return true;
    seen.add(url);
    return false;
  };

  for (const item of imported ?? []) {
    if (Array.isArray(item.children)) {
      const kids = item.children.filter((c) => c.url && !absorbed(c.url));
      if (!kids.length) continue;

      const existing = out.find((n) => isGroup(n) && n.title === item.title);
      if (existing) {
        existing.children = [
          ...existing.children,
          ...kids.map((c) => ({ id: makeId(), title: c.title || c.url, url: c.url })),
        ];
        continue;
      }
      out.push({
        id: makeId(),
        title: item.title,
        children: kids.map((c) => ({ id: makeId(), title: c.title || c.url, url: c.url })),
      });
      continue;
    }

    if (!item.url || absorbed(item.url)) continue;
    // 单源：交给自动归组，和手动添加的行为保持一致
    const source = { id: makeId(), title: item.title || item.url, url: item.url };
    const merged = addSourceAuto(out, source, makeId);
    out.length = 0;
    out.push(...merged);
  }

  return out;
}

export function removeSourceFrom(nodes, id) {
  const next = nodes
    .filter((n) => n.id !== id)
    .map((n) => (isGroup(n) ? { ...n, children: n.children.filter((c) => c.id !== id) } : n));
  return pruneEmpty(next);
}

/** 所有叶子源（不管折叠状态），用于统计。 */
export function allLeaves(nodes, out = []) {
  for (const node of nodes ?? []) {
    if (isGroup(node)) allLeaves(node.children, out);
    else if (typeof node.url === "string") out.push(node);
  }
  return out;
}
