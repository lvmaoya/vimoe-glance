/**
 * 订阅源的树形结构操作。
 *
 * 只有两层：一级是源或分组，二级只能是分组里的源（分组不能再嵌套）。
 * 两层是刻意的上限 —— 订阅源不需要更深，而每多一层，
 * 拖拽的边界情况就翻一倍。
 *
 * 数据形状：
 *   [{ id, title, url? , children?: [{ id, title, url }] }]
 *   有 children 的是分组，没有的是单源。
 *
 * 拖拽时先摊平成 id 数组交给 dnd-kit（它只认平铺列表），
 * 拖完再按扁平顺序还原成树。这样完全复用现有待办列表那套机制，
 * 不需要引入任何树形拖拽库。
 */

/** 是不是分组 */
export function isGroup(node) {
  return Array.isArray(node?.children);
}

/** 摊平成 [{ id, depth, parentId }]，折叠的子树不含在内。 */
export function flatten(nodes, collapsed, depth = 0, parentId = null, out = []) {
  for (const node of nodes ?? []) {
    out.push({ id: node.id, depth, parentId, node });
    if (isGroup(node) && !collapsed.has(node.id)) {
      flatten(node.children, collapsed, depth + 1, node.id, out);
    }
  }
  return out;
}

/** 所有可见节点的 id，顺序与 flatten 一致 —— 给 SortableContext 用。 */
export function visibleIds(nodes, collapsed) {
  return flatten(nodes, collapsed).map((row) => row.id);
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

export function findNode(nodes, id) {
  return locate(nodes, id)?.node ?? null;
}

/**
 * 主窗口要显示的源：第一个叶子节点。
 *
 * 一级第一项如果是分组，就取它第一个子源 —— 这样它既可以是分组
 * （「V2EX 全部」），也可以单拎某个板块出来放在最前面。
 */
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

/**
 * 把 fromId 移到 toId 的位置。
 *
 * 规则：
 *   - 落在哪个叶子旁边，就继承那个叶子的归属（组内 / 组外）
 *   - 分组不能被拖进分组（两层上限）
 *   - 空分组顺手清掉
 *
 * 实现上不做"原地摘除再插入" —— 那套要维护两棵树的下标，
 * 摘除后另一处的位置就失效了，很容易错位。
 * 改成：先把整棵树摊成扁平序列（带归属），在扁平序列上移动，
 * 再一次性地按顺序重建树。位置只在一处计算，不会有 stale index。
 */
export function moveNode(nodes, fromId, toId) {
  if (fromId === toId) return nodes;

  const from = locate(nodes, fromId);
  if (!from) return nodes;

  // 分组不能拖进分组
  const into = locate(nodes, toId);
  if (!into) return nodes;
  if (isGroup(from.node) && into.parent) return nodes;

  // 摊平：每个节点记住它属于哪个组（null 表示一级）
  const order = [];
  const owner = new Map();
  const pushAll = (list, parentId) => {
    for (const node of list) {
      order.push(node);
      owner.set(node.id, parentId);
      if (isGroup(node)) pushAll(node.children, node.id);
    }
  };
  pushAll(nodes, null);

  const fromIndex = order.findIndex((n) => n.id === fromId);
  const toIndex = order.findIndex((n) => n.id === toId);
  if (fromIndex < 0 || toIndex < 0) return nodes;

  // 目标位置决定归属：落在组内节点旁边的，就进那个组
  const targetOwner = owner.get(toId);

  // 在扁平序列里移动。
  // 插入位置直接用原始 toIndex：
  //   下移时（from < to）摘掉自己会让目标前移一位，插到 toIndex 正好落在目标之后；
  //   上移时（from > to）目标位置不变，插到 toIndex 就落在目标之前。
  // 这与 arrayMove 的语义一致。
  const [moving] = order.splice(fromIndex, 1);
  order.splice(Math.min(toIndex, order.length), 0, moving);
  owner.set(fromId, targetOwner);

  // 重建：一级节点按扁平顺序挂回，组内节点归到各自的组
  const top = [];
  const buckets = new Map(); // groupId -> children
  for (const node of order) {
    const parent = owner.get(node.id);
    if (parent == null) {
      top.push(node);
      if (isGroup(node)) buckets.set(node.id, []);
      continue;
    }
    const bucket = buckets.get(parent);
    if (bucket) bucket.push(node);
    else {
      // 父节点还没出现（不该发生），保守起见放回一级
      top.push(node);
    }
  }

  // 组装，空分组清掉
  const next = [];
  for (const node of top) {
    if (isGroup(node)) {
      const children = buckets.get(node.id) ?? [];
      if (children.length === 0) continue;
      next.push({ ...node, children });
    } else {
      next.push(node);
    }
  }

  return next;
}

/** 拖到节点上方/下方：dnd-kit 给的是「移到某个节点的位置」，语义上等价。 */
export function dropBefore(nodes, fromId, toId) {
  return moveNode(nodes, fromId, toId);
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
