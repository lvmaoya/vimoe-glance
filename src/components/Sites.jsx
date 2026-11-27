import { useEffect, useRef, useState } from "react";
import { proxied } from "../lib/proxy-url";

/**
 * 订阅：在小窗里显示收藏的网站。
 *
 * 用 iframe 指向宿主代理（/dsh-glance/page/<base64url>）。
 * 直接 iframe 原站是不行的 —— 主流站点都用 X-Frame-Options 拒绝嵌入，
 * 所以必须让宿主把页面抓回来、剥掉那几个响应头再给浏览器。
 *
 * 顶部是一排站点页签，内容区是 iframe。
 */
export function Sites({ data }) {
  const [activeId, setActiveId] = useState(() => data.sites[0]?.id ?? null);
  const [reloadKey, setReloadKey] = useState(0);
  const frameRef = useRef(null);

  // 收藏被删光、或当前站点被删掉时，落到第一个
  useEffect(() => {
    if (data.sites.length === 0) {
      setActiveId(null);
      return;
    }
    if (!data.sites.some((site) => site.id === activeId)) setActiveId(data.sites[0].id);
  }, [data.sites, activeId]);

  const active = data.sites.find((site) => site.id === activeId) ?? null;

  if (data.sites.length === 0) {
    return (
      <div className="dg-sites dg-sites-empty">
        <div className="dg-empty">
          还没有收藏的网址
          <br />
          在设置里添加
        </div>
      </div>
    );
  }

  return (
    <div className="dg-sites">
      <div className="dg-tabs">
        {data.sites.map((site) => (
          <button
            key={site.id}
            type="button"
            className="dg-tab"
            data-on={site.id === activeId ? "1" : "0"}
            title={site.url}
            onClick={() => setActiveId(site.id)}
          >
            <span className="dg-truncate">{site.title}</span>
          </button>
        ))}
        <button
          type="button"
          className="dg-tab dg-tab-reload"
          title="重新加载"
          aria-label="重新加载"
          onClick={() => setReloadKey((k) => k + 1)}
        >
          <svg viewBox="0 0 14 14" aria-hidden="true">
            <path d="M11.6 5.2A5 5 0 1 0 12 8" />
            <path d="M11.6 1.8v3.6H8" />
          </svg>
        </button>
      </div>

      <div className="dg-frame-wrap">
        {active && (
          <iframe
            key={`${active.id}-${reloadKey}`}
            ref={frameRef}
            className="dg-frame"
            title={active.title}
            src={proxied(active.url)}
            // 允许脚本和同源子资源：代理出来的页面要能跑自己的 JS
            sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
            referrerPolicy="no-referrer"
          />
        )}
      </div>
    </div>
  );
}
