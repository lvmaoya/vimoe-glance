/**
 * 订阅（网站浏览）—— 占位页。
 *
 * 这一版先空着：实测发现主流站点都用 X-Frame-Options / CSP 禁止被 iframe 嵌入
 * （github、HN、v2ex、MDN 全部 ERR_BLOCKED_BY_RESPONSE），
 * 而 Electron 宿主又关掉了 <webview> 标签、并拦截了新建窗口，
 * 所以「小窗里看真实网站」需要走代理，那部分还没做。
 *
 * 现在只保留收藏夹的增删，让这块结构先立住，后面接上代理即可。
 */
export function Sites({ data, onChange, onAdd, onRemove }) {
  return (
    <div className="dg-sites">
      <div className="dg-sites-note">
        网站浏览还没接上。
        <br />
        主流站点都禁止被嵌入（X-Frame-Options），需要走代理才能显示。
      </div>

      <ul className="dg-site-list">
        {data.sites.length === 0 && <li className="dg-empty">还没有收藏的网址</li>}
        {data.sites.map((site) => (
          <li key={site.id} className="dg-site">
            <span className="dg-site-title dg-truncate">{site.title}</span>
            <button
              type="button"
              className="dg-row-x"
              aria-label={`删除 ${site.title}`}
              title="删除"
              onClick={() => onRemove(site.id)}
            >
              ×
            </button>
          </li>
        ))}
      </ul>

      <form
        className="dg-add"
        onSubmit={(event) => {
          event.preventDefault();
          const input = event.currentTarget.elements.url;
          const value = String(input.value || "").trim();
          if (value) {
            onAdd(value);
            input.value = "";
          }
        }}
      >
        <input className="dg-add-input" name="url" placeholder="收藏一个网址，回车确认" />
      </form>
    </div>
  );
}
