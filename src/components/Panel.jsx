import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanelHead } from "./PanelHead";
import { Sheet } from "./Sheet";
import { Sites } from "./Sites";
import { Todos } from "./Todos";
import { useDragResize } from "../hooks/useDragResize";
import { useRefreshFade, useScrollFade } from "../hooks/useScrollFade";
import { loadPrefs, savePrefs } from "../lib/prefs";
import { dayStart, loadData, newId, saveData, shiftDay, todayStart, todosOnDay } from "../lib/todos";
import { fetchTodos, pushTodos, subscribeTodos } from "../lib/sync";
import { addSourceAuto, firstLeaf, firstLeafById, mergeImported, removeSourceFrom } from "../lib/tree";
import { buildOpml, parseOpml } from "../lib/opml";

const DEFAULT_GEO = { left: null, top: null, width: 420, height: 520 };
const RESIZE_DIRS = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

/**
 * 小窗本体。
 *
 * 这里只做组装和全局交互（快捷键、点外部关闭），
 * 拖动/缩放、滚动渐隐、标题栏都拆到各自的模块里。
 */
/** 两份待办在界面上是否等价。只比会渲染的三个字段，不看时间戳。 */
function sameTodos(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].id !== b[i]?.id || a[i].text !== b[i]?.text || a[i].done !== b[i]?.done) return false;
  }
  return true;
}

/** 两份订阅源树是否等价。比 id / title / url / children，够用。 */
function sameSources(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (x.id !== y?.id || x.title !== y.title || x.url !== y.url) return false;
    const cx = Array.isArray(x.children) ? x.children : null;
    const cy = Array.isArray(y.children) ? y.children : null;
    if ((cx === null) !== (cy === null)) return false;
    if (cx && !sameSources(cx, cy)) return false;
  }
  return true;
}

