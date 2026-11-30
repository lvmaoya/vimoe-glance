import { useEffect, useState } from "react";
import { dateLabel, todayLabel, todayStart } from "../lib/todos";

/**
 * 面板标题栏。
 *
 * 双击空白处切换「待办 / 订阅」；
 * 左按钮关闭，右按钮开设置；
 * 本身是拖动手柄（onPointerDown 由外面传进来）。
 */
/**
 * 每分钟对一次表。
 *
 * 面板可以挂着不关好几个小时 —— 原来 todayLabel() 只在渲染时算一次，
 * 跨过零点之后标题还停在昨天。用一个低频定时器兜住：只有日期真的变了
 * 才重渲染，平时这个 effect 不产生任何渲染。
 */
function useToday() {
  // 同时给出文案和零点：箭头按钮要判断"是不是今天"，
  // 和标题用同一个 tick，跨天时两者一起更新，不会一个变一个没变
  const [today, setToday] = useState(() => ({ label: todayLabel(), start: todayStart() }));
  useEffect(() => {
    const tick = () => {
      const next = { label: todayLabel(), start: todayStart() };
      setToday((prev) => (prev.start === next.start && prev.label === next.label ? prev : next));
    };
    // 30 秒足够精确到分钟级，对渲染的压力可忽略
    const timer = setInterval(tick, 30_000);
    // 切回标签页时立刻对一次，避免后台被节流导致延迟
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return today;
}

export function PanelHead({
  mode,
  reading,
  day,
  onShiftDay,
  onToday,
  onClose,
  onToggleMode,
  onOpenSettings,
  onPointerDown,
}) {
  const today = useToday();
  return (
    <div
      className="dg-head"
      onPointerDown={onPointerDown}
      onDoubleClick={(event) => {
        // 点在按钮上不要切模式
        if (event.target.closest("button,input,a")) return;
        onToggleMode();
      }}
      title="双击切换 待办 / 订阅"
    >
      {/*
        logo 身兼两职：平时是"关闭"，在读某篇文章时是"返回列表"。
        用 data-reading 让 CSS 换成返回箭头，比另加一个按钮更省空间。
      */}
      <button
        type="button"
        className="dg-v"
        data-reading={reading ? "1" : "0"}
        onClick={onClose}
        aria-label={reading ? "返回列表" : "关闭"}
        title={reading ? "返回列表" : "关闭"}
      >
        {reading ? (
          <svg className="dg-back-icon" viewBox="0 0 14 14" aria-hidden="true">
            <path d="M8.6 2.4 4 7l4.6 4.6" />
          </svg>
        ) : (
          // 展开态：D + 小写 o，两个字母才是"名字"而不是"缩写"
          <span className="dg-logo" data-form="head" aria-hidden="true">
            D<em>o</em>
          </span>
        )}
      </button>

      {/*
        左右翻动只在待办模式下有意义（订阅没有"天"的概念），
        所以整组在订阅模式里不渲染 —— 免得出现点了没反应的按钮。
      */}
      {mode === "todo" ? (
        <div className="dg-daynav">
          <button
            type="button"
            className="dg-daynav-btn"
            onClick={() => onShiftDay(-1)}
            aria-label="前一天"
            title="前一天"
          >
            <svg viewBox="0 0 14 14" aria-hidden="true">
              <path d="M8.6 2.4 4 7l4.6 4.6" />
            </svg>
          </button>

          {/*
            点标题回到今天。翻到历史某天之后，回今天是最常用的动作，
            比一路点右箭头快。今天本身不可点，避免无意义的点击。
          */}
          <button
            type="button"
            className="dg-mode"
            data-today={(day ?? today.start) === today.start ? "1" : "0"}
            onClick={onToday}
            aria-live="polite"
            title={(day ?? today.start) === today.start ? "今天" : "回到今天"}
          >
            {dateLabel(day ?? today.start)}
          </button>

          <button
            type="button"
            className="dg-daynav-btn"
            onClick={() => onShiftDay(1)}
            aria-label="后一天"
            title="后一天"
          >
            <svg viewBox="0 0 14 14" aria-hidden="true">
              <path d="M5.4 2.4 10 7l-4.6 4.6" />
            </svg>
          </button>
        </div>
      ) : (
        <span className="dg-mode">订阅</span>
      )}

      <button type="button" className="dg-burger" aria-label="设置" title="设置" onClick={onOpenSettings}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 2.6h12v1.8H2z" />
          <path d="M2 7.1h12v1.8H2z" />
          <path d="M2 11.6h12v1.8H2z" />
        </svg>
      </button>
    </div>
  );
}
