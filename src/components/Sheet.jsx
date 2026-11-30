import { useEffect, useMemo, useRef, useState } from "react";
import { Select } from "./Select";
import { PREFS } from "../lib/prefs";
import { flatten, isGroup } from "../lib/tree";
import { groupByDay, groupStat, monthGrid, monthLabel, monthStat, shiftMonth, summarize } from "../lib/stats";
import { feedUrl } from "../hooks/useFeed";
import { parseFeed } from "../lib/feed";

const SECTIONS = [
  // 任务统计排第一：打开设置最先想看的通常是"今天做得怎么样"
  { id: "stats", label: "任务统计" },
  { id: "sites", label: "订阅源" },
  { id: "look", label: "外观" },
];

/**
 * 设置弹窗。规格全部量自 Harness 官方设置面板：
 *   面板 800×800 / 圆角 32 / 遮罩 rgba(0,0,0,.16)
 *   左栏 188 / 条目 40 高、12 圆角、14px
 *   标题栏横贯顶部，右侧 28×28 圆形关闭
 */
export function Sheet({
  open,
  onClose,
  section,
  onSection,
  prefs,
  onPref,
  sources,
  todos,
  current,
  onAddSource,
  onSelectSource,
  onImportSources,
  onExportSources,
  onRemoveSource,
  onReorderSources,
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="dg-veil" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="dg-sheet" role="dialog" aria-modal="true" aria-label="设置">
        <div className="dg-sheet-head">
          <div className="dg-sheet-title">设置</div>
          <button type="button" className="dg-sheet-close" aria-label="关闭" title="关闭" onClick={onClose}>
            <svg viewBox="0 0 14 14" aria-hidden="true">
              <path d="M1.6 0.4 7 5.8 12.4 0.4 13.6 1.6 8.2 7l5.4 5.4-1.2 1.2L7 8.2 1.6 13.6 0.4 12.4 5.8 7 0.4 1.6z" />
            </svg>
          </button>
        </div>

        <div className="dg-sheet-body">
          <nav className="dg-side">
            {SECTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="dg-side-item"
                data-on={section === item.id ? "1" : "0"}
                onClick={() => onSection(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* 订阅页内部自己有滚动区，外层别再滚一层 */}
          <div className="dg-pane" data-scroll={section === "sites" ? "inner" : "outer"}>
            {section === "stats" ? (
              <StatsPanel todos={todos} />
            ) : section === "sites" ? (
              <SourceManager
                sources={sources}
                current={current}
                onSelect={onSelectSource}
                onImport={onImportSources}
                onExport={onExportSources}
                onAdd={onAddSource}
                onRemove={onRemoveSource}
                onReorder={onReorderSources}
              />
            ) : (
              PREFS.map((pref) => (
                <Row key={pref.key} label={pref.label} desc={pref.desc}>
                  <Select options={pref.options} value={prefs[pref.key]} onChange={(id) => onPref(pref.key, id)} />
                </Row>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 订阅源管理：两级结构 + 点击选择。
 *
 * 原先这里是拖拽排序（dnd-kit 摊平成 id 数组再还原成树）。
 * 去掉了，改成点击哪个源就显示哪个 —— 拖拽需要精确的落点判断，
 * 而"我想看这个"用点击表达更直接，也没有拖歪的风险。
 *
 * 去掉拖拽的另一个好处：整行不再是 role="button"。
 * dnd-kit 会给行挂 role/tabindex/aria-roledescription，
 * 行变成可聚焦的按钮，行内文字没法用鼠标选中。
 */
/**
 * 测一个源能不能抓下来。
 *
 * 判据不是"HTTP 200"而是"解析出条目" —— 有些源会返回 200 加一个
 * 错误页，状态码看不出问题。只要能解析出至少一条就认为通。
 *
 * 8 秒超时：比正常抓取（15 秒）短，测试场景下用户不想等那么久。
 */
async function probeOne(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(feedUrl(url), { signal: controller.signal });
    if (!response.ok) return "fail";
    const text = await response.text();
    return parseFeed(text).items.length > 0 ? "ok" : "fail";
  } catch {
    return "fail";
  } finally {
    clearTimeout(timer);
  }
}

function SourceManager({ sources, onAdd, onRemove, current, onSelect, onImport, onExport }) {
  const [draft, setDraft] = useState("");
  const fileRef = useRef(null);

  const rows = useMemo(() => flatten(sources), [sources]);

  /*
    连通性测试。

    状态是 id → "pending" | "ok" | "fail"。不放进 sources 里 ——
    那是要落盘的数据，测试结果是临时状态，刷新就该没。

    并发跑而不是排队：源多了排队会让最后一个等十几秒，
    看起来像卡死。但也不能无限并发，这里 6 个一批。
  */
  const [probe, setProbe] = useState({});
  const [probing, setProbing] = useState(false);

  const testAll = async () => {
    // url 在 row.node 上，不在 row 本身
    const targets = rows.filter((row) => !isGroup(row.node) && row.node.url);
    if (targets.length === 0) return;

    setProbing(true);
    setProbe(Object.fromEntries(targets.map((t) => [t.id, "pending"])));

    const queue = [...targets];
    const workers = Array.from({ length: Math.min(6, queue.length) }, async () => {
      while (queue.length > 0) {
        const target = queue.shift();
        if (!target) break;
        const result = await probeOne(target.node.url);
        setProbe((prev) => ({ ...prev, [target.id]: result }));
      }
    });
    await Promise.all(workers);
    setProbing(false);
  };

  return (
    <div className="dg-manage">
      {/*
        标题行：左边是标题，右边是导入/导出。
        用图标而不是文字按钮 —— 这两个动作低频，文字会抢走列表的注意力。
      */}
      <div className="dg-manage-head">
        <div className="dg-set-title">订阅源</div>
        <div className="dg-manage-tools">
          <button
            type="button"
            className="dg-icon-btn"
            title="测试全部连通性"
            aria-label="测试订阅源连通性"
            data-busy={probing ? "1" : "0"}
            disabled={probing}
            onClick={testAll}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              {/* 信号格：从低到高，直观表达"能不能通" */}
              <path d="M3 12.5v-2" />
              <path d="M6.5 12.5v-4" />
              <path d="M10 12.5v-6.5" />
              <path d="M13.5 12.5v-9" />
            </svg>
          </button>
          <button
            type="button"
            className="dg-icon-btn"
            title="导入 OPML"
            aria-label="导入订阅源"
            onClick={() => fileRef.current?.click()}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 2v8m0 0 3-3m-3 3L5 7" />
              <path d="M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2" />
            </svg>
          </button>
          <button
            type="button"
            className="dg-icon-btn"
            title="导出 OPML"
            aria-label="导出订阅源"
            onClick={onExport}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 10V2m0 0 3 3M8 2 5 5" />
              <path d="M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2" />
            </svg>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".opml,.xml,text/xml,application/xml"
            className="dg-hidden-file"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              // 清空 value，这样连续选同一个文件也能再次触发
              event.target.value = "";
              if (!file) return;
              const xml = await file.text();
              onImport(xml);
            }}
          />
        </div>
      </div>

      <form
        className="dg-manage-add"
        onSubmit={(event) => {
          event.preventDefault();
          const value = draft.trim();
          if (!value) return;
          onAdd(value);
          setDraft("");
        }}
      >
        <input
          className="dg-manage-input"
          value={draft}
          placeholder="粘贴 RSS 地址，回车添加"
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="dg-manage-btn">
          添加
        </button>
      </form>

      {rows.length === 0 ? (
        <ul className="dg-manage-list">
          <li className="dg-empty">还没有订阅源</li>
        </ul>
      ) : (
        <ul className="dg-manage-list">
          {rows.map((row) => (
            <SourceRow
              key={row.id}
              row={row}
              status={probe[row.id]}
              current={row.id === current}
              onSelect={() => onSelect(row.id)}
              onRemove={() => onRemove(row.id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * 一行：可能是分组标题，也可能是单个源。
 *
 * 点击选中 —— 选中的那个源就是小窗里显示的内容。
 * 分组本身没有 url，点它只是选中组内第一个源（等价于点它的第一个子项）。
 *
 * 之前整行用 dnd-kit 做拖拽，代价是行被挂上 role="button" 和 tabindex，
 * 变成可聚焦按钮，行内文字选不中，而且拖动和 hover 反馈容易互相干扰。
 * 改成点击后这些副作用都没了。
 */
function SourceRow({ row, current, onSelect, onRemove, status }) {
  const group = isGroup(row.node);
  // 分组点自己等于点它的第一个子源，所以分组没有"选中"态
  const selectable = !group;
  const Tag = selectable ? "button" : "div";

  return (
    <li
      className="dg-manage-item"
      data-group={group ? "1" : "0"}
      data-depth={row.depth}
      data-current={current ? "1" : "0"}
      data-selectable={selectable ? "1" : "0"}
      data-probe={status ?? "idle"}
    >
      <Tag
        type={selectable ? "button" : undefined}
        className="dg-manage-hit"
        onClick={selectable ? onSelect : undefined}
        aria-current={current ? "true" : undefined}
      >
        <div className="dg-manage-text">
          <div className="dg-manage-title">
            <span className="dg-truncate">{row.node.title}</span>
            {group && <span className="dg-manage-count">{row.node.children.length}</span>}
            {current && <span className="dg-manage-badge">当前</span>}
          </div>
          <div className="dg-manage-url dg-truncate">{group ? "分组" : row.node.url}</div>
        </div>
        {/*
          连通性状态点。只在测过之后才出现，没测过就不占位 ——
          满屏灰点会让人以为是错误状态。
        */}
        {status && !group && (
          <span
            className="dg-probe-dot"
            data-state={status}
            aria-label={{ pending: "测试中", ok: "可连通", fail: "连不上" }[status]}
            title={{ pending: "测试中…", ok: "可连通", fail: "连不上" }[status]}
          />
        )}
      </Tag>

      <div className="dg-manage-ops">
        <button
          type="button"
          className="dg-manage-del"
          aria-label={`删除 ${row.node.title}`}
          title="删除"
          onClick={onRemove}
        >
          删除
        </button>
      </div>
    </li>
  );
}

/**
 * 统计。
 *
 * 上面是四块固定指标，下面按创建日期分组折叠。
 *
 * 折叠用原生 <details>：键盘、读屏、页面内查找定位全都免费。
 * 没用宿主的 DisclosureRow —— 那个包是 431KB 单文件，
 * 依赖 clsx / katex / shiki 一整套，只为一个折叠行引进来不划算。
 */
function StatsPanel({ todos }) {
  const s = useMemo(() => summarize(todos), [todos]);
  const groups = useMemo(() => groupByDay(todos), [todos]);

  // 月份看板：默认停在当前月，可以往回翻
  const [view, setView] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const cells = useMemo(() => monthGrid(todos, view.year, view.month), [todos, view.year, view.month]);
  const ms = useMemo(() => monthStat(todos, view.year, view.month), [todos, view.year, view.month]);

  return (
    <div className="dg-stats">
      {/* 上方：固定指标块 */}
      <div className="dg-stat-cards">
        <Card label="全部" value={s.total} />
        <Card label="已完成" value={s.done} />
        <Card label="待办" value={s.open} />
        <Card label="完成率" value={`${s.rate}%`} bar={s.rate} />
      </div>

      {/* 月份看板 */}
      <div className="dg-cal">
        <div className="dg-cal-head">
          <button
            type="button"
            className="dg-cal-nav"
            onClick={() => setView((v) => shiftMonth(v.year, v.month, -1))}
            aria-label="上个月"
            title="上个月"
          >
            <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M8.6 2.4 4 7l4.6 4.6" /></svg>
          </button>
          <span className="dg-cal-title">{monthLabel(view.year, view.month)}</span>
          <span className="dg-cal-sub">{ms.days} 天有记录</span>
          <button
            type="button"
            className="dg-cal-nav"
            onClick={() => setView((v) => shiftMonth(v.year, v.month, 1))}
            aria-label="下个月"
            title="下个月"
          >
            <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M5.4 2.4 10 7l-4.6 4.6" /></svg>
          </button>
        </div>

        <div className="dg-cal-week" aria-hidden="true">
          {["一", "二", "三", "四", "五", "六", "日"].map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>

        <div className="dg-cal-grid">
          {cells.map((cell) => (
            <div
              key={cell.key}
              className="dg-cal-cell"
              data-out={cell.inMonth ? "0" : "1"}
              data-today={cell.isToday ? "1" : "0"}
              data-has={cell.total > 0 ? "1" : "0"}
              data-full={cell.total > 0 && cell.done === cell.total ? "1" : "0"}
              title={cell.total > 0 ? `${cell.done}/${cell.total} 已完成` : ""}
            >
              <span className="dg-cal-day">{cell.day}</span>
              {cell.total > 0 && (
                // 有记录的天点一个小圆：完成度高就实心，否则空心
                <span className="dg-cal-dot" aria-hidden="true" />
              )}
            </div>
          ))}
        </div>
      </div>

      {/* 下方：按日期折叠。默认展开最近一天，其余收起 */}
      <div className="dg-stat-days">
        {groups.length === 0 ? (
          <div className="dg-fold-empty">还没有待办</div>
        ) : (
          groups.map((group, index) => {
            const stat = groupStat(group.todos);
            return (
              <details key={group.key} className="dg-fold" open={index === 0}>
                <summary className="dg-fold-sum">
                  <span className="dg-fold-title">{group.label}</span>
                  <span className="dg-fold-hint">
                    {stat.done}/{stat.total}
                  </span>
                </summary>
                <div className="dg-fold-body">
                  <ul className="dg-stat-list">
                    {group.todos.map((todo) => (
                      <li
                        key={todo.id}
                        data-done={todo.done ? "1" : "0"}
                        className="dg-stat-item"
                      >
                        <span className="dg-stat-dot" aria-hidden="true" />
                        <span className="dg-stat-text">{todo.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </details>
            );
          })
        )}
      </div>
    </div>
  );
}

/** 顶部指标块：数字 + 标签，完成率额外带一条细进度条 */
function Card({ label, value, bar }) {
  return (
    <div className="dg-card">
      <div className="dg-card-num">{value}</div>
      <div className="dg-card-label">{label}</div>
      {bar !== undefined && (
        <div className="dg-card-bar">
          <div className="dg-card-bar-fill" style={{ width: `${bar}%` }} />
        </div>
      )}
    </div>
  );
}

function Row({ label, desc, children }) {
  return (
    <div className="dg-set-row">
      <div className="dg-set-text">
        <div className="dg-set-title">{label}</div>
        {desc && <div className="dg-set-desc">{desc}</div>}
      </div>
      {children}
    </div>
  );
}
