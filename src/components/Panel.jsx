import { useCallback, useEffect, useRef, useState } from "react";
import { Sheet } from "./Sheet";
import { Todos } from "./Todos";
import { Sites } from "./Sites";
import { PREFS, loadPrefs, savePrefs } from "../lib/prefs";
import { loadData, newId, remainingCount, saveData } from "../lib/todos";

const MIN_W = 320;
const MIN_H = 280;
const HEAD_H = 51;

/** 小窗：固定右下角、可拖可缩、无边框无阴影。 */
export function Panel() {
  const [open, setOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [section, setSection] = useState("content");

  // default 就是 todo：这是每天打开小窗的主要理由
  const [mode, setMode] = useState("todo");
  const [data, setData] = useState(() => loadData());
  const [prefs, setPrefs] = useState(() => loadPrefs());

  const geoRef = useRef(null);
  const rootRef = useRef(null);
  const bodyRef = useRef(null);
  const [fade, setFade] = useState({ top: false, bottom: false });

  if (!geoRef.current) geoRef.current = { left: null, top: null, width: 420, height: 520 };
  const [geo, setGeo] = useState(() => geoRef.current);

  useEffect(() => savePrefs(prefs), [prefs]);
  useEffect(() => saveData(data), [data]);

  // —— 快捷键：⌥V / Ctrl+Alt+V ——
  useEffect(() => {
    const onKey = (event) => {
      const isV = event.code === "KeyV" || event.key === "v" || event.key === "V";
      if (!isV) return;
      const hit = event.altKey || (event.ctrlKey && event.altKey);
      if (!hit) return;
      event.preventDefault();
      setOpen((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // —— Esc / 点外部关闭 ——
  useEffect(() => {
    if (!open) return;
    const onKey = (event) => {
      if (event.key !== "Escape" || sheetOpen) return;
      // 编辑态或输入框里的 Esc 交给组件自己处理
      const tag = event.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      event.preventDefault();
      setOpen(false);
    };
    const onDown = (event) => {
      if (sheetOpen) return;
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [open, sheetOpen]);

  // —— 上下渐隐 ——
  const updateFade = useCallback(() => {
    const box = bodyRef.current;
    if (!box) return;
    const scrollable = box.scrollHeight - box.clientHeight > 2;
    setFade({
      top: scrollable && box.scrollTop > 2,
      bottom: scrollable && box.scrollTop + box.clientHeight < box.scrollHeight - 2,
    });
  }, []);

  useEffect(() => {
    const frame = requestAnimationFrame(updateFade);
    return () => cancelAnimationFrame(frame);
  }, [updateFade, data, mode]);

  // —— 拖动标题栏 ——
  const drag = useCallback((event) => {
    if (event.button !== 0) return;
    if (event.target.closest("button,a,input")) return;
    event.preventDefault();
    const start = { x: event.clientX, y: event.clientY, ...geoRef.current };
    const rect = rootRef.current?.getBoundingClientRect();
    const baseLeft = start.left ?? rect?.left ?? 0;
    const baseTop = start.top ?? rect?.top ?? 0;

    const move = (moveEvent) => {
      const next = clamp(
        {
          left: baseLeft + moveEvent.clientX - start.x,
          top: baseTop + moveEvent.clientY - start.y,
          width: start.width,
          height: start.height,
        },
        "move",
      );
      geoRef.current = next;
      setGeo(next);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }, []);

  // —— 八方向缩放 ——
  const resize = useCallback((event, dir) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const start = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, width: rect.width, height: rect.height };

    const move = (moveEvent) => {
      const dx = moveEvent.clientX - start.x;
      const dy = moveEvent.clientY - start.y;
      let { left, top, width, height } = start;
      if (dir.includes("e")) width = start.width + dx;
      if (dir.includes("s")) height = start.height + dy;
      if (dir.includes("w")) {
        width = start.width - dx;
        left = start.left + dx;
      }
      if (dir.includes("n")) {
        height = start.height - dy;
        top = start.top + dy;
      }
      const next = clamp({ left, top, width, height }, "resize");
      geoRef.current = next;
      setGeo(next);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }, []);

  const remaining = remainingCount(data);

  return (
    <div
      className="dg-root"
      data-theme={prefs.theme}
      data-font={prefs.font}
      data-radius={prefs.radius}
      data-density={prefs.density}
    >
      <button
        type="button"
        className="dg-dot"
        aria-label="速记"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="dg-logo" aria-hidden="true">
          V
        </span>
      </button>

      {open && (
        <div
          ref={rootRef}
          className="dg-panel"
          role="dialog"
          aria-label="速记"
          style={{
            left: geo.left ?? undefined,
            top: geo.top ?? undefined,
            right: geo.left === null ? 14 : undefined,
            bottom: geo.top === null ? 14 : undefined,
            width: geo.width,
            height: geo.height,
          }}
        >
          {/* 双击标题栏空白处切换 todo / 订阅 */}
          <div
            className="dg-head"
            onPointerDown={drag}
            onDoubleClick={(event) => {
              if (event.target.closest("button,input,a")) return;
              setMode((m) => (m === "todo" ? "sites" : "todo"));
            }}
            title="双击切换 待办 / 订阅"
          >
            <button type="button" className="dg-v" onClick={() => setOpen(false)} aria-label="关闭">
              <span className="dg-logo" aria-hidden="true">
                V
              </span>
            </button>

            <span className="dg-mode" aria-live="polite">
              {mode === "todo" ? (remaining > 0 ? `${remaining}` : "待办") : "订阅"}
            </span>

            <button
              type="button"
              className="dg-burger"
              aria-label="设置"
              title="设置"
              onClick={() => setSheetOpen(true)}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M2 2.6h12v1.8H2z" />
                <path d="M2 7.1h12v1.8H2z" />
                <path d="M2 11.6h12v1.8H2z" />
              </svg>
            </button>
          </div>

          {/*
            Todo 模式：滚动交给列表自己（输入框是固定页脚，不该跟着滚），
            所以这里不套 .dg-scroll；订阅模式仍是整块滚动。
          */}
          {mode === "todo" ? (
            <div className="dg-scroll dg-scroll-flat" data-top={fade.top ? "1" : "0"} data-bottom={fade.bottom ? "1" : "0"}>
              <Todos data={data} onChange={setData} onScrollState={setFade} />
            </div>
          ) : (
            <div className="dg-scroll" data-top={fade.top ? "1" : "0"} data-bottom={fade.bottom ? "1" : "0"}>
              <div className="dg-body" ref={bodyRef} onScroll={updateFade}>
                <Sites
                  data={data}
                  onChange={setData}
                  onAdd={(url) => {
                    const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`;
                    setData((prev) => ({
                      ...prev,
                      sites: [{ id: newId(), url: normalized, title: normalized.replace(/^https?:\/\//, "") }, ...prev.sites],
                    }));
                  }}
                  onRemove={(id) => setData((prev) => ({ ...prev, sites: prev.sites.filter((s) => s.id !== id) }))}
                />
              </div>
            </div>
          )}

          {["n", "s", "e", "w", "ne", "nw", "se", "sw"].map((dir) => (
            <div key={dir} className={`dg-grip dg-grip-${dir}`} onPointerDown={(event) => resize(event, dir)} />
          ))}
        </div>
      )}

      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        section={section}
        onSection={setSection}
        prefs={prefs}
        onPref={(key, value) => setPrefs((prev) => ({ ...prev, [key]: value }))}
      />
    </div>
  );
}

function clamp(geo, mode) {
  const view = { width: window.innerWidth, height: window.innerHeight };
  let { left, top, width, height } = geo;
  width = Math.max(MIN_W, Math.min(width, view.width - 8));
  height = Math.max(MIN_H, Math.min(height, view.height - 8));
  if (mode === "resize") {
    if (left !== null) left = Math.max(0, Math.min(left, view.width - width));
    if (top !== null) top = Math.max(0, Math.min(top, view.height - height));
  } else {
    if (left !== null) left = Math.max(0, Math.min(left, view.width - width));
    if (top !== null) top = Math.max(0, Math.min(top, view.height - HEAD_H));
  }
  return { left, top, width, height };
}
