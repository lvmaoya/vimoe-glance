import { useCallback, useEffect, useRef, useState } from "react";
import { addTodo, removeTodo, toggleTodo, updateTodo } from "../lib/todos";

/**
 * 单列表 Todo。
 *
 * 只有四件事：勾选、编辑（双击）、删除、拖动排序。
 * 筛选/分类/日期都去掉了 —— 需要的话进设置。
 *
 * 拖动用 pointer 事件自己算，不用 HTML5 drag：drag 在浮层里经常拖不动
 * （被父层的 pointerdown 抢走），也没法做实时让位提示。
 */
export function Todos({ data, onChange }) {
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [editingText, setEditingText] = useState("");
  const [dragId, setDragId] = useState(null);
  const [overIndex, setOverIndex] = useState(null);
  const [cursor, setCursor] = useState(0);

  const listRef = useRef(null);
  const inputRef = useRef(null);

  const submit = useCallback(() => {
    const next = addTodo(data, draft);
    if (next !== data) {
      onChange(next);
      setDraft("");
    }
  }, [data, draft, onChange]);

  const startEdit = useCallback((todo) => {
    setEditingId(todo.id);
    setEditingText(todo.text);
  }, []);

  const commitEdit = useCallback(() => {
    if (editingId) {
      const text = editingText.trim();
      onChange(text ? updateTodo(data, editingId, { text }) : removeTodo(data, editingId));
    }
    setEditingId(null);
    setEditingText("");
  }, [data, editingId, editingText, onChange]);

  /**
   * 按住一行开始拖。移动超过 4px 才真正进入拖动态 ——
   * 否则普通点击会被当成拖动。
   */
  const onRowPointerDown = useCallback(
    (event, todo, index) => {
      if (event.button !== 0) return;
      if (event.target.closest("button.dg-tick,input,button.dg-row-x")) return;

      const startY = event.clientY;
      let started = false;
      let target = index;

      const move = (moveEvent) => {
        if (!started) {
          if (Math.abs(moveEvent.clientY - startY) < 4) return;
          started = true;
          setDragId(todo.id);
        }
        const list = listRef.current;
        if (!list) return;
        const rows = [...list.querySelectorAll(".dg-row")];
        const y = moveEvent.clientY;
        target = rows.length - 1;
        for (let i = 0; i < rows.length; i += 1) {
          const r = rows[i].getBoundingClientRect();
          if (y < r.top + r.height / 2) {
            target = i;
            break;
          }
        }
        setOverIndex(target);
      };

      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        if (started && target !== index) onChange(moveTodoTo(data, todo.id, target));
        setDragId(null);
        setOverIndex(null);
      };

      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    },
    [data, onChange],
  );

  // 光标不能越界
  useEffect(() => {
    setCursor((c) => Math.min(c, Math.max(0, data.todos.length - 1)));
  }, [data.todos.length]);

  // —— 键盘：↑↓ 选择、Space 完成、Del 删除、E 编辑 ——
  const onKeyDown = useCallback(
    (event) => {
      const tag = event.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || editingId) return;

      const current = data.todos[cursor];

      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setCursor((c) => Math.max(0, Math.min(data.todos.length - 1, event.key === "ArrowDown" ? c + 1 : c - 1)));
        return;
      }
      if (event.key === " " && current) {
        event.preventDefault();
        onChange(toggleTodo(data, current.id));
        return;
      }
      if ((event.key === "Delete" || event.key === "Backspace") && current) {
        event.preventDefault();
        onChange(removeTodo(data, current.id));
        return;
      }
      if ((event.key === "e" || event.key === "E") && current) {
        event.preventDefault();
        startEdit(current);
        return;
      }
      if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
        inputRef.current?.focus();
      }
    },
    [cursor, data, editingId, onChange, startEdit],
  );

  return (
    <div className="dg-todo" onKeyDown={onKeyDown}>
      <div className="dg-todo-list" ref={listRef}>
        {data.todos.length === 0 && <div className="dg-empty">还没有任务，下面输入框里写一条</div>}
        {data.todos.map((todo, index) => (
          <div
            key={todo.id}
            className="dg-row"
            data-on={cursor === index ? "1" : "0"}
            data-done={todo.done ? "1" : "0"}
            data-dragging={dragId === todo.id ? "1" : "0"}
            data-over={overIndex === index && dragId && dragId !== todo.id ? "1" : "0"}
            onPointerDown={(event) => onRowPointerDown(event, todo, index)}
            onMouseEnter={() => setCursor(index)}
          >
            <span className="dg-grip-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>

            <button
              type="button"
              className="dg-tick"
              role="checkbox"
              aria-checked={todo.done}
              aria-label="切换完成"
              onClick={() => onChange(toggleTodo(data, todo.id))}
            >
              {todo.done && (
                <svg viewBox="0 0 12 12" aria-hidden="true">
                  <path d="M1.8 6.2 4.4 8.8 10.2 3" />
                </svg>
              )}
            </button>

            {editingId === todo.id ? (
              <input
                className="dg-row-edit"
                autoFocus
                value={editingText}
                onChange={(e) => setEditingText(e.target.value)}
                onBlur={commitEdit}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitEdit();
                  else if (e.key === "Escape") {
                    setEditingId(null);
                    setEditingText("");
                  }
                }}
              />
            ) : (
              <button type="button" className="dg-row-text" onDoubleClick={() => startEdit(todo)}>
                {todo.text}
              </button>
            )}

            <button
              type="button"
              className="dg-row-x"
              aria-label="删除"
              title="删除"
              onClick={() => onChange(removeTodo(data, todo.id))}
            >
              ×
            </button>
          </div>
        ))}
      </div>

      <form
        className="dg-add"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <input
          ref={inputRef}
          className="dg-add-input"
          value={draft}
          placeholder="添加任务，回车确认"
          onChange={(e) => setDraft(e.target.value)}
        />
        <span className="dg-add-hint">{data.todos.length}</span>
      </form>
    </div>
  );
}

/** 把 id 拖到 toIndex；移除后目标下标要相应左移。 */
function moveTodoTo(data, id, toIndex) {
  const from = data.todos.findIndex((t) => t.id === id);
  if (from < 0) return data;
  const todos = [...data.todos];
  const [moving] = todos.splice(from, 1);
  const to = Math.max(0, Math.min(toIndex > from ? toIndex - 1 : toIndex, todos.length));
  todos.splice(to, 0, moving);
  return { ...data, todos };
}
