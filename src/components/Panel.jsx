import { useCallback, useEffect, useRef, useState } from "react";
import { PanelHead } from "./PanelHead";
import { Sheet } from "./Sheet";
import { Sites } from "./Sites";
import { Todos } from "./Todos";
import { useDragResize } from "../hooks/useDragResize";
import { useRefreshFade, useScrollFade } from "../hooks/useScrollFade";
import { loadPrefs, savePrefs } from "../lib/prefs";
import { loadData, newId, saveData } from "../lib/todos";
import { moveBy, removeSourceFrom } from "../lib/tree";

const DEFAULT_GEO = { left: null, top: null, width: 420, height: 520 };
const RESIZE_DIRS = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

/**
 * 小窗本体。
 *
 * 这里只做组装和全局交互（快捷键、点外部关闭），
 * 拖动/缩放、滚动渐隐、标题栏都拆到各自的模块里。
 */
export function Panel() {
  const [open, setOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [section, setSection] = useState("sites");
  // 默认待办：这是每天打开小窗的主要理由
  const [mode, setMode] = useState("todo");
  // 正在阅读的条目。放在这里是因为标题栏的 logo 要据此决定
  // 点击是"返回列表"还是"关闭面板"。
  const [openItem, setOpenItem] = useState(null);
  const [data, setData] = useState(() => loadData());
  const [prefs, setPrefs] = useState(() => loadPrefs());

  const { geo, rootRef, startDrag, startResize } = useDragResize(DEFAULT_GEO);
  const { fade, onScroll, setFade } = useScrollFade();
  const bodyRef = useRef(null);

  useEffect(() => savePrefs(prefs), [prefs]);
  useEffect(() => saveData(data), [data]);
  useRefreshFade(setFade, bodyRef, [fade, data, mode]);

  // —— 呼出/收起：⌥V 或 Ctrl+Alt+V ——
  useEffect(() => {
    const onKey = (event) => {
      const isV = event.code === "KeyV" || event.key === "v" || event.key === "V";
      if (!isV || !(event.altKey || (event.ctrlKey && event.altKey))) return;
      event.preventDefault();
      setOpen((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // —— Esc / 点面板外关闭 ——
  useEffect(() => {
    if (!open) return;
    const onKey = (event) => {
      if (event.key !== "Escape" || sheetOpen) return;
      // 输入框里的 Esc 归组件自己处理
      const tag = event.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      event.preventDefault();
      // 详情里 Esc 先退回列表，跟 logo 的行为一致
      if (openItem) {
        setOpenItem(null);
        return;
      }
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
  }, [open, sheetOpen, openItem, rootRef]);

  const addSource = useCallback((url) => {
    const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    setData((prev) => ({
      ...prev,
      sources: [
        ...prev.sources,
        // 追加到末尾而不是插到最前：小窗只显示第一个源，
        // 新加的源如果抢占第一位，用户刚点"添加"阅读内容就变了。
        // 想让它上头条，拖动或按上移。
        {
          id: newId(),
          url: normalized,
          title: normalized.replace(/^https?:\/\//, "").split("/")[0],
        },
      ],
    }));
  }, []);

  const removeSource = useCallback((id) => {
    setData((prev) => ({ ...prev, sources: removeSourceFrom(prev.sources, id) }));
  }, []);

  /** 上下箭头：在可见序列里挪一位（分组和子项都能挪）。 */
  const moveSource = useCallback((id, delta) => {
    setData((prev) => ({
      ...prev,
      sources: moveBy(prev.sources, id, delta, new Set(prev.collapsed ?? [])),
    }));
  }, []);

  /** 拖拽结束后整棵树替换成新顺序。 */
  const reorderSources = useCallback((next) => {
    setData((prev) => ({ ...prev, sources: next }));
  }, []);

  /** 展开/收起分组。折叠状态存盘，下次打开还是那样。 */
  const toggleGroup = useCallback((id) => {
    setData((prev) => {
      const folded = new Set(prev.collapsed ?? []);
      if (folded.has(id)) folded.delete(id);
      else folded.add(id);
      return { ...prev, collapsed: [...folded] };
    });
  }, []);

  return (
    <div
      className="dg-root"
      data-theme={prefs.theme}
      data-font={prefs.font}
      data-radius={prefs.radius}
      data-density={prefs.density}
    >
      <button type="button" className="dg-dot" aria-label="速记" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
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
          <PanelHead
            mode={mode}
            onPointerDown={startDrag}
            reading={Boolean(openItem)}
            onClose={() => {
              // 在详情里点 logo 是"返回列表"，不是关掉整个面板 ——
              // 读到一半误触就退出窗口太粗暴了。
              if (openItem) {
                setOpenItem(null);
                return;
              }
              setOpen(false);
            }}
            onToggleMode={() => setMode((m) => (m === "todo" ? "sites" : "todo"))}
            onOpenSettings={() => setSheetOpen(true)}
          />

          {/*
            待办：滚动在列表内部，输入条是固定页脚。
            订阅：整块滚动。所以两条分支的滚动容器不一样。
          */}
          <div
            className={`dg-scroll${mode === "todo" ? " dg-scroll-flat" : ""}`}
            data-top={fade.top ? "1" : "0"}
            data-bottom={fade.bottom ? "1" : "0"}
          >
            {mode === "todo" ? (
              <Todos data={data} onChange={setData} onScrollState={setFade} />
            ) : (
              <div className="dg-body dg-body-frame" ref={bodyRef} onScroll={onScroll}>
                <Sites data={data} openItem={openItem} onOpenItem={setOpenItem} />
              </div>
            )}
          </div>

          {RESIZE_DIRS.map((dir) => (
            <div key={dir} className={`dg-grip dg-grip-${dir}`} onPointerDown={(event) => startResize(event, dir)} />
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
        sources={data.sources}
        collapsed={data.collapsed}
        onToggleGroup={toggleGroup}
        onAddSource={addSource}
        onRemoveSource={removeSource}
        onMoveSource={moveSource}
        onReorderSources={reorderSources}
      />
    </div>
  );
}
