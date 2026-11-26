import { useEffect } from "react";
import { Select } from "./Select";
import { PREFS } from "../lib/prefs";

const SECTIONS = [
  { id: "content", label: "内容" },
  { id: "look", label: "外观" },
];

/**
 * 设置弹窗。规格全部量自 Harness 官方设置面板：
 *   面板 800×800 / 圆角 32 / 遮罩 rgba(0,0,0,.16)
 *   左栏 188 / 条目 40 高、12 圆角、14px
 *   标题栏横贯顶部，右侧 28×28 圆形关闭
 */
export function Sheet({ open, onClose, section, onSection, feed, onFeed, groups, prefs, onPref }) {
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

  const currentGroup = groups.find((g) => g.children.some((c) => c.id === feed));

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
            {section === "content" ? (
              <>
                <Row label="板块" desc="内容来源。热榜与最新来自全站，其余按节点取">
                  <Select groups={groups} value={feed} onChange={(id) => onFeed(id)} />
                </Row>
                {currentGroup && (
                  <p className="dg-hint">
                    当前在「{currentGroup.label}」，同级节点见下拉；每个节点固定 10 条（V 站 API 上限）。
                  </p>
                )}
              </>
            ) : (
              PREFS.map((pref) => (
                <Row key={pref.key} label={pref.label} desc={pref.desc}>
                  <Select
                    options={pref.options}
                    value={prefs[pref.key]}
                    onChange={(id) => onPref(pref.key, id)}
                  />
                </Row>
              ))
            )}
          </div>
        </div>
      </div>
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
