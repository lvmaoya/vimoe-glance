import { useEffect, useRef, useState } from "react";

/**
 * 下拉选择器，规格对齐 Harness 设置面板：
 *   胶囊高 36 / 圆角 18 / 底 #f5f6f7 / 14px / 右侧 chevron
 *   下拉圆角 20 / 内边距 4 / 选项 40 高、10 圆角、14px
 *
 * 自己实现而不用 Radix：只为一个下拉引入整套依赖不划算，
 * 交互（点外部关闭、Esc 关闭、同时只开一个）在这里手写。
 */
export function Select({ value, options, onChange }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const current = options.find((item) => item.id === value);

  return (
    <div className="dg-rel dg-shrink0" ref={wrapRef}>
      <button
        type="button"
        className="dg-select"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="dg-truncate">{current?.label ?? ""}</span>
        <svg viewBox="0 0 14 14" className="dg-chevron" aria-hidden="true">
          <path d="M3.4 5.4 7 9 10.6 5.4" />
        </svg>
      </button>

      {open && (
        <div className="dg-pop" role="menu">
          {options.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className="dg-option"
              data-on={item.id === value ? "1" : "0"}
              onClick={() => {
                setOpen(false);
                onChange(item.id);
              }}
            >
              <span className="dg-truncate">{item.label}</span>
              {item.id === value && (
                <svg viewBox="0 0 14 14" className="dg-check" aria-hidden="true">
                  <path d="M2.4 7.4 5.6 10.6 11.6 4.2" />
                </svg>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
