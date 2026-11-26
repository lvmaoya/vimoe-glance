import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { addTodo, removeTodo, toggleTodo, updateTodo } from "../lib/todos";

/**
 * 单列表 Todo。
 *
 * 只有四件事：勾选、编辑（双击）、删除、拖动排序。
 * 筛选/分类/日期都去掉了 —— 需要的话进设置。
 *
 * 拖动交给 @dnd-kit/sortable：
 *   - 整行都是拖动区（不只是左边的点），符合「拖 item」的直觉
 *   - 其他行会实时让位，拖的时候能看到落点
 *   - 有 FLIP 位移动画，不会像手写版那样跳
 * 手写版的问题是只能事后按坐标猜下标，中间没有任何反馈。
 */
export function Todos({ data, onChange }) {
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [editingText, setEditingText] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef(null);

  const ids = useMemo(() => data.todos.map((t) => t.id), [data.todos]);

  // 指针要移动 4px 才算拖动，否则点一下就被当成拖了
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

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

  const onDragEnd = useCallback(
    (event) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      const from = data.todos.findIndex((t) => t.id === active.id);
      const to = data.todos.findIndex((t) => t.id === over.id);
      if (from < 0 || to < 0) return;
      onChange({ ...data, todos: arrayMove(data.todos, from, to) });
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
      <div className="dg-todo-list">
        {data.todos.length === 0 && <div className="dg-empty">还没有任务，下面输入框里写一条</div>}

        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            {data.todos.map((todo, index) => (
              <Row
                key={todo.id}
                todo={todo}
                index={index}
                selected={cursor === index}
                editing={editingId === todo.id}
                editingText={editingText}
                onEditingText={setEditingText}
                onCommitEdit={commitEdit}
                onCancelEdit={() => {
                  setEditingId(null);
                  setEditingText("");
                }}
                onStartEdit={startEdit}
                onToggle={() => onChange(toggleTodo(data, todo.id))}
                onRemove={() => onChange(removeTodo(data, todo.id))}
                onHover={() => setCursor(index)}
              />
            ))}
          </SortableContext>
        </DndContext>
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

/** 单行。整行可拖，所以把 listeners 铺在最外层。 */
function Row({
  todo,
  index,
  selected,
  editing,
  editingText,
  onEditingText,
  onCommitEdit,
  onCancelEdit,
  onStartEdit,
  onToggle,
  onRemove,
  onHover,
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: todo.id,
    // 编辑时不能拖，否则选文字会变成拖行
    disabled: editing,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="dg-row"
      data-on={selected ? "1" : "0"}
      data-done={todo.done ? "1" : "0"}
      data-dragging={isDragging ? "1" : "0"}
      onMouseEnter={onHover}
      {...attributes}
      {...listeners}
    >
      <span className="dg-grip-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>

      {/*
        勾选框和删除按钮在拖动区里面：按下它们时要拦住冒泡，
        否则拖拽监听会把点击当成拖动起点。
      */}
      <button
        type="button"
        className="dg-tick"
        role="checkbox"
        aria-checked={todo.done}
        aria-label="切换完成"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onToggle}
      >
        {todo.done && (
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M1.8 6.2 4.4 8.8 10.2 3" />
          </svg>
        )}
      </button>

      {editing ? (
        <input
          className="dg-row-edit"
          autoFocus
          value={editingText}
          onChange={(e) => onEditingText(e.target.value)}
          onBlur={onCommitEdit}
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Enter") onCommitEdit();
            else if (e.key === "Escape") onCancelEdit();
          }}
        />
      ) : (
        <button
          type="button"
          className="dg-row-text"
          onDoubleClick={() => onStartEdit(todo)}
        >
          {todo.text}
        </button>
      )}

      <button
        type="button"
        className="dg-row-x"
        aria-label="删除"
        title="删除"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onRemove}
      >
        ×
      </button>
    </div>
  );
}
