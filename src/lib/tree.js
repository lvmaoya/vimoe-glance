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
 * 加到分组末尾；没有分组就新建一个。
 * 用户在设置里手动添加源时用。
 */
export function addSourceTo(nodes, source, groupId = null) {
  if (!groupId) return [...nodes, source];
  return nodes.map((n) =>
    n.id === groupId && isGroup(n) ? { ...n, children: [...n.children, source] } : n,
  );
}

/** 删掉一个源；分组因此变空就整个移除。 */
export function removeSourceFrom(nodes, id) {
  const next = nodes
    .filter((n) => n.id !== id)
    .map((n) => (isGroup(n) ? { ...n, children: n.children.filter((c) => c.id !== id) } : n));
  return pruneEmpty(next);
}

/**
 * 上下箭头用：在同层里上移/下移一位。
 *
 * 刻意**不跨层级** —— 箭头只是微调顺序。如果上移一位就掉进分组里，
 * 或者从分组里蹦出来，那个操作就不可预测了。
 * 跨层级靠拖拽，那是明确动作。
 */
export function moveBy(nodes, id, delta) {
  // 找到它所在的那一层
  const siblings = (() => {
    if (nodes.some((n) => n.id === id)) return nodes;
    for (const node of nodes) {
      if (isGroup(node) && node.children.some((c) => c.id === id)) return node.children;
    }
    return null;
  })();
  if (!siblings) return nodes;

  const index = siblings.findIndex((n) => n.id === id);
  const to = index + delta;
  if (to < 0 || to >= siblings.length) return nodes;

  const next = [...siblings];
  const [moving] = next.splice(index, 1);
  next.splice(to, 0, moving);

  // 同层重排，直接换掉那一层即可
  if (nodes.some((n) => n.id === id)) return next;
  return nodes.map((n) =>
    isGroup(n) && n.children.some((c) => c.id === id) ? { ...n, children: next } : n,
  );
}

/** 所有叶子源（不管折叠状态），用于统计。 */
export function allLeaves(nodes, out = []) {
  for (const node of nodes ?? []) {
    if (isGroup(node)) allLeaves(node.children, out);
    else if (typeof node.url === "string") out.push(node);
  }
  return out;
}
