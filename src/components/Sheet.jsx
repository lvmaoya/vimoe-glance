import { useEffect, useState } from "react";
import { Select } from "./Select";
import { PREFS } from "../lib/prefs";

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
  onAddSource,
  onRemoveSource,
  onMoveSource,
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
                onAdd={onAddSource}
                onRemove={onRemoveSource}
                onMove={onMoveSource}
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
 * 订阅源管理。小窗里只负责读，增删都在这里。
 */
function SourceManager({ sources, onAdd, onRemove, onMove }) {
  const [draft, setDraft] = useState("");

  return (
    <div className="dg-manage">
      <div className="dg-manage-head">
        <div className="dg-set-title">订阅源</div>
        <div className="dg-set-desc">小窗只显示第一个源，用上下箭头调整</div>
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

      <ul className="dg-manage-list">
        {sources.length === 0 && <li className="dg-empty">还没有订阅源</li>}
        {sources.map((source, index) => (
          <li key={source.id} className="dg-manage-item">
            <div className="dg-manage-text">
              <div className="dg-manage-title dg-truncate">
                {source.title}
                {index === 0 && <span className="dg-manage-badge">当前</span>}
              </div>
              <div className="dg-manage-url dg-truncate">{source.url}</div>
            </div>
            <div className="dg-manage-ops">
              <button
                type="button"
                className="dg-manage-move"
                aria-label={`上移 ${source.title}`}
                title="上移"
                disabled={index === 0}
                onClick={() => onMove(index, index - 1)}
              >
                <svg viewBox="0 0 12 12" aria-hidden="true">
                  <path d="M6 9.5V2.8M2.8 6 6 2.8 9.2 6" />
                </svg>
              </button>
              <button
                type="button"
                className="dg-manage-move"
                aria-label={`下移 ${source.title}`}
                title="下移"
                disabled={index === sources.length - 1}
                onClick={() => onMove(index, index + 1)}
              >
                <svg viewBox="0 0 12 12" aria-hidden="true">
                  <path d="M6 2.5v6.7M2.8 6 6 9.2 9.2 6" />
                </svg>
              </button>
              <button
                type="button"
                className="dg-manage-del"
                aria-label={`删除 ${source.title}`}
                onClick={() => onRemove(source.id)}
              >
                删除
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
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
