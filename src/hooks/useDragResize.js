import { useCallback, useEffect, useRef, useState } from "react";
import { HEAD_HEIGHT, clampGeometry, moveBy, resizeBy, viewport } from "../lib/geometry";

/**
 * 面板的拖动与八向缩放。
 *
 * 两者都是「按下 → 挂 window 监听 → 松开就摘」的模式，
 * 抽出来是因为里面有同样的坑：
 *   - 必须监听 window 而不是元素，否则指针一离开元素就断
 *   - 必须成对摘除监听，否则面板关掉后还在改状态
 *   - 起点要记录「按下那一刻」的真实像素，不能每帧累加（会累积误差）
 */
export function useDragResize(initial) {
  const geoRef = useRef(initial);
  const [geo, setGeo] = useState(initial);
  const rootRef = useRef(null);

  /** 把 left/top 的 null（贴右下角）解析成真实像素。 */
  const resolveOrigin = useCallback(() => {
    const rect = rootRef.current?.getBoundingClientRect();
    return {
      left: geoRef.current.left ?? rect?.left ?? 0,
      top: geoRef.current.top ?? rect?.top ?? 0,
    };
  }, []);

  const commit = useCallback((next) => {
    geoRef.current = next;
    setGeo(next);
  }, []);

  /** 通用的「按下后跟踪指针」骨架。 */
  const track = useCallback((onMove) => {
    const move = (event) => onMove(event);
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }, []);

  const startDrag = useCallback(
    (event) => {
      if (event.button !== 0) return;
      // 标题栏里的按钮自己处理点击
      if (event.target.closest("button,a,input")) return;
      event.preventDefault();

      const origin = resolveOrigin();
      const startX = event.clientX;
      const startY = event.clientY;

      track((moveEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        commit(
          moveBy(
            { ...geoRef.current, left: origin.left, top: origin.top },
            dx,
            dy,
            viewport(),
          ),
        );
      });
    },
    [commit, resolveOrigin, track],
  );

  const startResize = useCallback(
    (event, dir) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();

      const rect = rootRef.current?.getBoundingClientRect();
      if (!rect) return;
      const base = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
      const startX = event.clientX;
      const startY = event.clientY;

      track((moveEvent) => {
        commit(resizeBy(base, dir, moveEvent.clientX - startX, moveEvent.clientY - startY, viewport()));
      });
    },
    [commit, track],
  );

  // 视口变小后，贴在右下角的面板可能整个跑到视口外
  useEffect(() => {
    const onResize = () => {
      commit(clampGeometry(geoRef.current, "resize", viewport()));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [commit]);

  return { geo, geoRef, rootRef, startDrag, startResize, headHeight: HEAD_HEIGHT };
}
