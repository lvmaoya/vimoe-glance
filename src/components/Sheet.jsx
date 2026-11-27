import { useEffect, useMemo, useRef, useState } from "react";
import { Select } from "./Select";
import { PREFS } from "../lib/prefs";
import { flatten, isGroup } from "../lib/tree";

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
  current,
  onAddSource,
  onSelectSource,
  onImportSources,
  onExportSources,
  onRemoveSource,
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

          {/* 订阅页内部自己有滚动区，外层别再滚一层 */}
          <div className="dg-pane" data-scroll={section === "sites" ? "inner" : "outer"}>
            {section === "sites" ? (
              <SourceManager
                sources={sources}
                current={current}
                onSelect={onSelectSource}
                onImport={onImportSources}
                onExport={onExportSources}
                onAdd={onAddSource}
                onRemove={onRemoveSource}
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
 * 订阅源管理：两级结构 + 点击选择。
 *
 * 原先这里是拖拽排序（dnd-kit 摊平成 id 数组再还原成树）。
 * 去掉了，改成点击哪个源就显示哪个 —— 拖拽需要精确的落点判断，
 * 而"我想看这个"用点击表达更直接，也没有拖歪的风险。
 *
 * 去掉拖拽的另一个好处：整行不再是 role="button"。
 * dnd-kit 会给行挂 role/tabindex/aria-roledescription，
 * 行变成可聚焦的按钮，行内文字没法用鼠标选中。
 */
function SourceManager({ sources, onAdd, onRemove, current, onSelect, onImport, onExport }) {
  const [draft, setDraft] = useState("");
  const fileRef = useRef(null);

  const rows = useMemo(() => flatten(sources), [sources]);

  return (
    <div className="dg-manage">
      {/*
        标题行：左边是标题，右边是导入/导出。
        用图标而不是文字按钮 —— 这两个动作低频，文字会抢走列表的注意力。
      */}
      <div className="dg-manage-head">
        <div className="dg-set-title">订阅源</div>
        <div className="dg-manage-tools">
          <button
            type="button"
            className="dg-icon-btn"
            title="导入 OPML"
            aria-label="导入订阅源"
            onClick={() => fileRef.current?.click()}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 2v8m0 0 3-3m-3 3L5 7" />
              <path d="M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2" />
            </svg>
          </button>
          <button
            type="button"
            className="dg-icon-btn"
            title="导出 OPML"
            aria-label="导出订阅源"
            onClick={onExport}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 10V2m0 0 3 3M8 2 5 5" />
              <path d="M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2" />
            </svg>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".opml,.xml,text/xml,application/xml"
            className="dg-hidden-file"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              // 清空 value，这样连续选同一个文件也能再次触发
              event.target.value = "";
              if (!file) return;
              const xml = await file.text();
              onImport(xml);
            }}
          />
        </div>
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
        <ul className="dg-manage-list">
          {rows.map((row) => (
            <SourceRow
              key={row.id}
              row={row}
              current={row.id === current}
              onSelect={() => onSelect(row.id)}
              onRemove={() => onRemove(row.id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * 一行：可能是分组标题，也可能是单个源。
 *
 * 点击选中 —— 选中的那个源就是小窗里显示的内容。
 * 分组本身没有 url，点它只是选中组内第一个源（等价于点它的第一个子项）。
 *
 * 之前整行用 dnd-kit 做拖拽，代价是行被挂上 role="button" 和 tabindex，
 * 变成可聚焦按钮，行内文字选不中，而且拖动和 hover 反馈容易互相干扰。
 * 改成点击后这些副作用都没了。
 */
function SourceRow({ row, current, onSelect, onRemove }) {
  const group = isGroup(row.node);
  // 分组点自己等于点它的第一个子源，所以分组没有"选中"态
  const selectable = !group;
  const Tag = selectable ? "button" : "div";

  return (
    <li
      className="dg-manage-item"
      data-group={group ? "1" : "0"}
      data-depth={row.depth}
      data-current={current ? "1" : "0"}
      data-selectable={selectable ? "1" : "0"}
    >
      <Tag
        type={selectable ? "button" : undefined}
        className="dg-manage-hit"
        onClick={selectable ? onSelect : undefined}
        aria-current={current ? "true" : undefined}
      >
        <div className="dg-manage-text">
          <div className="dg-manage-title">
            <span className="dg-truncate">{row.node.title}</span>
            {group && <span className="dg-manage-count">{row.node.children.length}</span>}
            {current && <span className="dg-manage-badge">当前</span>}
          </div>
          <div className="dg-manage-url dg-truncate">{group ? "分组" : row.node.url}</div>
        </div>
      </Tag>

      <div className="dg-manage-ops">
        <button
          type="button"
          className="dg-manage-del"
          aria-label={`删除 ${row.node.title}`}
          title="删除"
          onClick={onRemove}
        >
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
