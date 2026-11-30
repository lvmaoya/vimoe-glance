/**
 * 给 agent 用的待办工具。
 *
 * 四个动作合成一个工具，而不是拆成 list/add/complete/delete 四个 ——
 * 拆开的话模型要先读一遍工具表才知道有哪些能力，一个工具带 action
 * 参数只要一次调用就能表达"我知道要干什么"。
 *
 * 每个工具都必须在 output 里声明 schema + render：
 * 宿主 register() 会校验，缺了直接抛 TypeError。
 */

/**
 * 构造工具定义。
 *
 * 用普通对象而不是 defineTool()：defineTool 只是把 schemastery 规格
 * 编译成 JSON Schema，而我们要注册的工具参数很简单，
 * 手写 JSON Schema 更直接，也省掉一个从插件侧解析不到的依赖。
 */
import { isoDay, parseDay } from "./dates.js";

export function createTodoTools(store, { newId }) {
  const TODO_ITEM = {
    type: "object",
    properties: {
      id: { type: "string" },
      text: { type: "string" },
      done: { type: "boolean" },
      createdAt: { type: "number" },
    },
    required: ["id", "text", "done"],
    additionalProperties: false,
  };

  const OUTPUT = {
    schema: {
      type: "object",
      properties: {
        ok: { type: "boolean" },
        message: { type: "string" },
        todos: { type: "array", items: TODO_ITEM },
      },
      required: ["ok", "message"],
      additionalProperties: false,
    },
    /*
      render 的返回值直接成为工具结果的 content，必须是数组 ——
      宿主会调 content.some(...) 去找图片块，返回字符串就炸
      （报错是 content.some is not a function）。
    */
    render: (_args, value) => [
      {
        type: "text",
        text: Array.isArray(value.todos) && value.todos.length > 0
          ? `${value.message}\n${value.todos.map((t) => `${t.done ? "[x]" : "[ ]"} ${t.text}`).join("\n")}`
          : value.message,
      },
    ],
  };

  /** 给模型看的列表：只给必要字段，不把内部时间戳全抖出去 */
  const view = (state, filter) =>
    state.todos
      .filter((t) => (filter === "open" ? !t.done : filter === "done" ? t.done : true))
      .map((t) => ({ id: t.id, text: t.text, done: t.done, createdAt: t.createdAt ?? 0 }));

  return [
    {
      name: "glance_todo",
      description:
        "Read and change the user's glance todo list (the floating panel in the DSH window). " +
        "Actions: list (all/open/done), add (append new todos), complete (mark done), uncomplete (mark not done), " +
        "update (edit text), delete (remove), clear_done (remove every finished todo). " +
        "For add you can pass `date` to put the todo on a specific day (明天, 下周三, 2026-12-05, +3); " +
        "it defaults to today. The panel browses one day at a time, so a todo dated tomorrow " +
        "will not show in today's view — mention the date back to the user. " +
        "Use it when the user asks to note something down, asks what is on their list, or asks you to tick things off.",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["list", "add", "complete", "uncomplete", "update", "delete", "clear_done"],
            description: "What to do.",
          },
          filter: {
            type: "string",
            enum: ["all", "open", "done"],
            description: "For action=list only. Defaults to all.",
          },
          texts: {
            type: "array",
            items: { type: "string" },
            description: "For action=add: the todo texts to create. Blank entries are ignored.",
          },
          ids: {
            type: "array",
            items: { type: "string" },
            description: "Todo ids for complete / uncomplete / delete.",
          },
          date: {
            type: "string",
            description:
              "For action=add: which day the todo belongs to. Accepts 今天/明天/后天/昨天, " +
              "a weekday like 周三 or 下周一, an offset like +3 or 3天后, " +
              "or an absolute date like 2026-12-05 or 12-05. " +
              "Defaults to today. The todo shows up in that day's view and its statistics.",
          },
          id: { type: "string", description: "Todo id for action=update." },
          text: { type: "string", description: "New text for action=update." },
          match: {
            type: "string",
            description:
              "Fallback when ids are unknown: case-insensitive substring of the todo text. " +
              "Applies to complete / uncomplete / delete / update.",
          },
        },
        required: ["action"],
        additionalProperties: false,
      },
      output: OUTPUT,
      execute(args) {
        const action = args.action;
        const texts = Array.isArray(args.texts) ? args.texts : [];
        const ids = Array.isArray(args.ids) ? args.ids : args.id ? [args.id] : [];
        const match = typeof args.match === "string" ? args.match.trim().toLowerCase() : "";

        /** 用 id 或文本子串挑出要操作的目标 */
        const pick = (state) => {
          if (ids.length > 0) {
            const wanted = new Set(ids);
            return state.todos.filter((t) => wanted.has(t.id));
          }
          if (match) return state.todos.filter((t) => t.text.toLowerCase().includes(match));
          return [];
        };

        if (action === "list") {
          return store.read().then((state) => {
            const filter = args.filter ?? "all";
            const todos = view(state, filter);
            return { ok: true, message: `共 ${todos.length} 条待办（${filter}）`, todos };
          });
        }

        if (action === "add") {
          const clean = texts.map((t) => String(t ?? "").trim()).filter(Boolean);
          if (clean.length === 0) {
            return Promise.resolve({ ok: false, message: "没有可添加的内容（texts 全为空）" });
          }

          /*
            日期：默认今天。

            给了 date 但解析不出来就明确报错，不静默回落到今天 ——
            模型说"下周一"而系统悄悄建成今天，用户要到那天才发现
            任务不在，比直接失败糟糕得多。
          */
          const wanted = typeof args.date === "string" ? args.date.trim() : "";
          let createdAt = Date.now();
          let dayNote = "";
          if (wanted) {
            const parsed = parseDay(wanted);
            if (!parsed) {
              return Promise.resolve({
                ok: false,
                message: `看不懂的日期「${wanted}」。可用：今天/明天/后天/昨天，周三/下周一，+3、3天后，或 2026-12-05`,
                todos: [],
              });
            }
            // 存当天零点：界面按天分组用的是"哪一天"，不是"几点"
            createdAt = parsed.start;
            dayNote = `（${isoDay(parsed.start)}）`;
          }

          return store
            .update((state) => ({
              ...state,
              // 新的放最上面，和面板里的行为一致
              todos: [
                ...clean.map((text) => ({ id: newId(), text: text.slice(0, 500), done: false, createdAt })),
                ...state.todos,
              ],
            }))
            .then((state) => {
              /*
                明确告诉模型"这条不在今天那一页"。

                面板一次只显示一天，明天之后的任务当场看不见 ——
                不说明的话，用户会以为没建成，模型也可能回一句
                "已经加好了"就完事，双方都不知道要去翻一天。
              */
              const notToday = createdAt !== undefined && isoDay(createdAt) !== isoDay(Date.now());
              return {
                ok: true,
                message: `已添加 ${clean.length} 条待办${dayNote}${notToday ? "，不在今天这一页，需要翻到那天才看得到" : ""}`,
                todos: view(state, "all").slice(0, clean.length),
              };
            });
        }

        if (action === "clear_done") {
          return store
            .update((state) => {
              const kept = state.todos.filter((t) => !t.done);
              return kept.length === state.todos.length ? null : { ...state, todos: kept };
            })
            .then((state) => ({
              ok: true,
              message: `已清理完成项，剩 ${state.todos.length} 条`,
              todos: view(state, "all"),
            }));
        }

        // complete / uncomplete / update / delete 都要先定位目标。
        // 受影响条数在变更内部记下来 —— 事后再 pick 就找不到已被删掉的那些了。
        let affected = [];

        return store.update((state) => {
          const targets = pick(state);
          if (targets.length === 0) return null;
          // 先把原始目标留下，变更后 pick 会查不到（比如 delete）
          affected = targets;
          const targetIds = new Set(targets.map((t) => t.id));

          if (action === "delete") {
            return { ...state, todos: state.todos.filter((t) => !targetIds.has(t.id)) };
          }
          if (action === "update") {
            const text = String(args.text ?? "").trim().slice(0, 500);
            if (!text) return null;
            return {
              ...state,
              todos: state.todos.map((t) => (targetIds.has(t.id) ? { ...t, text } : t)),
            };
          }
          // complete / uncomplete
          const done = action === "complete";
          return {
            ...state,
            todos: state.todos.map((t) =>
              targetIds.has(t.id) ? { ...t, done, doneAt: done ? Date.now() : undefined } : t,
            ),
          };
        }).then((state) => {
          if (affected.length === 0) {
            return { ok: false, message: "没找到匹配的待办（可以用 action=list 先看看有哪些）" };
          }
          const verb = { complete: "完成", uncomplete: "取消完成", update: "更新", delete: "删除" }[action] ?? action;
          return { ok: true, message: `已${verb} ${affected.length} 条待办`, todos: view(state, "all") };
        });
      },
    },
  ];
}
