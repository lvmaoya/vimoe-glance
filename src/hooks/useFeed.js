import { useCallback, useEffect, useState } from "react";
import { parseFeed } from "../lib/feed";

/** 抓取地址由宿主提供（浏览器直接 fetch 外部 RSS 会被 CORS 拦）。 */
export function feedUrl(url) {
  return `/dsh-glance/feed?url=${encodeURIComponent(url)}`;
}

/**
 * 拉取并解析一个订阅源。
 *
 * 状态机只有四种：idle / loading / ready / error。
 * 换源时先把状态清空 —— 不然会短暂显示上一个源的条目，看起来像串台。
 */
export function useFeed(source) {
  const [state, setState] = useState({ status: "idle", items: [], error: null });

  const load = useCallback(
    async (signal) => {
      if (!source?.url) {
        setState({ status: "idle", items: [], error: null });
        return;
      }
      setState({ status: "loading", items: [], error: null });
      try {
        const response = await fetch(feedUrl(source.url), { signal });
        if (!response.ok) {
          // 宿主会把失败原因放在 JSON 里，尽量透传给人看
          let message = `HTTP ${response.status}`;
          try {
            const body = await response.json();
            if (body?.error) message = body.error;
          } catch {
            /* 拿不到 JSON 就用状态码 */
          }
          throw new Error(message);
        }
        const text = await response.text();
        const parsed = parseFeed(text);
        if (!signal?.aborted) {
          setState({ status: "ready", items: parsed.items, error: null });
        }
      } catch (err) {
        if (signal?.aborted || err.name === "AbortError") return;
        setState({ status: "error", items: [], error: err.message });
      }
    },
    [source?.url],
  );

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const reload = useCallback(() => {
    const controller = new AbortController();
    load(controller.signal);
  }, [load]);

  return { ...state, reload };
}
