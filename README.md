# 速记 glance

> 在 [DSH](https://github.com/deepseek-ai) 里按 `⌥V` 呼出的自包含小窗。待办 + RSS 阅读器，**也能被 agent 直接管理**。

<p align="center">
  <em>一个面板，两个模式。双击标题栏切换。</em>
</p>

---

## 它是什么

一个 DSH 插件，在 Web GUI 里挂一个浮窗：

- **待办模式**（默认）—— 按天浏览，统计面板，拖拽排序
- **订阅模式** —— RSS 阅读器，两级订阅源，正文净化
- **agent 双向联动** —— 模型通过 `glance_todo` / `glance_feeds` 工具读写同一份数据，改动实时推回界面

外观直接复用宿主的设计 token，所以它看起来是 Harness 的一部分，而不是贴在旁边的第三方挂件。

## 快速开始

```bash
git clone https://github.com/<you>/vimoe-glance
cd vimoe-glance
npm install
npm run build          # 产出 dist/client.js（单文件，JS + CSS 内联）
```

然后在你的 DSH profile patch 里插一条：

```yaml
# ~/.dsh/profiles/<profile>/cordis.patch.yml
- insert:
    - id: dsh-glance
      name: file:///绝对路径/vimoe-glance/index.js
```

重启 DSH（或让 patch 热加载生效），页面刷新后按 `⌥V`。

> **开发时**：`npm run dev` 是 `vite build --watch`，改前端会自动重建
> `dist/client.js`，但**没有 HMR** —— 重建后需要手动刷新浏览器。
> 这条注入通道只认单文件产物，接不了 Vite 的 dev server。

## 两个模式

### 待办

按天浏览 —— 标题栏中间的日期可以点回今天，两侧箭头翻页（悬停才浮现）。
新建的待办归到当前查看的那天，所以翻到历史某天点 `+`，它就在那一天。

统计面板分两块：上面四个指标块，下面按日期折叠的历史。

### 订阅

两级订阅源（分组 + 叶子）。添加时按域名自动归组，支持 OPML 导入导出、
连通性测试（三个点分别表示 DNS / HTTP / 解析是否通过）。

正文抓取走宿主而不是浏览器 —— 大部分 feed 没有 `Access-Control-Allow-Origin`。

## 给 agent 用

两个工具，注册在 DSH 的 `ctx.tools` 上：

```js
glance_todo    list / add / complete / uncomplete / update / delete / clear_done
glance_feeds   list / add / remove / rename / import / export
```

`add` 支持指定日期：

| 写法 | 解析成 |
|---|---|
| `今天` `明天` `后天` `昨天` `前天` | 相对日 |
| `+3` `3天后` `2天前` | 天数偏移 |
| `周三` `下周一` `礼拜三` | 未来最近的那个周几 |
| `2026-12-05` `12-05` | 绝对日期（省略年份且已过 → 顺延明年） |

所以「明天提醒我交电费」这样的请求能直接落地到那一天。日期解析失败会明确报错，
不会静默建成今天 —— 那比直接失败糟糕得多。

## 架构

### 进程与边界

```
┌─────────────────────────┐         ┌──────────────────────────┐
│  浏览器（Harness Web）   │         │  宿主进程（Node）          │
│                         │         │                          │
│  dist/client.js         │  GET    │  index.js                │
│   └ React 小窗          │ ──────▶ │   ├ /dsh-glance/client.js│
│                         │  POST   │   ├ /dsh-glance/state    │
│  localStorage           │ ──────▶ │   ├ /dsh-glance/feed     │
│   └ 外观 / 几何偏好      │  SSE    │   └ /dsh-glance/stream   │
│                         │ ◀────── │                          │
└─────────────────────────┘         │  src/host/store.js       │
                                    │   └ todos.json           │
                                    │  src/host/tools.js       │
                                    │   └ glance_todo          │
                                    │  src/host/feedTools.js   │
                                    │   └ glance_feeds         │
                                    └──────────┬───────────────┘
                                               │ 读写同一份
                                        ┌──────▼───────┐
                                        │ agent（模型） │
                                        └──────────────┘
```

三条设计决定：

- **待办与订阅源都放宿主** —— agent 跑在宿主进程，只有把真相放在它够得着的地方，
  双向联动才成立。浏览器只是它的镜像。
- **抓取 RSS 必须过宿主** —— 浏览器直接 fetch 外部 feed 会被 CORS 拦。
- **外观偏好留 localStorage** —— 只有浏览器关心它，宿主没必要知道。

### 目录

```
index.js              宿主插件：注入 <script>、四条路由、注册 agent 工具
src/host/             只在宿主跑的代码（不进前端产物）
  ├── store.js        原子写 + 目录监听 + 变更广播
  ├── tools.js        glance_todo 工具定义
  ├── feedTools.js    glance_feeds 工具定义
  └── dates.js        日期解析（纯函数，可单独测）
src/                  前端源码（React 18 + Vite）
  ├── components/     Panel 组装 / PanelHead 标题栏 / Todos 列表
  │                   Sites 订阅 / Sheet 设置 / Select 下拉 / Fish 加载态
  ├── hooks/          useDragResize 拖动缩放 / useScrollFade 渐隐
  │                   useFeed 抓取与解析
  ├── lib/            todos 数据 / sync 与宿主同步 / tree 订阅源树
  │                   feed 解析 / rich 正文净化 / opml 导入导出
  │                   stats 统计 / geometry 纯几何 / prefs 外观预设
  ├── theme/          从宿主提来的设计 token
  └── styles.css      全部样式收在 .dg-* 下
        ↓ npm run build
dist/client.js        单文件产物（JS + CSS 内联），由 index.js 原样返回
```

### 数据流：一次勾选

```
用户点勾
   │
   ├─▶ Todos 组件 onChange（乐观更新，界面立刻响应）
   │
   ├─▶ Panel 的推送 effect（120ms 内合并，避免连点写盘）
   │      POST /dsh-glance/state { todos, sources, removed }
   │
   ├─▶ 宿主 store.update()（串行队列 + 原子写 + revision 递增）
   │
   └─▶ 广播 SSE，所有开着的面板收到新状态
          │
          └─▶ 内容比对，一致就停 —— 回环到此为止
```

### 为什么前端产物是单文件

Vite 配了 `inlineDynamicImports` + `cssCodeSplit: false`，把 JS 和 CSS 全塞进一个
`client.js`，宿主路由原样返回。

这不是为了好看，是因为注入的是**一段 `<script>` 标签**。多文件意味着多一次请求，
多一次请求意味着多一个能失败的环节 —— 而且样式表如果单独走 `<link>`，会在
JS 执行前闪一下无样式内容。

### 删除为什么需要 `removed` 字段

宿主合并时有一条规则：前端没发的条目，如果是宿主独有的，就保留（agent 刚建的
不能被抹掉）。但这条规则分不清两种情况：

```
宿主有、前端没发  →  是 agent 刚加的？还是用户刚删的？
```

两者数据形状完全一样，一律当成「新增」补回来 —— 表现就是**点了 × 待办又活过来**。

所以推送时带上 `removed: [...]`：上次对齐的 id 集合减去这次的，就是本次删除的。
宿主据此丢弃，其余照旧保留 agent 的新条目。

### 实时同步为什么用 SSE 不是 WebSocket

只需要服务端单向推。SSE 是普通 HTTP，不需要 `registerUpgrade`、不用担心握手、
断线浏览器自己重连。这个场景里 WebSocket 的额外能力用不上。

## 文档

- **[设计细节](docs/design.md)** —— 界面、交互、渲染层的具体做法。保留了当时的
  判断依据，包括被否掉的方案和否掉的理由。
- **[踩过的坑](docs/pitfalls.md)** —— 真实遇到过、花时间定位过的问题。每条都注明
  现象、根因和修法。

## 测试

```bash
node test.mjs        # 354 项，纯断言，无依赖
```

覆盖 OPML 解析、日期解析（跨月跨年/闰年/非法日期）、按天分组、宿主存储、
两个 agent 工具、以及一批渲染契约（比如 `render` 必须返回数组 —— 宿主会调
`content.some(...)`，返回字符串就炸）。

几何计算（拖动缩放、滚动渐隐）刻意抽成纯函数，就是为了能这样直接测。

## 已知边界

- **面板 UI 只在 DSH 里能用。** 它依赖 `webserver/index-inject` 把脚本注进 DSH 的
  页面，别的 agent 客户端没有这个机制。
- **agent 工具也是 DSH 专属**，注册在 `ctx.tools` 上。想给 Codex 之类用，得包一层
  MCP server —— 业务逻辑已经集中在 `src/host/`，那部分不需要改。
- 订阅源正文是白名单净化，极端嵌套的 HTML 可能显示不完整。
- 时间戳按本地时区算，跨时区同步会有偏差。

## License

MIT
