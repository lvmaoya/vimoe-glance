import { useEffect, useRef, useState } from "react";

/**
 * 下拉选择器，规格对齐 Harness 设置面板：
 *   胶囊高 36 / 圆角 18 / 底 #f5f6f7 / 14px / 右侧 chevron
 *   下拉圆角 20 / 内边距 4 / 选项 40 高、10 圆角、14px
 *
 * 自己实现而不用 Radix：只为一个下拉引入整套依赖不划算，
 * 交互（点外部关闭、Esc 关闭、同时只开一个）在这里手写。
 */
export function Select({ value, options, onChange, groups }) {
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

  const flat = groups ? groups.flatMap((g) => g.children) : options;
  const current = flat.find((item) => item.id === value);

  return (
    <div className="relative shrink-0" ref={wrapRef}>
      <button
        type="button"
        className="dg-select"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="whitespace-nowrap">{current?.label ?? ""}</span>
        <svg viewBox="0 0 14 14" className="dg-chevron" aria-hidden="true">
          <path d="M3.4 5.4 7 9 10.6 5.4" />
        </svg>
      </button>

      {open && (
        <div className="dg-pop" role="menu">
          {groups
            ? groups.map((group) => (
                <div key={group.id}>
                  <div className="dg-pop-group">{group.label}</div>
                  {group.children.map((item) => (
                    <Option
                      key={`${group.id}-${item.id}`}
                      item={item}
                      active={item.id === value}
                      onPick={() => {
                        setOpen(false);
                        onChange(item.id, group.id);
                      }}
                    />
                  ))}
                </div>
              ))
            : options.map((item) => (
                <Option
                  key={item.id}
                  item={item}
                  active={item.id === value}
                  onPick={() => {
                    setOpen(false);
                    onChange(item.id);
                  }}
                />
              ))}
        </div>
      )}
    </div>
  );
}

function Option({ item, active, onPick }) {
  return (
    <button type="button" role="menuitem" className="dg-option" data-on={active ? "1" : "0"} onClick={onPick}>
      <span className="truncate">{item.label}</span>
      {active && (
        <svg viewBox="0 0 14 14" className="dg-check" aria-hidden="true">
          <path d="M2.4 7.4 5.6 10.6 11.6 4.2" />
        </svg>
      )}
    </button>
  );
}
