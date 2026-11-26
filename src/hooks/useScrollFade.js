import { useCallback, useEffect, useState } from "react";

/**
 * 上下渐隐提示。
 *
 * 小窗隐藏了滚动条（视觉上更干净），代价是看不出「还有内容」。
 * 这里用两道渐变边代替：滚到顶不显示上边，到底不显示下边。
 *
 * 订阅模式滚动在外层容器上（整块滚），待办模式滚动在列表内（输入条固定），
 * 所以这里只提供状态，绑哪个元素由调用方决定。
 */
export function useScrollFade() {
  const [fade, setFade] = useState({ top: false, bottom: false });

  /** 直接接一个原生 scroll 事件。 */
  const onScroll = useCallback((event) => {
    const box = event.currentTarget;
    const scrollable = box.scrollHeight - box.clientHeight > 2;
    setFade({
      top: scrollable && box.scrollTop > 2,
      bottom: scrollable && box.scrollTop + box.clientHeight < box.scrollHeight - 2,
    });
  }, []);

  return { fade, onScroll, setFade };
}

/**
 * 内容变化后重新算一次渐隐。
 * 不重算的话，加了一条任务把内容撑出滚动区，渐隐提示不会自动出现。
 */
export function useRefreshFade(setFade, ref, deps) {
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const box = ref?.current;
      if (!box) return;
      const scrollable = box.scrollHeight - box.clientHeight > 2;
      setFade({
        top: scrollable && box.scrollTop > 2,
        bottom: scrollable && box.scrollTop + box.clientHeight < box.scrollHeight - 2,
      });
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
