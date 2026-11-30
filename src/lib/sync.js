/**
 * 与宿主同步待办。
 *
 * 分工：
 *   · todos  → 宿主（agent 要读写同一份，所以真相必须在宿主侧）
 *   · sources / prefs / 窗口几何 → 仍留在 localStorage（只有浏览器关心）
 *
 * 宿主不可用时全部退回 localStorage —— 插件加载失败、路由没挂上、
 * 或者就是离线跑，界面都不该因此打不开。
 */

const ENDPOINT = "/dsh-glance/state";

/**
 * 拉一次全量。失败返回 null，由调用方决定怎么兜底。
 *
 * 返回 { todos, sources, activeSourceId } —— 三个字段一起给，
 * 因为 agent 可能同时改了待办和订阅源。
 */
export async function fetchTodos() {
  try {
    const response = await fetch(ENDPOINT, { headers: { accept: "application/json" } });
    if (!response.ok) return null;
    const payload = await response.json();
    if (!payload?.ok || !Array.isArray(payload.todos)) return null;
    return {
      todos: payload.todos.map(normalize),
      sources: Array.isArray(payload.sources) ? payload.sources : null,
      activeSourceId: typeof payload.activeSourceId === "string" ? payload.activeSourceId : null,
    };
  } catch {
    // 宿主没起来 / 断网 / 被拦，都不是致命错误
    return null;
  }
}

/**
 * 提交整份列表。
 *
 * 宿主那边会按 id 合并（保留 agent 刚加、前端还没看到的条目），
 * 所以这里可以放心整份发送。返回服务端合并后的列表 ——
 * 调用方应当采用它，否则界面会和宿主不一致。
 */
export async function pushTodos(todos, extra = {}) {
  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // sources 只在订阅页改动时带，避免每次勾选都重传整棵树
      // extra.removed 是这次删掉的 id —— 不传的话宿主分不清
      // "用户删了" 和 "agent 刚加"，会把删掉的条目又补回来
      body: JSON.stringify({ todos, ...extra }),
    });
    if (!response.ok) return null;
    const payload = await response.json();
    if (!payload?.ok || !Array.isArray(payload.todos)) return null;
    return {
      todos: payload.todos.map(normalize),
      sources: Array.isArray(payload.sources) ? payload.sources : null,
      activeSourceId: typeof payload.activeSourceId === "string" ? payload.activeSourceId : null,
    };
  } catch {
    return null;
  }
}

/**
 * 订阅宿主的变更推送。
 *
 * 用 EventSource（SSE）而不是 WebSocket：只有服务端→客户端一个方向，
 * 而且浏览器自带断线重连，不用自己写重试逻辑。
 *
 * 返回取消订阅的函数。连不上就静默降级 —— 界面仍有本地状态可用。
 */
export function subscribeTodos(onTodos) {
  if (typeof EventSource === "undefined") return () => {};

  let source;
  try {
    source = new EventSource("/dsh-glance/stream");
  } catch {
    return () => {};
  }

  source.onmessage = (event) => {
    try {
      const payload = JSON.parse(event.data);
      if (Array.isArray(payload?.todos)) {
        onTodos({
          todos: payload.todos.map(normalize),
          sources: Array.isArray(payload.sources) ? payload.sources : null,
          activeSourceId: typeof payload.activeSourceId === "string" ? payload.activeSourceId : null,
        });
      }
    } catch {
      /* 半条消息或坏数据，忽略即可 —— 下一条会覆盖 */
    }
  };
  // onerror 不清空数据：EventSource 会自己重连，界面保持现状

  return () => {
    try {
      source.close();
    } catch {
      /* 已经关了 */
    }
  };
}

/** 宿主回来的条目可能缺字段，统一补齐，避免统计那边踩到 undefined */
function normalize(raw) {
  const text = typeof raw?.text === "string" ? raw.text.trim().slice(0, 500) : "";
  return {
    id: typeof raw?.id === "string" && raw.id ? raw.id : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    text,
    done: raw?.done === true,
    createdAt: isTime(raw?.createdAt) ? raw.createdAt : undefined,
    doneAt: isTime(raw?.doneAt) ? raw.doneAt : undefined,
  };
}

function isTime(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value < Date.now() + 864e5;
}
