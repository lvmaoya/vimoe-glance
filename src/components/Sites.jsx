import { useEffect, useState } from "react";
import { htmlToText, relativeTime } from "../lib/feed";
import { useFeed } from "../hooks/useFeed";

/**
 * 订阅（RSS 阅读器）。
 *
 * 小窗里看一屏内容：顶部是来源页签，下面是条目列表，点开某条换成全文。
 * 增删源都在设置里，这里只负责读。
 */
export function Sites({ data }) {
  const [activeId, setActiveId] = useState(() => data.sources[0]?.id ?? null);
  const [openItem, setOpenItem] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  // 源被删光、或当前源被删掉时，落到第一个
  useEffect(() => {
    if (data.sources.length === 0) {
      setActiveId(null);
      return;
    }
    if (!data.sources.some((s) => s.id === activeId)) setActiveId(data.sources[0].id);
  }, [data.sources, activeId]);

  const active = data.sources.find((s) => s.id === activeId) ?? null;
  const feed = useFeed(active);

  // 换源就关掉详情，否则会停在上一个源的某篇文章里
  useEffect(() => setOpenItem(null), [activeId]);

  if (data.sources.length === 0) {
    return (
      <div className="dg-sites dg-sites-empty">
        <div className="dg-empty">
          还没有订阅源
          <br />
          在设置里添加 RSS 地址
        </div>
      </div>
    );
  }

  return (
    <div className="dg-sites">
      <div className="dg-tabs">
        {data.sources.map((source) => (
          <button
            key={source.id}
            type="button"
            className="dg-tab"
            data-on={source.id === activeId ? "1" : "0"}
            title={source.url}
            onClick={() => setActiveId(source.id)}
          >
            <span className="dg-truncate">{source.title}</span>
          </button>
        ))}
        <button
          type="button"
          className="dg-tab dg-tab-reload"
          title="刷新"
          aria-label="刷新"
          onClick={() => setReloadKey((k) => k + 1)}
        >
          <svg viewBox="0 0 14 14" aria-hidden="true">
            <path d="M11.6 5.2A5 5 0 1 0 12 8" />
            <path d="M11.6 1.8v3.6H8" />
          </svg>
        </button>
      </div>

      {openItem ? (
        <article className="dg-read">
          <div className="dg-read-head">
            <button type="button" className="dg-back" onClick={() => setOpenItem(null)}>
              <svg viewBox="0 0 14 14" aria-hidden="true">
                <path d="M8.6 2.4 4 7l4.6 4.6" />
              </svg>
              返回
            </button>
            <span className="dg-read-date">{relativeTime(openItem.date)}</span>
          </div>
          <h1 className="dg-read-title">{openItem.title}</h1>
          {openItem.author && <div className="dg-read-author">{openItem.author}</div>}
          <div className="dg-read-body">{openItem.text}</div>
          {openItem.link && (
            <a className="dg-read-link" href={openItem.link} target="_blank" rel="noreferrer">
              原文
            </a>
          )}
        </article>
      ) : (
        <ul className="dg-list">
          <FeedBody feed={feed} onOpen={setOpenItem} />
        </ul>
      )}
    </div>
  );
}

/** 列表区：加载中 / 出错 / 空 / 正常，四种状态各自给一句话。 */
function FeedBody({ feed, onOpen }) {
  if (feed.status === "loading" || feed.status === "idle") {
    return <li className="dg-empty">读取中…</li>;
  }

  if (feed.status === "error") {
    return (
      <li className="dg-empty">
        读取失败
        <br />
        <span className="dg-error-text">{feed.error}</span>
      </li>
    );
  }

  if (feed.items.length === 0) {
    return <li className="dg-empty">这个源暂时没有内容</li>;
  }

  return feed.items.map((item, index) => (
    <li key={item.id || index}>
      <button
        type="button"
        className="dg-entry"
        onClick={() => onOpen({ ...item, text: htmlToText(item.content) })}
      >
        <span className="dg-entry-title">{item.title}</span>
        <span className="dg-entry-meta">
          {item.author && <span className="dg-entry-author">{item.author}</span>}
          <span>{relativeTime(item.date)}</span>
        </span>
      </button>
    </li>
  ));
}