export function Panel() {
  const [open, setOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  // 默认落在任务统计：那是打开设置最先想看的
  const [section, setSection] = useState("stats");
  // 默认待办：这是每天打开小窗的主要理由
  const [mode, setMode] = useState("todo");
  // 正在阅读的条目。放在这里是因为标题栏的 logo 要据此决定
  // 点击是"返回列表"还是"关闭面板"。
  const [openItem, setOpenItem] = useState(null);
  const [data, setData] = useState(() => loadData());
  /*
    上次与宿主对齐时的快照。用来判断「这次 data 变化是不是服务端回声」——
    比一个布尔标记可靠：布尔标记在「推送到达」和「用户本地又改了一下」
    挨得很近时会把用户那次改动当成回声吞掉。
  */
  const lastSyncedRef = useRef(null);
  const [prefs, setPrefs] = useState(() => loadPrefs());

  /*
    当前正在看哪一天（当天零点的时间戳）。默认今天。

    不持久化：这是"临时看一眼"，不是偏好设置。重开面板回到今天
    才是对的 —— 记住上次翻到三天前，下次打开会以为待办丢了。

    也不写回 data：列表按它筛选，但数据本身还留着全部日期。
  */
  const [day, setDay] = useState(() => todayStart());

  const { geo, rootRef, startDrag, startResize } = useDragResize(DEFAULT_GEO);
  const { fade, onScroll, setFade } = useScrollFade();
  const bodyRef = useRef(null);

  useEffect(() => savePrefs(prefs), [prefs]);
  useEffect(() => saveData(data), [data]);

  /*
    待办的真相在宿主侧（agent 要读写同一份），所以打开面板时拉一次。
    拉不到就继续用 localStorage 那份 —— 宿主没挂上时界面照常能用。
    拉到了才覆盖，并且不写回 localStorage（那里只是离线副本）。
  */
  /*
    每次打开都拉一次全量。

    原来这里有个 syncedRef 守卫，只在第一次打开时拉 —— 结果是：
    面板关着的时候 agent 加了待办，重新打开却看不到，因为那次拉取
    早就发生过了。而关闭期间 SSE 也是断的（没必要占长连接），
    所以那段时间的改动会整个丢掉。
    打开就对齐一次，成本只是一次几百字节的 GET。
  */
  // 推送是否就绪 —— 首次对齐前不推，避免把 localStorage 里的旧值覆盖宿主
  const syncedRef = useRef(false);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    fetchTodos().then((payload) => {
      if (!alive || !payload) return;
      // 标记"推送就绪"：首次对齐之前 data 还是 localStorage 里的旧值，
      // 这时推上去会覆盖宿主
      syncedRef.current = true;
      setData((prev) => {
        const next = {
          ...prev,
          todos: payload.todos,
          /*
            宿主说什么就是什么，包括"空"。

            原来这里是"宿主为空就保留本地那份"，担心首次打开时宿主还没
            数据。但那样会有一个说不清的状态：用户用工具清空了订阅源，
            界面却还显示旧的，一刷新又推回宿主，删不干净。
            现在宿主永远是权威，本地只是它的镜像。
          */
          sources: payload.sources ?? [],
          activeSourceId: payload.activeSourceId ?? null,
        };
        // 记下基线：刚拉完的状态不该立刻再推回去
        lastSyncedRef.current = next;
        return next;
      });
    });
    return () => {
      alive = false;
    };
  }, [open]);

  /*
    订阅宿主推送。agent 改了 todos（比如它自己建了一条），
    这里立刻收到，不用重开面板。

    只在面板开着时订阅：收起来就没必要占着一条长连接。
    收到之后直接采用 —— 这是宿主已经落盘的事实，比本地状态可信。
  */
  useEffect(() => {
    if (!open) return;
    const stop = subscribeTodos((payload) => {
      setData((prev) => {
        const todos = payload.todos;
        const sources = payload.sources ?? [];
        if (sameTodos(prev.todos, todos) && sameSources(prev.sources, sources)) return prev;
        const next = { ...prev, todos, sources, activeSourceId: payload.activeSourceId ?? prev.activeSourceId };
        // 记下这是服务端给的状态：推送 effect 看到 data 与它一致就知道
        // 不必再推回去，回环到此为止
        lastSyncedRef.current = next;
        return next;
      });
    });
    return stop;
  }, [open]);

  /*
    任何改动都推给宿主。放在 effect 里跟着 data 走，
    而不是在每个 setData 前面手动调 —— 后者一定会漏。
    推送失败什么也不做：本地状态已经是新的，界面不会回退。
  */
  const pushTimer = useRef(null);
  useEffect(() => {
    if (!syncedRef.current) return;

    // 当前状态和上次对齐时的一样 —— 这是服务端回声，不用推回去。
    // 用「内容比对」而不是「布尔标记」：标记在推送与本地编辑挨得很近时
    // 会把用户那次改动当成回声吞掉，那样界面明明改了却没存下来。
    const last = lastSyncedRef.current;
    if (last && sameTodos(last.todos, data.todos) && sameSources(last.sources, data.sources)) return;

    // 合并 120ms 内的连续改动（比如连点几下勾选），减少写盘次数
    clearTimeout(pushTimer.current);
    pushTimer.current = setTimeout(() => {
      /*
        把"删掉了哪些"明确告诉宿主。

        原来只发剩下的 todos，让宿主用"宿主里有、你没发"来判断删除 ——
        但同样的形状也可能是 agent 刚建的条目，宿主分不清，只能一律
        当成"新增"补回来，结果就是用户删掉的待办又活过来。

        基线就是上次对齐时那份：它里面有、现在没有的 id，就是这次删的。
      */
      const baseIds = new Set((last?.todos ?? []).map((t) => t.id));
      const nowIds = new Set(data.todos.map((t) => t.id));
      const removed = [...baseIds].filter((id) => !nowIds.has(id));
      pushTodos(data.todos, { sources: data.sources, activeSourceId: data.activeSourceId, removed }).then((payload) => {
        // 宿主可能合并进了 agent 新加的条目，采用它的结果
        if (!payload) return;
        setData((prev) => {
          const sources = payload.sources ?? [];
          if (sameTodos(prev.todos, payload.todos) && sameSources(prev.sources, sources)) {
            lastSyncedRef.current = prev;
            return prev;
          }
          const next = { ...prev, todos: payload.todos, sources, activeSourceId: payload.activeSourceId ?? prev.activeSourceId };
          lastSyncedRef.current = next;
          return next;
        });
      });
    }, 120);
    return () => clearTimeout(pushTimer.current);
  }, [data.todos, data.sources, data.activeSourceId]);

  /*
    当前该显示哪个源。
    存的是 id，但那个源随时可能被删掉，所以每次都核对：
    id 还在就用它，不在（或者从没选过）就回落到第一个叶子。

    回落结果不写回存储 —— 否则"没选过"会立刻变成"选过第一个"，
    以后调整顺序时也不会跟着走。
  */
  /*
    当天视图。包一层 data 形状，让 Todos 不用知道"按天筛选"这件事 ——
    它的 onChange 仍然回传整份数据，改动照常落到全量上。
  */
  const dayView = useMemo(
    () => ({ ...data, todos: todosOnDay(data.todos, day) }),
    [data, day],
  );

  /*
    把「当天视图」上的改动合并回全量。

    Todos 的 onChange 回传的是它拿到的那份 data（即 dayView），
    里面只有当天那几条。直接 setData 会抹掉别的日期，所以三条规则：

      1. 不属于这天的待办 —— 原样留着，一条不动。
      2. 属于这天的待办 —— 全丢，改用视图回传的那一组
         （删除、改名、排序、勾选都体现在这一组里）。
      3. 视图里新出现的（原有集合里没有）—— 把 createdAt 落到这天，
         否则正在看历史某天时点 +，新条目会因为"创建于今天"
         跑到今天那一页去，当前页反而看不到。
  */
  const onDayChange = useCallback(
    (nextView) => {
      const nextDay = Array.isArray(nextView?.todos) ? nextView.todos : [];
      setData((prev) => {
        const inDay = (t) => typeof t.createdAt === "number" && t.createdAt > 0 && dayStart(t.createdAt) === day;
        // 不属于这天的，原样保留
        const keep = prev.todos.filter((t) => !inDay(t));

        /*
          新条目的判定要看 id，不能看 createdAt ——
          Todos 新建时用 Date.now()，在当前天是今天、翻到 27 日时就是 30 日，
          按 createdAt 判断会认为"它属于别的天"，于是不归类到当前视图。
          原本就在这天的（id 对得上）才保留原时间戳。
        */
        // 原本属于这天（含刚建的、createdAt 恰好就是这天的）保留原时间戳
        const stayIds = new Set(prev.todos.filter(inDay).map((x) => x.id));
        const stamped = nextDay.map((t) => (inDay(t) || stayIds.has(t.id) ? t : { ...t, createdAt: day }));

        // 同 id 不该同时出现在两边（keep 已排除这天的），过滤只是兜底
        const keptIds = new Set(keep.map((k) => k.id));
        return { ...prev, todos: [...keep, ...stamped.filter((t) => !keptIds.has(t.id))] };
      });
    },
    [day],
  );

  const activeSourceId = useMemo(() => {
    const picked = firstLeafById(data.sources, data.activeSourceId);
    if (picked) return picked.id;
    return firstLeaf(data.sources)?.id ?? null;
  }, [data.activeSourceId, data.sources]);
  useRefreshFade(setFade, bodyRef, [fade, data, mode]);

  // —— 呼出/收起：⌥V 或 Ctrl+Alt+V ——
  useEffect(() => {
    const onKey = (event) => {
      const isV = event.code === "KeyV" || event.key === "v" || event.key === "V";
      if (!isV || !(event.altKey || (event.ctrlKey && event.altKey))) return;
      event.preventDefault();
      setOpen((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // —— Esc / 点面板外关闭 ——
  useEffect(() => {
    if (!open) return;
    const onKey = (event) => {
      if (event.key !== "Escape" || sheetOpen) return;
      // 输入框里的 Esc 归组件自己处理
      const tag = event.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      event.preventDefault();
      // 详情里 Esc 先退回列表，跟 logo 的行为一致
      if (openItem) {
        setOpenItem(null);
        return;
      }
      setOpen(false);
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
  }, [open, sheetOpen, openItem, rootRef]);

  const addSource = useCallback((url) => {
    const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    // 标题优先用路径末段（有信息量），否则退回域名。
    // 只用域名的话，同一个站加两个源会出现两个一模一样的标题，分不清谁是谁。
    let title;
    try {
      const parsed = new URL(normalized);
      const seg = parsed.pathname.split("/").filter(Boolean).pop() ?? "";
      const name = seg.replace(/\.(xml|rss|atom|json)$/i, "").replace(/[-_]+/g, " ").trim();
      title = name || parsed.hostname.replace(/^www\./i, "");
    } catch {
      title = normalized;
    }
    setData((prev) => ({
      ...prev,
      sources: addSourceAuto(prev.sources, { id: newId(), url: normalized, title }, newId),
    }));
  }, []);

  const removeSource = useCallback((id) => {
    setData((prev) => ({ ...prev, sources: removeSourceFrom(prev.sources, id) }));
  }, []);

  /** 拖拽结束后整棵树替换成新顺序。 */
  /*
    导入 OPML：解析后并入现有列表。
    去重、保留导入方的分组、同名分组合并 —— 细节都在 mergeImported 里。
    解析出错或没有可用条目就什么都不做，不弹窗打断。
  */
  const importSources = useCallback((xml) => {
    let parsed;
    try {
      parsed = parseOpml(xml);
    } catch {
      return;
    }
    if (!parsed.length) return;
    setData((prev) => ({
      ...prev,
      sources: mergeImported(prev.sources, parsed, newId),
    }));
  }, []);

  /* 导出 OPML：生成文件并触发下载。文件名带日期，多次导出不会互相覆盖。 */
  const exportSources = useCallback(() => {
    const today = new Date();
    const stamp = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("");
    const blob = new Blob([buildOpml(data.sources)], { type: "text/xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `glance-feeds-${stamp}.opml`;
    link.click();
    // 立刻撤销会让某些浏览器来不及读，挪到下一个任务
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }, [data.sources]);

  // 点哪个源就显示哪个。存 id 而不是下标 —— 数组会变，id 不会。
  const selectSource = useCallback((id) => {
    setData((prev) => ({ ...prev, activeSourceId: id }));
  }, []);

  return (
    <div
      className="dg-root"
      data-theme={prefs.theme}
      data-font={prefs.font}
      data-radius={prefs.radius}
      data-density={prefs.density}
    >
      <button type="button" className="dg-dot" aria-label="速记" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {/* 收起态：一个大写 D，单独一个字母在圆形里更稳 */}
        <span className="dg-logo" data-form="dot" aria-hidden="true">
          D
        </span>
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
          <PanelHead
            mode={mode}
            day={day}
            onShiftDay={(delta) => setDay((d) => shiftDay(d, delta))}
            onToday={() => setDay(todayStart())}
            onPointerDown={startDrag}
            reading={Boolean(openItem)}
            onClose={() => {
              // 在详情里点 logo 是"返回列表"，不是关掉整个面板 ——
              // 读到一半误触就退出窗口太粗暴了。
              if (openItem) {
                setOpenItem(null);
                return;
              }
              setOpen(false);
            }}
            onToggleMode={() => setMode((m) => (m === "todo" ? "sites" : "todo"))}
            onOpenSettings={() => setSheetOpen(true)}
          />

          {/*
            待办：滚动在列表内部，输入条是固定页脚。
            订阅：整块滚动。所以两条分支的滚动容器不一样。
          */}
          <div
            className={`dg-scroll${mode === "todo" ? " dg-scroll-flat" : ""}`}
            data-top={fade.top ? "1" : "0"}
            data-bottom={fade.bottom ? "1" : "0"}
          >
            {mode === "todo" ? (
              <Todos
                // 只把当天的给列表；data 本身不动，统计和同步仍用全量
                data={dayView}
                onChange={onDayChange}
                onScrollState={setFade}
                day={day}
              />
            ) : (
              <div className="dg-body dg-body-frame" ref={bodyRef} onScroll={onScroll}>
                <Sites data={data} activeId={activeSourceId} openItem={openItem} onOpenItem={setOpenItem} />
              </div>
            )}
          </div>

          {RESIZE_DIRS.map((dir) => (
            <div key={dir} className={`dg-grip dg-grip-${dir}`} onPointerDown={(event) => startResize(event, dir)} />
          ))}
        </div>
      )}

      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        section={section}
        onSection={setSection}
        prefs={prefs}
        onPref={(key, value) => setPrefs((prev) => ({ ...prev, [key]: value }))}
        sources={data.sources}
        todos={data.todos}
        current={activeSourceId}
        onAddSource={addSource}
        onRemoveSource={removeSource}
        onImportSources={importSources}
        onExportSources={exportSources}
        onSelectSource={selectSource}
      />
    </div>
  );
}
