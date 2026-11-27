import { useEffect } from "react";
import { relativeTime } from "../lib/feed";
import { renderRich, richToText } from "../lib/rich";
import { firstLeaf, firstLeafById } from "../lib/tree";
import { Fish } from "./Fish";
import { useFeed } from "../hooks/useFeed";

/**
 * 订阅（RSS 阅读器）。
 *
 * 详情状态由 Panel 持有：标题栏的 logo 需要知道"现在是不是在看某篇文章"，
 * 是的话点它应该返回列表，而不是关掉整个面板。
 */
export function Sites({ data, activeId, openItem, onOpenItem }) {
  // 显示设置里选中的那个源。没选过（或者选的那个被删了）就回落到第一个叶子。
  // 没有页签、没有刷新按钮 —— 换源在设置里点，小窗保持单一焦点。
  //
  // 用 firstLeaf 而不是 sources[0]：一级第一项可能是分组（V2EX），
  // 分组本身没有 url，要取它第一个子源。
  // Panel 已经算好了回落（没选过 / 选的那个被删了 → 第一个叶子）
  const active = firstLeafById(data.sources, activeId) ?? firstLeaf(data.sources);
  const feed = useFeed(active);

  // 换了源就关掉详情，否则会停在上一个源的某篇文章里
  useEffect(() => {
    if (openItem) onOpenItem(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id]);

  if (!active) {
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
      {openItem ? (
        <article className="dg-read">
          {/*
            这里不再放「返回」按钮 —— 标题栏的 logo 已经变成返回箭头了，
            两个返回入口只会让人犹豫点哪个。
          */}
          <div className="dg-read-head">
            <span className="dg-read-date">{relativeTime(openItem.date)}</span>
          </div>
          <h1 className="dg-read-title">{openItem.title}</h1>
          {openItem.author && <div className="dg-read-author">{openItem.author}</div>}
          {/* 有富文本就渲染富文本，没有就退回纯文本 */}
          {openItem.rich ? (
            <div className="dg-prose">{openItem.rich}</div>
          ) : (
            <div className="dg-prose dg-prose-plain">{openItem.text}</div>
          )}
          {openItem.link && (
            <a className="dg-read-link" href={openItem.link} target="_blank" rel="noreferrer">
              原文
            </a>
          )}
        </article>
      ) : (
        <ul className="dg-list">
          <FeedBody feed={feed} onOpen={onOpenItem} />
        </ul>
      )}
    </div>
  );
}

/** 列表区：加载中 / 出错 / 空 / 正常，四种状态各自给一句话。 */
function FeedBody({ feed, onOpen }) {
  if (feed.status === "loading" || feed.status === "idle") {
    // 鱼靠 absolute inset-0 居中，所以这里不能用 <li>（会被列表裁剪），
    // 整块铺满列表容器；去掉 li 的列表语义不影响读屏，因为这只是加载态。
    return <li className="dg-fish-slot"><Fish /></li>;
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
        onClick={() =>
          onOpen({
            ...item,
            rich: renderRich(item.content),
            text: richToText(item.content),
          })
        }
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
