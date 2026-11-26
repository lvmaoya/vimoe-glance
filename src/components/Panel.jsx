import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "../lib/api";
import { Fish } from "./Fish";
import { Sheet } from "./Sheet";
import { PREFS, loadPrefs, savePrefs } from "../lib/prefs";

const MIN_W = 320;
const MIN_H = 280;
const HEAD_H = 51;

/** 小窗：固定右下角、可拖可缩、无边框无阴影。 */
export function Panel() {
  const [open, setOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [section, setSection] = useState("content");

  const [groups, setGroups] = useState([]);
  const [feed, setFeed] = useState("hot");
  const [feedSets, setFeedSets] = useState({});
  const [topicId, setTopicId] = useState(null);
  const [topics, setTopics] = useState({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [prefs, setPrefs] = useState(() => loadPrefs());

  const geoRef = useRef(null);
  const rootRef = useRef(null);
  const bodyRef = useRef(null);
  const [fade, setFade] = useState({ top: false, bottom: false });

  // 几何：初始右下角 420×520；只在内存里，刷新即重置
  if (!geoRef.current) geoRef.current = { left: null, top: null, width: 420, height: 520 };
  const [geo, setGeo] = useState(() => geoRef.current);

  // —— 外观预设落到 dataset，CSS 变量据此切换 ——
  useEffect(() => savePrefs(prefs), [prefs]);

  // —— 筛选结构 ——
  useEffect(() => {
    call("feeds")
      .then((data) => setGroups(data.groups ?? []))
      .catch(() => setGroups([]));
  }, []);

  // —— 列表取数 ——
  const loadFeed = useCallback((id) => {
    setLoading(true);
    setError("");
    call("feed", { id })
      .then((data) => {
        setFeedSets((prev) => ({ ...prev, [id]: data.items ?? [] }));
      })
      .catch((err) => setError(String(err.message || err)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (open && !feedSets[feed]) loadFeed(feed);
  }, [open, feed, feedSets, loadFeed]);

  // —— 正文 ——
  useEffect(() => {
    if (topicId === null) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    Promise.all([call("topic", { id: topicId }), call("replies", { topicId })])
      .then(([topic, replies]) => {
        if (cancelled) return;
        setTopics((prev) => ({
          ...prev,
          [topicId]: { ...topic, replies: replies.items ?? [] },
        }));
      })
      .catch((err) => !cancelled && setError(String(err.message || err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [topicId]);

  // —— 快捷键：⌥V / Ctrl+Alt+V ——
  useEffect(() => {
    const onKey = (event) => {
      const hit = (event.altKey && !event.ctrlKey && !event.metaKey && (event.code === "KeyV" || event.key === "v")) ||
        (event.ctrlKey && event.altKey && (event.code === "KeyV" || event.key === "v"));
      if (hit) {
        event.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // —— Esc / 失焦 / 点外部 ——
  useEffect(() => {
    if (!open) return;
    const onKey = (event) => {
      if (event.key !== "Escape" || sheetOpen) return;
      event.preventDefault();
      if (topicId !== null) setTopicId(null);
      else setOpen(false);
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
  }, [open, sheetOpen, topicId]);

  // —— 上下渐隐：内容滚到哪，阴影跟着变 ——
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
  }, [updateFade, topics, feedSets, topicId, loading, error]);

  // —— 拖动标题栏 ——
  const drag = useCallback(
    (event) => {
      if (event.button !== 0) return;
      if (event.target.closest("button,a")) return;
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
    },
    [],
  );

  // —— 八个方向的缩放手柄 ——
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

  const list = feedSets[feed] ?? [];
  const topic = topicId !== null ? topics[topicId] : null;
  const inTopic = topicId !== null;

  return (
    <>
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
          aria-label="V"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <svg viewBox="0 0 14 14" aria-hidden="true">
            <path d="M1.6 1.8h3.1L7 9.2l2.3-7.4h3.1L8.6 12.4H5.4L1.6 1.8Z" />
          </svg>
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
            <div className="dg-head" onPointerDown={drag}>
              <button
                type="button"
                className="dg-v"
                data-back={inTopic ? "1" : "0"}
                title={inTopic ? "返回" : ""}
                onClick={() => (inTopic ? setTopicId(null) : setOpen(false))}
              >
                {inTopic ? (
                  <svg viewBox="0 0 14 12" className="dg-back" aria-hidden="true">
                    <path d="M13 5H3.6l4-4L6.2 0 0 6l6.2 6 1.4-1-4-4H13V5Z" />
                  </svg>
                ) : (
                  <span className="dg-logo" aria-hidden="true">
                    V
                  </span>
                )}
              </button>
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

            <div className="dg-scroll" data-top={fade.top ? "1" : "0"} data-bottom={fade.bottom ? "1" : "0"}>
              <div className="dg-body" ref={bodyRef} onScroll={updateFade}>
                {loading && <Fish />}
                {error ? (
                  <div className="dg-state">
                    <div className="dg-state-text" data-error="1">
                      {error}
                    </div>
                    <button type="button" className="dg-text-btn" onClick={() => (inTopic ? setTopicId(topicId) : loadFeed(feed))}>
                      重试
                    </button>
                  </div>
                ) : inTopic ? (
                  <TopicView topic={topic} loading={loading} />
                ) : (
                  <ul className="dg-list">
                    {list.map((item) => (
                      <li key={item.id}>
                        <button type="button" className="dg-item" onClick={() => setTopicId(item.id)}>
                          <span className="dg-item-title">{item.title}</span>
                          <span className="dg-item-meta">
                            {item.node && <span className="dg-truncate">{item.node}</span>}
                            {item.author && <span className="dg-shrink0">{item.author}</span>}
                            {item.replies > 0 && <span className="dg-shrink0">{item.replies} 回复</span>}
                          </span>
                        </button>
                      </li>
                    ))}
                    {!loading && list.length === 0 && <li className="dg-empty">这个板块暂时没有内容</li>}
                  </ul>
                )}
              </div>
            </div>

            {["n", "s", "e", "w", "ne", "nw", "se", "sw"].map((dir) => (
              <div
                key={dir}
                className={`dg-grip dg-grip-${dir}`}
                onPointerDown={(event) => resize(event, dir)}
              />
            ))}
          </div>
        )}

        {/* 弹窗放在 .dg-root 内部：CSS 变量挂在根节点上，出去就取不到背景色 */}
        <Sheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          section={section}
          onSection={setSection}
          feed={feed}
          onFeed={(id) => {
            setFeed(id);
            setTopicId(null);
            setSheetOpen(false);
          }}
          groups={groups}
          prefs={prefs}
          onPref={(key, value) => setPrefs((prev) => ({ ...prev, [key]: value }))}
        />
      </div>
    </>
  );
}

function TopicView({ topic, loading }) {
  if (!topic) return loading ? null : <div className="dg-state">没有这篇主题</div>;
  return (
    <article className="dg-topic">
      <h2 className="dg-topic-title">{topic.title}</h2>
      <div className="dg-item-meta">
        {topic.node && <span className="dg-truncate">{topic.node}</span>}
        {topic.author && <span className="dg-shrink0">{topic.author}</span>}
        {topic.replies > 0 && <span className="dg-shrink0">{topic.replies} 回复</span>}
      </div>
      <div className="dg-topic-content" dangerouslySetInnerHTML={{ __html: sanitize(topic.html) }} />
      {(topic.replies ?? []).length > 0 && (
        <ol className="dg-replies">
          {topic.replies.map((reply) => (
            <li key={reply.floor}>
              <div className="dg-reply-head">
                {reply.floor} 楼 · {reply.author}
              </div>
              <div className="dg-reply-body" dangerouslySetInnerHTML={{ __html: sanitize(reply.html) }} />
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}

/** 上游 HTML 是外部内容：只留最基础的标签，去掉脚本、事件和链接。 */
function sanitize(html) {
  return String(html ?? "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/<(iframe|object|embed|form|input|button)[\s\S]*?<\/\1>/gi, "")
    .replace(/<(iframe|object|embed|form|input|button)[^>]*\/?>/gi, "")
    .replace(/javascript:/gi, "");
}

function clamp(geo, mode) {
  const view = { width: window.innerWidth, height: window.innerHeight };
  let { left, top, width, height } = geo;
  width = Math.max(MIN_W, Math.min(width, view.width - 8));
  height = Math.max(MIN_H, Math.min(height, view.height - 8));
  if (mode === "resize") {
    // 从左边/上边拉伸时，别让面板跑出视口
    if (left !== null) left = Math.max(0, Math.min(left, view.width - width));
    if (top !== null) top = Math.max(0, Math.min(top, view.height - height));
  } else {
    if (left !== null) left = Math.max(0, Math.min(left, view.width - width));
    // 标题栏必须留在视口内，否则拖不回来
    if (top !== null) top = Math.max(0, Math.min(top, view.height - HEAD_H));
  }
  return { left, top, width, height };
}
