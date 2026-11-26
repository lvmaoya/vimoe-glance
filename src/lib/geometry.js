/**
 * 面板几何：纯函数，不碰 DOM，方便测试。
 *
 * 面板有两个自由度要管：
 *   - 位置（拖标题栏）—— 不能拖到视口外，标题栏要一直够得着
 *   - 尺寸（八向缩放）—— 不小于最小尺寸，且不能缩到视口外
 *
 * left/top 为 null 表示「贴着右下角」（初始状态），此时用 CSS 的
 * right/bottom 定位，所以这里要保留 null 而不是换成具体数字。
 */

export const MIN_WIDTH = 320;
export const MIN_HEIGHT = 280;
export const HEAD_HEIGHT = 51;
export const VIEWPORT_MARGIN = 8;

const clampNum = (value, min, max) => Math.max(min, Math.min(value, max));

/**
 * 把几何参数收进合法范围。
 * @param {{left:number|null, top:number|null, width:number, height:number}} geo
 * @param {"move"|"resize"} mode
 * @param {{width:number, height:number}} view 视口尺寸（测试时可注入）
 */
export function clampGeometry(geo, mode, view) {
  const width = clampNum(geo.width, MIN_WIDTH, view.width - VIEWPORT_MARGIN);
  const height = clampNum(geo.height, MIN_HEIGHT, view.height - VIEWPORT_MARGIN);

  let { left, top } = geo;
  if (mode === "resize") {
    // 缩放时整个面板都不能出界
    if (left !== null) left = clampNum(left, 0, view.width - width);
    if (top !== null) top = clampNum(top, 0, view.height - height);
  } else {
    // 拖动时只保证标题栏可见，面板下半部分可以露在视口外
    if (left !== null) left = clampNum(left, 0, view.width - width);
    if (top !== null) top = clampNum(top, 0, view.height - HEAD_HEIGHT);
  }
  return { left, top, width, height };
}

/**
 * 拖动位移后的新几何。
 * baseLeft/baseTop 是按下那一刻解析出来的真实像素位置（可能是 null 对应贴边，已在调用处换算）。
 */
export function moveBy(geo, dx, dy, view) {
  return clampGeometry(
    {
      left: (geo.left ?? 0) + dx,
      top: (geo.top ?? 0) + dy,
      width: geo.width,
      height: geo.height,
    },
    "move",
    view,
  );
}

/**
 * 八向缩放后的新几何。dir 含 "n"/"s"/"e"/"w"，
 * 往西/北缩放时左/上边界要跟着动，否则看起来是在拉伸而不是缩放。
 */
export function resizeBy(geo, dir, dx, dy, view) {
  let { left, top, width, height } = geo;
  if (dir.includes("e")) width += dx;
  if (dir.includes("s")) height += dy;
  if (dir.includes("w")) {
    width -= dx;
    left += dx;
  }
  if (dir.includes("n")) {
    height -= dy;
    top += dy;
  }
  return clampGeometry({ left, top, width, height }, "resize", view);
}

/** 当前视口尺寸。放这里是为了让上面的函数保持纯粹。 */
export function viewport() {
  return { width: window.innerWidth, height: window.innerHeight };
}
