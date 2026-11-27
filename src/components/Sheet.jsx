import { useEffect, useMemo, useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Select } from "./Select";
import { PREFS } from "../lib/prefs";
import { flatten, isGroup, moveNode, visibleIds } from "../lib/tree";

const SECTIONS = [
  { id: "sites", label: "订阅" },
  { id: "look", label: "外观" },
];

/**
 * 设置弹窗。规格全部量自 Harness 官方设置面板：
 *   面板 800×800 / 圆角 32 / 遮罩 rgba(0,0,0,.16)
 *   左栏 188 / 条目 40 高、12 圆角、14px
 *   标题栏横贯顶部，右侧 28×28 圆形关闭
 */
export function Sheet({
  open,
  onClose,
  section,
  onSection,
  prefs,
  onPref,
  sources,
  collapsed,
  onToggleGroup,
  onAddSource,
  onRemoveSource,
  onMoveSource,
  onReorderSources,
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="dg-veil" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="dg-sheet" role="dialog" aria-modal="true" aria-label="设置">
        <div className="dg-sheet-head">
          <div className="dg-sheet-title">设置</div>
          <button type="button" className="dg-sheet-close" aria-label="关闭" title="关闭" onClick={onClose}>
            <svg viewBox="0 0 14 14" aria-hidden="true">
              <path d="M1.6 0.4 7 5.8 12.4 0.4 13.6 1.6 8.2 7l5.4 5.4-1.2 1.2L7 8.2 1.6 13.6 0.4 12.4 5.8 7 0.4 1.6z" />
            </svg>
          </button>
        </div>

        <div className="dg-sheet-body">
          <nav className="dg-side">
            {SECTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="dg-side-item"
                data-on={section === item.id ? "1" : "0"}
                onClick={() => onSection(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="dg-pane">
            {section === "sites" ? (
              <SourceManager
                sources={sources}
                collapsed={collapsed}
                onToggleGroup={onToggleGroup}
                onAdd={onAddSource}
                onRemove={onRemoveSource}
                onMove={onMoveSource}
                onReorder={onReorderSources}
              />
            ) : (
              PREFS.map((pref) => (
                <Row key={pref.key} label={pref.label} desc={pref.desc}>
                  <Select options={pref.options} value={prefs[pref.key]} onChange={(id) => onPref(pref.key, id)} />
                </Row>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 订阅源管理：两级结构 + 拖拽排序。
 *
 * 拖拽不引入树形库 —— 数据摊平成 id 数组交给 dnd-kit（它只认平铺列表），
 * 拖完用 tree.moveNode 还原成树。这样复用了待办列表那一整套机制，
 * 包括键盘拖拽（KeyboardSensor）。
 *
 * 折叠的分组不接受拖入：子项不可见时目标位置是模糊的，
 * 与其猜用户想放哪儿，不如要求先展开。
 */
function SourceManager({
  sources,
  collapsed,
  onToggleGroup,
  onAdd,
  onRemove,
  onMove,
  onReorder,
}) {
  const [draft, setDraft] = useState("");

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // 折叠集合用 Set 判断更快；同时给 flatten 用
  const folded = useMemo(() => new Set(collapsed ?? []), [collapsed]);
  const rows = useMemo(() => flatten(sources, folded), [sources, folded]);
  const ids = useMemo(() => rows.map((r) => r.id), [rows]);

  // 第一个叶子就是小窗里显示的那个
  const firstId = useMemo(() => {
    const leaf = rows.find((r) => typeof r.node.url === "string");
    return leaf?.id ?? null;
  }, [rows]);

  return (
    <div className="dg-manage">
      <div className="dg-manage-head">
        <div className="dg-set-title">订阅源</div>
        <div className="dg-set-desc">小窗显示第一个源，拖动可调整顺序或移进分组</div>
      </div>

      <form
        className="dg-manage-add"
        onSubmit={(event) => {
          event.preventDefault();
          const value = draft.trim();
          if (!value) return;
          onAdd(value);
          setDraft("");
        }}
      >
        <input
          className="dg-manage-input"
          value={draft}
          placeholder="粘贴 RSS 地址，回车添加"
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="dg-manage-btn">
          添加
        </button>
      </form>

      {rows.length === 0 ? (
        <ul className="dg-manage-list">
          <li className="dg-empty">还没有订阅源</li>
        </ul>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={({ active, over }) => {
            if (!over || active.id === over.id) return;
            const dragging = rows.find((r) => r.id === active.id);
            const target = rows.find((r) => r.id === over.id);
            if (!dragging || !target) return;

            // 分组不能拖进分组；分组也不能拖到折叠组里（看不见）
            if (isGroup(dragging.node) && target.parentId) return;
            if (target.parentId && folded.has(target.parentId) && dragging.parentId !== target.parentId) {
              return;
            }

            const next = moveNode(sources, String(active.id), String(over.id));
            if (next !== sources) onReorder(next);
          }}
        >
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            <ul className="dg-manage-list">
              {rows.map((row) => (
                <SourceRow
                  key={row.id}
                  row={row}
                  current={row.id === firstId}
                  folded={folded.has(row.id)}
                  canUp={rows.indexOf(row) > 0}
                  canDown={rows.indexOf(row) < rows.length - 1}
                  onToggleGroup={() => onToggleGroup(row.id)}
                  onRemove={() => onRemove(row.id)}
                  onMove={(delta) => onMove(row.id, delta)}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}

/** 一行：可能是分组标题，也可能是单个源。 */
function SourceRow({ row, current, folded, canUp, canDown, onToggleGroup, onRemove, onMove }) {
  const group = isGroup(row.node);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
  });

  return (
    <li
      ref={setNodeRef}
      className="dg-manage-item"
      data-group={group ? "1" : "0"}
      data-depth={row.depth}
      data-dragging={isDragging ? "1" : "0"}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button
        type="button"
        className="dg-manage-grip"
        aria-label="拖动排序"
        title="拖动排序"
        {...attributes}
        {...listeners}
      >
        <svg viewBox="0 0 8 14" aria-hidden="true">
          <circle cx="2" cy="3" r="1.1" />
          <circle cx="6" cy="3" r="1.1" />
          <circle cx="2" cy="7" r="1.1" />
          <circle cx="6" cy="7" r="1.1" />
          <circle cx="2" cy="11" r="1.1" />
          <circle cx="6" cy="11" r="1.1" />
        </svg>
      </button>

      {group ? (
        <button
          type="button"
          className="dg-manage-fold"
          aria-expanded={folded ? "false" : "true"}
          aria-label={folded ? `展开 ${row.node.title}` : `收起 ${row.node.title}`}
          title={folded ? "展开" : "收起"}
          onClick={onToggleGroup}
        >
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M4.2 2.4 8 6l-3.8 3.6" />
          </svg>
        </button>
      ) : (
        <span className="dg-manage-spacer" aria-hidden="true" />
      )}

      <div className="dg-manage-text">
        <div className="dg-manage-title dg-truncate">
          {row.node.title}
          {group && <span className="dg-manage-count">{row.node.children.length}</span>}
          {current && <span className="dg-manage-badge">当前</span>}
        </div>
        <div className="dg-manage-url dg-truncate">
          {group ? "分组" : row.node.url}
        </div>
      </div>

      <div className="dg-manage-ops">
        <button
          type="button"
          className="dg-manage-move"
          aria-label="上移"
          title="上移"
          disabled={!canUp}
          onClick={() => onMove(-1)}
        >
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M6 9.5V2.8M2.8 6 6 2.8 9.2 6" />
          </svg>
        </button>
        <button
          type="button"
          className="dg-manage-move"
          aria-label="下移"
          title="下移"
          disabled={!canDown}
          onClick={() => onMove(1)}
        >
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M6 2.5v6.7M2.8 6 6 9.2 9.2 6" />
          </svg>
        </button>
        <button type="button" className="dg-manage-del" aria-label="删除" onClick={onRemove}>
          删除
        </button>
      </div>
    </li>
  );
}

function Row({ label, desc, children }) {
  return (
    <div className="dg-set-row">
      <div className="dg-set-text">
        <div className="dg-set-title">{label}</div>
        {desc && <div className="dg-set-desc">{desc}</div>}
      </div>
      {children}
    </div>
  );
}
