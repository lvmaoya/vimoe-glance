import { todayLabel } from "../lib/todos";

/**
 * 面板标题栏。
 *
 * 双击空白处切换「待办 / 订阅」；
 * 左按钮关闭，右按钮开设置；
 * 本身是拖动手柄（onPointerDown 由外面传进来）。
 */
export function PanelHead({ mode, reading, onClose, onToggleMode, onOpenSettings, onPointerDown }) {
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

      <span className="dg-mode" aria-live="polite">
        {mode === "todo" ? todayLabel() : "订阅"}
      </span>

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
