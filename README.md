# 速记

在 DSH 里按 `⌥V` 呼出的自包含小窗。默认是 **Todo**，双击标题栏切到**订阅**（网站浏览，未完成）。

外观直接使用 Harness 的设计系统（token 拷贝过来，见下文），所以跟宿主是一致的。

## 架构

### 一句话

一个宿主侧插件（Node）+ 一个单文件前端（React），中间靠四条 HTTP 路由
（产物、状态、抓取、推送）通信；todo 的真相存在宿主，订阅源存在浏览器。

### 进程与边界

```
┌─────────────────────────┐         ┌──────────────────────────┐
│  浏览器（Harness Web）   │         │  宿主进程（Node）          │
│                         │         │                          │
│  dist/client.js         │  GET    │  index.js                │
│   └ React 小窗          │ ──────▶ │   ├ /dsh-glance/client.js│
│                         │  POST   │   ├ /dsh-glance/state    │
│  localStorage           │ ──────▶ │   ├ /dsh-glance/feed     │
│   └ 订阅源 / 外观 / 几何  │  SSE    │   └ /dsh-glance/stream   │
│                         │ ◀────── │                          │
└─────────────────────────┘         │  src/host/store.js       │
                                    │   └ todos.json           │
                                    │  src/host/tools.js       │
                                    │   └ glance_todo 工具     │
                                    └──────────┬───────────────┘
                                               │ 读写同一份
                                        ┌──────▼───────┐
                                        │ agent（模型） │
                                        └──────────────┘
```

**为什么这样分**：

- **todo 放宿主** —— agent 跑在宿主进程，只有把真相放在它够得着的地方，
  双向联动才成立。放浏览器就永远只能单向。
- **订阅源放浏览器** —— 只有浏览器关心它，宿主没必要知道。
- **抓取 RSS 必须过宿主** —— 浏览器直接 fetch 外部 feed 会被 CORS 拦
  （V2EX、阮一峰都没有 `Access-Control-Allow-Origin`）。

### 目录

```
index.js              宿主插件：注入 <script>、四条路由、注册 agent 工具
src/host/             只在宿主跑的代码（不进前端产物）
  ├── store.js        原子写 + 目录监听 + 变更广播
  └── tools.js        glance_todo 工具定义
src/                  前端源码（React 18 + Vite）
  ├── components/     Panel 组装 / PanelHead 标题栏 / Todos 列表
  │                   Sites 订阅 / Sheet 设置 / Select 下拉 / Fish 加载态
  ├── hooks/          useDragResize 拖动缩放 / useScrollFade 渐隐
  │                   useFeed 抓取与解析
  ├── lib/            todos 本地副本 / sync 与宿主同步 / tree 订阅源树
  │                   feed 解析 / rich 正文净化 / opml 导入导出
  │                   stats 统计 / geometry 纯几何 / prefs 外观预设
  ├── theme/          从宿主提来的设计 token
  └── styles.css      全部样式收在 .dg-* 下
        ↓ npm run build
dist/client.js        单文件产物（JS + CSS 内联），由 index.js 原样返回
```

### 数据流：一次勾选

以「用户点了某条待办的勾」为例，走完整条链：

```
1. React setData          → 本地状态立刻变（界面不等网络）
2. 120ms 防抖后 POST      → /dsh-glance/state
3. store.update()         → 串行队列里读盘 → 按 id 合并 → 原子写
4. 写盘成功才 notify()     → 订阅者收到新状态
5. SSE data: {...}        → 所有已打开的面板
6. 面板 setData           → remoteRef 标记，不再推回去（打断回环）
```

关键点：**界面不等网络**。第 1 步是乐观更新，第 2 步失败也只是不落盘，
界面不会退回旧值。

### 构建：为什么是单文件

宿主只有「插一个 `<script src>`」这一条注入通道，不能有额外的 JS/CSS 请求。
所以 `vite.config.js` 里有个 `singleFile()` 插件，在 `generateBundle` 阶段
把所有 chunk 和 CSS 拼成一个 IIFE，CSS 转成 `<style id="__dg_style">` 内联。

产物约 282 KB（gzip 后约 84 KB），一次加载，没有后续请求。

### 验证策略

三层，各自能抓到不同的问题：

| 层 | 手段 | 抓什么 |
|---|---|---|
| 单元 | `node test.mjs`（248 项） | 纯函数逻辑、解析、边界 |
| 链路 | 直接 import 工具模块跑 | 返回值形状、schema、深冻结 |
| 端到端 | CDP 驱动真实 Chrome | 布局对齐、实时性、真实网络 |

**只有端到端能抓到的**才是最容易漏的：client padding 是否真的对齐、
SSE 是否真的到达、工具在宿主管线里会不会炸。上面记的几个 bug
（`content.some`、POST 被 405、跨进程推送）都是端到端才暴露的。

### 按天浏览

标题两侧是左右箭头：往前/往后一天，列表只显示那一天创建的待办。
日期本身是按钮，点一下回到今天。

默认停在今天，**不持久化**。也不是偏好 —— 记住上次翻到三天前，
下次打开会以为待办丢了。

几个边界：

- **标题一律显示具体日期**（「11月27日 周五」），不用「今天 / 昨天」。
  相对说法要用户在脑子里换算，连翻几下之后对照关系就断了。
  不是今年的补上年份，否则「5月3日」和去年那天长得一样。
- **箭头平时不显示**，鼠标进到标题栏才淡入。它们是低频操作
  （多数时候只看今天），常驻会让「Do · 日期 · 设置」变成五样东西。
  用 `opacity` 而不是 `display`：display 会让中间的日期在悬停瞬间
  左右跳一下。`focus-within` 让键盘用户也能看到；
  `@media (hover: none)` 下常显，触摸设备没有悬停。
- **没有 `createdAt` 的老数据不归任何一天**。不给它编一个日期，
  也不要假装它是今天建的；它仍然在统计的「更早」组里。
- **在历史某天新增，条目留在那天**。`Todos` 新建时用 `Date.now()`，
  如果不管，正在看 27 日时新加的一条会因为「创建于今天」而跑到今天
  那一页，当前页反而看不见 —— 所以要按 id 判断它是不是原本就在
  这一天，新出现的把 `createdAt` 落到当前天。
- **改动合并回全量时不碰别的日期**。`Todos` 的 `onChange` 回传的是
  它拿到的那份数据（只有当天），直接 `setData` 会抹掉其余日期。
  `Panel.onDayChange` 按「属于这天 / 不属于这天」拆开再拼回去。

## Todo

一个列表，就四件事：

| 操作 | 方式 |
|---|---|
| 添加 | 底部输入框，回车 |
| 完成 | 点左边方框（已完成的留在原位并划掉，不会消失） |
| 编辑 | 双击文字，回车确认 / Esc 取消 |
| 删除 | 点行尾 ×，或选中后按 Delete |
| **排序** | 按住行内**任意位置**上下拖 |
| 选择 | ↑ ↓ 移动，E 编辑，Space 完成 |

筛选、分类、截止日期都去掉了 —— 一个 list 就够用，复杂的东西进设置。

### 拖动用 @dnd-kit

第一版是手写 pointer 逻辑：按坐标猜应该插到第几行。效果很差 ——
没有位移动画、没有其他行让位、拖动时也看不出会落到哪。改成
`@dnd-kit/core` + `@dnd-kit/sortable`：

```js
useSortable({ id: todo.id, disabled: editing })
```

- 整行铺 `listeners`，所以拖 item 任意位置都行；行首不需要额外的拖动手柄图标
- `verticalListSortingStrategy` 让其他行实时让位
- `transition` 提供 FLIP 位移动画
- `PointerSensor` 的 `activationConstraint.distance = 4`，
  避免点一下就变成拖动
- 勾选框/删除按钮/编辑框在 `onPointerDown` 里 `stopPropagation()`，
  否则拖拽监听会抢走点击
- 编辑时 `disabled: true`，否则选文字会变成拖行

高亮：`hover` 完全交给 CSS `:hover`，`cursor` 只留给键盘选中的行。

一开始 hover 也用 React state 记（`onMouseEnter` 写、`onMouseLeave` 清），
结果是最后一项的高亮经常消不掉 —— 鼠标快速划出列表或直接移出窗口时
`mouseleave` 不一定触发，state 就永远停在那一行。改成纯 CSS 后由浏览器维护，
不可能残留。

### 外观

- 标题栏显示今天的日期（`11月26日 周四`），不再是待办数量
- 圆角默认 20px（设置里可选 10 / 20 / 28）
- 阴影刻意做轻：宿主原生的 `elevation-prominent` 对这个小窗太重，
  换成 `0 0 0 0.5px rgba(0,0,0,.04), 0 4px 16px rgba(0,0,0,.08)`

### 布局

滚动只发生在 `.dg-todo-list` 内部，输入框是固定页脚 ——
外层 `.dg-scroll` 不再包住输入框（`.dg-scroll-flat`）。
否则列表一长，输入框会被推出可视区，想加任务还得先滚到底。

体积代价：200.7 KB → 246.9 KB（+46 KB，gzip 后 73.5 KB）。

数据存 `localStorage` 的 `__dg_data` 一个键，结构：

```js
{ schema: 2,
  todos: [{ id, text, done }],   // 数组顺序就是显示顺序
  sites: [{ id, url, title }] }
```

数组顺序即顺序 —— 没有 `order` 字段要维护，拖动就是 `splice`，不会有边界情况。

## 订阅（未完成）

界面上已有一块占位，**网站浏览还没接上**。原因是实测发现的路障：

| 站点 | iframe 嵌入结果 |
|---|---|
| github.com | `ERR_BLOCKED_BY_RESPONSE`（`X-Frame-Options: deny`）|
| news.ycombinator.com | `ERR_BLOCKED_BY_RESPONSE` |
| www.v2ex.com | `ERR_BLOCKED_BY_RESPONSE` |
| developer.mozilla.org | `ERR_BLOCKED_BY_RESPONSE`（CSP `frame-ancestors`）|
| twitter.com | `X-Frame-Options: SAMEORIGIN` |

10 个站点实测下来**没有一个能直接嵌入**。这是站点防点击劫持的标准做法，
浏览器在渲染层强制执行，JS 绕不过去。

Electron 侧的三条路也都被宿主堵死了：

| 途径 | 状态 |
|---|---|
| `<webview>` 标签 | `webviewTag: false`，且 `will-attach-webview` 被 `preventDefault()` |
| `window.open` | `setWindowOpenHandler(() => ({ action: "deny" }))` |
| 新建 `BrowserWindow` | 插件跑在渲染进程，`sandbox: true` + `nodeIntegration: false`，拿不到原生窗口 |

能开真实浏览器的 `WebContentsView` 在主进程，插件碰不到。

### 下一步可行方向

**代理**：宿主抓页面 → 剥掉 `X-Frame-Options` / CSP → 注入 `<base href>` → 回传。

`<base>` 是关键，实测有效：solidot 经代理后图片从 `0/0` 变成 `2/2`、
样式表从 0 个变成 3 个。但仍有三个绕不开的代价：

- **站内链接会失效**：页面里的相对路径不做重写，点进去 404
- **Cloudflare 站点过不去**：ruanyifeng / w3.org 返回「Just a moment...」
- **SPA 站点容易白屏**：依赖复杂 JS 的站点经代理后常常跑不起来

## 与 Harness 外观统一：拷贝设计系统

`src/theme/` 下的三个文件是**从宿主提取的副本**，不是引用。这样小窗离开宿主
也能正常显示（已验证：空白页上 token 依然生效）。

```bash
npm run sync-theme    # 宿主升级后重新对齐
```

提取逻辑在 `scripts/sync-theme.mjs`。踩过三个坑，都表现为
「规则存在、元素也匹配、但计算值是空的」：

1. **静态色板不在 alias token 那张表里**。`--dsw-alias-*` 的值引用
   `var(--dsw-static-*)`，而 `--dsw-static-*` 的定义在另一个 CSS 字符串里。
   只抄 alias 表 → 所有引用都解析成空。
2. **不能用裸名字定位**。锚定 `--dsw-static-neutral-bluish-1000` 会命中
   alias 表里的 `var(...)` 引用，必须锚定带冒号的 `...1000:`。
3. **有两个规则共用 `body` 选择器**。第一个是真的色板（73 个定义），
   第二个是空的。用 `.at(-1)` 会取到空的，必须按「正文里确实包含
   `--dsw-static-*: #hex`」来筛。

## 验证

```bash
node test.mjs        # 40 项：数据层 21 + 面板几何 19
```

### 为什么把几何抽成纯函数

拖动和缩放最容易出的 bug 是「边界算错」和「null 位置被写坏」：
初始状态用 `left: null` 表示贴右下角（CSS 的 `right/bottom` 定位），
一旦被换算成具体数字，窗口变化后就不再贴边了。

`src/lib/geometry.js` 里 `clampGeometry/moveBy/resizeBy` 全是纯函数，
视口尺寸作为参数传进来，所以能脱离浏览器直接断言 —— 19 项覆盖了
最小尺寸、视口限制、贴边 null 的保留、八向缩放各方向的边界行为。

浏览器侧用 CDP 驱动验证过（17 项）：界面打开、默认 todo、无筛选/分类/日期、
添加、勾选、勾选后不消失、双击编辑、拖动排序、删除、刷新保留、双击切模式、
暗色跟随，0 运行时异常。

### 手动装到真实 DSH 里

profile 的 `package.json` 必须带 `dsh.profile.bundles`，否则进程会静默挂住
（不监听端口、无日志）：

```json
{
  "dependencies": { "dsh-glance": "file:/path/to/vimoe-glance" },
  "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"] } }
}
```

`cordis.patch.yml` 用 `insert` 加条目（没有 `plugin` 这个字段）：

```yaml
- insert:
    - id: dsh-glance
      name: dsh-glance
```

注意 `file:` 依赖装的是**物理副本**，改完源码要 `pnpm install` 重新拷一次。

## 访问边界

`/dsh-glance/*` 只认：

- 回环 Host（`127.0.0.1` / `localhost` / `::1`），其余 403
- `sec-fetch-site` 不是 `cross-site` / `same-site`
- `Origin` 与 Host 同源
- 只允许 GET / HEAD

不依赖宿主的栅栏（新旧版本行为可能有差异），本地自校验，fail-closed。

## 订阅（RSS 阅读器）

小窗的「订阅」是一个 RSS 阅读器，不是网页浏览器。双击标题栏切换。

- **只显示设置里的第一个源**，没有页签、没有刷新按钮
- 条目列表 → 点开读全文 → 返回
- 订阅源的增删和顺序都在设置里，用上下箭头调整第一个是谁
- 默认预置 8 个源（其中一个 V2EX 分组，内含 10 个板块），实测可用
- 订阅源支持拖拽排序、分组、展开收起
- 正文保留排版：段落、标题、列表、引用、代码块、链接、图片、表格

### 为什么不嵌 iframe 了

早先版本用 iframe + 网页代理显示真实网站，能跑但代价大：要剥 `X-Frame-Options`、
注入 `<base>`、重写链接，还会被 Cloudflare 挡。而且 V2EX 的 feed **自带全文**，
根本不值得为此模拟一个浏览器。

改成一个抓取路由，只把 XML 拿回来，其余交给前端解析渲染。

### 抓取路由

```
GET /dsh-glance/feed?url=<encodeURIComponent>
```

只做三件事：解析地址 → 抓 XML → 原样返回。不解析、不改写。
限制：仅 http(s)、15s 超时、4MB 上限、最多 5 次重定向。

### 标题栏 logo 有两个身份

平时是「关闭」，在读某篇文章时变成「返回列表」（图标换成箭头，`aria-label` 也跟着变）。
读到一半误触就退出窗口太粗暴，所以详情里点它只退回列表 —— 连按两下才会关闭。

详情页**只有这一个返回入口**。正文上方原来还有个「返回」按钮，
logo 改完之后它是多余的，已经删掉（连同样式一起）。

Esc 的行为一致：详情里先退列表，再按才关窗口。

为此 `openItem` 状态提升到了 `Panel`：标题栏需要知道"现在是不是在看文章"，
而标题栏是 Panel 的直接子组件，放在 Sites 里就够不着。

### 加载态：一条会呼吸的鱼

订阅列表读取时显示一条居中的鱼（`.dg-fish`），造型来自 `fish-breathing.svg`：
单色实心剪影，**眼睛是挖空的** —— 同一个 `<path>` 的第二个子路径，
靠反向绕向形成洞。

呼吸感只由**透明度**做：2.8 秒一个来回，0.2 → 0.85 → 0.2，
`cubic-bezier(.42, 0, .58, 1)`（标准 ease-in-out，两头慢中间快）。

刻意不用 transform 缩放来做呼吸 —— 缩放会让边缘发虚。

`prefers-reduced-motion: reduce` 时停下动画，固定在 0.6 不透明 ——
等加载的人不该被一个持续闪烁的东西晃。

**居中踩过一个坑**：鱼靠 `absolute inset-0` + flex 居中，
所以需要定位容器。最初把 `<li>` 设成 `flex:1` 想让它撑满列表，
但 `<li>` 是列表项，撑不开 `<ul>` 的高度，鱼贴在顶部偏了 174px。
改成让 `.dg-list:has(> .dg-fish-slot)` 当定位容器、slot 用 `absolute; inset:0` 铺满，
两层都居中才是真居中（实测偏差 0.5px）。

### 两级订阅源：拖拽不引入树形库

数据形状：有 `children` 的是分组，没有的是单源。

```js
[{ id, title, url },                          // 单源
 { id, title, children: [{ id, title, url }] }] // 分组
```

**为什么只有两层**：订阅源不需要更深，而每多一层，拖拽的边界情况就翻一倍。

**换源靠点击，不靠拖拽**：设置里点哪个源，小窗就显示哪个。
选中态存 `activeSourceId`（存 id 不存下标——数组会变，id 不会），
刷新后还记得。选中的那个源被删掉时回落到第一个叶子，不崩。

原先这里是 dnd-kit 拖拽排序。放弃的原因不是性能，是语义：
拖拽需要精确的落点判断（拖到分组里还是分组旁？），而"我想看这个"用点击表达更直接。
还有个副作用——dnd-kit 会给行挂 `role="button"` 和 `tabindex="0"`，
整行变成可聚焦按钮，行内文字选不中；去掉后这些问题一起消失。

待办列表仍然用 dnd-kit，那边拖拽是真需求（排序就是内容本身）。


### 对齐：一块面板一套内边距

`.dg-pane` 左右各 24px（之前左 10 右 24，整块内容看着往左偏）。
标题、输入框、列表行的外框全部落在同一条左边线上，行的右边缘和「添加」按钮齐平。

行的左内边距是 0 —— 对齐由容器统一控制，行不再自己缩进。
之前列表用 `-10px` 负边距让高亮块"贴边"，结果行的框比输入框靠左 10px，
整块不齐。齐平比贴边重要。

**hover 不加过渡**：试过三档——`ease 0.12s`（前 60ms 走完 80%，最后 60ms 只挪 20%，
尾巴太长）、`90ms` 陡出曲线（仍要等一帧）、以及最终的**不做过渡**。
列表里鼠标是连续扫过的，任何"正在动画中"的中间态都会和指针位置对不上。
即时换色最跟手：指针在哪，高亮就在哪。

顺带否掉的怀疑：一度以为是 `backdrop-filter: blur(2px)` 或 `contain: paint` 拖慢。
真实 GPU 实测——hover 182 帧 p99 18ms、滚动每帧 16.7ms（60fps），
加不加 `contain`、有没有 `blur` 的数字完全一致，长任务 0 个。所以卡顿感是视觉的，不是性能的。

**为什么会出现两条滚动条**：`.dg-pane` 自己 `overflow: auto`，
`.dg-manage` 又用 `height: 100%`。默认 `content-box` 下 `height:100%` 不含 padding，
实际占 `100% + padding`，父容器正好溢出几 px（实测 673 vs 669，差的 4px 就是 padding-top），
于是外层画出一条滚动条。修法：`.dg-manage` 加 `box-sizing: border-box`，
并让 `.dg-pane[data-scroll="inner"]` 只负责布局、滚动交给内部列表。

### 实时同步（SSE）

agent 改了 todos，已经打开的面板**不需要刷新**就会变 —— 实测延迟 107ms。

用 SSE（`GET /dsh-glance/stream`）而不是 WebSocket：只有服务端→客户端
一个方向，`EventSource` 还自带断线重连，省掉一整套状态机。

**两个非显然的地方**：

1. **监听目录而不是文件**。写入走「临时文件 + rename」，文件被换掉之后
   对文件本身的 watch 就失效了。而且 DSH 桌面端和 web 端可能各跑一个
   进程、共用同一个文件，只靠本进程的 `update()` 广播推不到另一边。
2. **要打断回环**。收到推送 → setData → 触发推送 effect → POST → 广播
   → 又收到。用一个 `remoteRef` 标记「这次变化来自服务端」，推送 effect
   看到就跳过。

前端只在面板打开时订阅 —— 收起来没必要占着长连接。

### 订阅源连通性测试

标题右侧的第一个图标按钮：一键测试全部订阅源。

判据不是「HTTP 200」而是「**解析出条目**」——有些源会返回 200 加一个
错误页，状态码看不出问题。只要能解析出至少一条就认为通。

行尾出现状态点（只在测过之后才出现，没测过不占位 —— 满屏灰点会让人
以为是错误状态）：转圈=测试中、绿=可连通、红=连不上。

并发 6 个一批而不是排队：源多时排队会让最后一个等十几秒，看起来像卡死。
超时 8 秒（比正常抓取的 15 秒短，测试场景下用户不想等那么久）。

### 删除为什么需要 `removed` 字段

宿主合并时有一条规则：前端没发的条目，如果是宿主独有的，就保留
（agent 刚建的不能被抹掉）。但这条规则分不清两种情况：

```
宿主有、前端没发  →  是 agent 刚加的？还是用户刚删的？
```

只看形状无法区分，一律当成「新增」补回来 —— 表现就是**点了 × 待办
又活过来**。

所以推送时带上 `removed: [...]`：上次对齐的 id 集合减去这次的，
就是本次删除的。宿主据此决定丢弃，其余照旧保留 agent 的新条目。

老版本前端不发这个字段时视为空集，行为退化成原来的样子（不删），
不会把数据搞丢。

### 让 agent 建「明天的任务」

`glance_todo` 的 `add` 支持 `date` 参数，默认今天：

| 写法 | 解析成 |
|---|---|
| `今天` `明天` `后天` `昨天` `前天` `大后天` | 相对日 |
| `+3` `-2` `3天后` `2天前` | 天数偏移 |
| `周三` `下周一` `礼拜三` | 未来最近的那个周几 |
| `2026-12-05` `12-05` | 绝对日期（省略年份且已过 → 顺延到明年） |

存的是**当天零点**的时间戳——界面按天分组看的是「哪一天」，不是「几点」。

**解析失败会明确报错，不静默回落到今天。** 模型说「下周一」而系统
悄悄建成今天，用户要到那天才发现任务不在，比直接失败糟糕得多。

**返回值会说明这条不在今天那一页。** 面板一次只显示一天，明天之后的
任务当场看不见；不说的话用户会以为没建成，模型也可能回一句「已经加
好了」就完事，双方都不知道要去翻一天。

日期解析是纯函数（`src/host/dates.js`），和存储无关，测试直接打函数。

### 订阅源也能让 agent 管

除了 `glance_todo`，还有一个 `glance_feeds` 工具。没合成一个工具，是因为
两个领域混在同一个 description 里会让模型难判断，参数也会互相干扰。

| action | 作用 |
|---|---|
| `list` | 整棵树，分组和子项都列出来 |
| `add` | 加源，同域名自动归组 |
| `remove` | 按 id 删，分组删空了一并移除 |
| `rename` | 改分组或源的标题 |
| `import` | 合并 OPML，按 url 去重 |
| `export` | 返回 OPML 原文 |

**三个实现上的选择**：

1. **复用 `src/lib/tree.js` 的纯函数**。它们是环境无关的（不碰 DOM、
   不碰 localStorage），宿主直接 import。这样「同域名自动归组」只有一份
   实现，agent 添加和界面添加走的完全是同一套规则。为此 `package.json`
   的 `files` 加上了 `src/lib` —— 漏了会在装进 profile 时报
   `ERR_MODULE_NOT_FOUND`。

2. **宿主是唯一真相，工具不需要知道 localStorage 的存在**。
   早期版本内置了一份默认订阅源（前端常量 + `getDefaults` 注入给工具），
   因为担心"agent 首次 list 看到空列表"。但那个空可能是用户主动清空的，
   铺默认源等于撤销用户的操作 —— 表现为"删了又长回来"。
   现在没有默认源：宿主空就是空，工具读什么就是什么。

3. **`add` 不抓取验证**。加源只是写进列表，不确认它是不是有效 feed ——
   连通性测试是面板里的按钮，agent 要做的话应该另外调。

订阅源的真相也搬到了宿主（`todos.json` 的 `sources` 字段），
所以和待办一样有 SSE 实时推送：agent 加/删/改名，界面 106ms 内跟上。

### 待办与 agent 联动

todo 的**真相在宿主侧**：`$DSH_HOME/glance/todos.json`。
之前只存 localStorage，agent 跑在宿主进程，两边数据不通。

- 浏览器：`GET/POST /dsh-glance/state`
- agent：`glance_todo` 工具（list / add / complete / uncomplete / update / delete / clear_done）

一个工具带 `action` 参数，而不是拆成 `list_todos` / `add_todo` / … 四个 ——
模型不用先读一遍工具表就知道有哪些能力。

**几个踩过的坑**：

1. **`guardRequest` 原本只放行 GET/HEAD**，POST 直接 405。写入口单独开
   （`allowWrite` 只给状态路由），订阅抓取和脚本分发仍然只读。
2. **store 不能有内存缓存**。前端走路由、agent 走工具，两边都可能改文件；
   缓存让其中一方拿过期快照去合并，把对方的写入冲掉。文件就几百字节，
   读一次的成本远低于丢数据。
3. **合并规则**：前端传的条目以它为准，前端列表里没有但宿主有的**保留**
   （那是 agent 刚加的）。写操作全排一条 Promise 链上串行执行。
4. **`package.json` 的 `files` 要带 `src/host`**，否则装到 profile 里
   import 就失败。

`defineTool` 没用：它只是把 schemastery 规格编译成 JSON Schema，
而 `@deepseek-ai/dsh-tools` 从插件侧根本解析不到。
宿主 `register()` 只要求 `output { schema, render }`，手写 JSON Schema 即可。

### 统计：上面指标块，下面按日期折叠

设置第三个分区「统计」。上方四块固定指标（全部 / 已完成 / 待办 / 完成率，
完成率带一条细进度条），下方按**创建日期**分组折叠，新的日期在前。

分组标题用「今天 / 昨天 / 9月14日 / 2024年9月14日」，今年内不显示年份 ——
平时的待办基本都在今年，多个年份只是噪音。没有 `createdAt` 的老数据
统一归到「更早」一组，排最后：它不是一个具体日期，放在时间轴上没有位置。

**给 todo 加了 `createdAt` / `doneAt`**（毫秒时间戳）。老数据读进来是
`undefined`，`isTime()` 会校验（正数、不是未来太远，容一点时钟漂移）。
撤销完成时把 `doneAt` 清掉，避免留下一条"做完了但又没做完"的记录。

折叠用原生 `<details>` / `<summary>`：键盘、读屏、页面内查找定位全都免费。

**为什么没用宿主的 `DisclosureRow`**：`@deepseek-ai/dsh-client-ui-primitives`
是 431KB 单文件，没有按需导出，还依赖 `clsx` / `katex` / `shiki` /
`micromark*` 一整套；实测引入会因 `clsx` 解析失败而构建中断。
只为一个折叠行扛下这条依赖链不划算，`<details>` 已经够用。

### 导入导出用 OPML

标题右侧两个图标按钮：导入 / 导出。格式用 **OPML** 而不是自定义 JSON ——
它是 RSS 阅读器之间交换订阅的标准格式，别处能搬进来，也能搬出去。

**导出的合并规则**（`mergeImported`）：

1. 按 url 去重，已在列表里的跳过
2. 导入方的分组**保留原样**，不按域名重新拆 —— 那是用户自己整理过的
3. 同名分组直接合并进去，不新建第二个
4. 单个源仍走 `addSourceAuto`，享受同域名自动归组

不用 `DOMParser` 解析：OPML 结构极简（body 里一堆 outline 靠嵌套分组），
手写标签扫描器足够可靠，而且能在 node 里直接测，不用给测试塞 DOM 桩。

### 添加源：自动按域名归组

添加时不多问，直接看域名：

1. 已有**同域名分组** → 加进那个分组
2. 有同域名的**一级单源** → 两个合成分组，域名当标题
3. 都没有 → 作为一级追加到末尾

所以连着加两个 `v2ex.com` 的地址（比如「技术」和「创意」板块），
第二次就会自动变成一个 V2EX 分组，不用手动整理。

标题取路径末段而不是域名（`/feed/tab/tech.xml` → `tech`）——
只用域名的话，同站加两个源会出现两个一模一样的标题，分不清谁是谁。
分组标题优先沿用原源的名字（如「V2EX」），原标题本身就是域名时才退回域名。

`www.` 前缀不区分（`www.v2ex.com` 与 `v2ex.com` 同站），
但**子域名算不同站** —— `blog.example.com` 和 `example.com` 是两个源。

### 默认订阅源是实测选出来的

没有凭"哪个源口碑好"来选，全部跑了一遍：

1. **可用性** — HTTP 200、条目数正常、非 Cloudflare 拦截页
2. **完整性** — 去掉标签后正文中位数字符数 > 800（全文而非摘要）
3. **结构** — 有日期、有条目链接
4. **在小窗里真的能读** — 逐个设为第一个源，确认条目加载且正文渲染出来
5. **最近还在更新** — 这一条最容易忽略：酷壳最新文章停在 43 个月前，
   Brendan Gregg 停在 10 个月前，光看"能不能抓到"会把死源当成好源

测了 25 个候选，20 个可用，最终留 8 个。砍掉的要么抓不到
（阿里技术 DNS 无解析），要么只有摘要（爱范儿/掘金/InfoQ 都只给几十字）。

| 源 | 中位正文 | 定位 |
|---|---|---|
| 潮流周刊 | 10571 字 | 科技人文周刊 |
| 阮一峰 | 5349 字 | 技术随笔 |
| 美团技术 | 8885 字 | 工程深度 |
| 张鑫旭 | 2121 字 | 前端 CSS |
| Simon Willison | 3086 字 | AI 与工具 |
| Julia Evans | 9843 字 | 系统与调试 |
| 小众软件 | 1524 字 | 软件推荐 |
| V2EX | 264 字 | 社区短帖 |

V2EX 中位数明显偏低，但那是短帖社区的常态（不是被截断）——
实测 49 条里 18 条不到 200 字，只有 6 条超过 1000 字。

### 为什么不做页签

一开始有页签和刷新按钮，但小窗空间本来就小，一排页签吃掉一行还只是"换个源看看"。
现在固定显示第一个源，想看别的就在设置里把它移上去 —— 单一焦点，少一层选择。

新加的源追加到**末尾**而不是最前面：小窗只显示第一个，新源抢占第一位的话，
用户刚点"添加"，阅读内容就莫名其妙变了。

### 为什么这一跳必须由宿主做

浏览器直接 `fetch` 外部 RSS 会被 CORS 拦。实测：

```
从网页 fetch V2EX RSS   →  Failed to fetch      （没有 Access-Control-Allow-Origin）
从网页 fetch sspai      →  200                  （有该头）
```

V2EX、阮一峰、Feedburner 都没有 CORS 头，所以必须服务端代劳。

### DNS：两个连环坑

**坑一：本机 DNS 返回能解析但连不通的地址**

`www.v2ex.com` 被解析到 `66.220.149.32`，TCP 直接超时。所以 DoH 兜底不能
只在 `lookup` 抛错时触发 —— 那种情况反而不常见，**能解析但连不通**才是常态。

现在两路并行：本机 DNS 和 Cloudflare DoH 同时发起，地址合并后一起竞速。

**坑二：串行试地址会把刷新拖死**

坏地址要占满 15 秒超时。串行时哪怕好地址排第二，用户也要等 34 秒。
改成所有地址**同时**发起、先成功者胜：

| | 串行 | 竞速 |
|---|---|---|
| 首次 | 34.8s | 4.0s |
| 缓存后 | 32.2s | **0.8s** |

### 解析

`src/lib/feed.js` 同时吃 RSS 2.0 和 Atom：

- V2EX 用 Atom（条目是 `<entry>`），博客多用 RSS 2.0（`<item>`）
- 用 `DOMParser` 而不是正则 —— feed 正文常带 HTML，正则会被嵌套标签搞乱
- 正文用 `htmlToText` 降级成纯文本，不走 `dangerouslySetInnerHTML`：
  外部内容里的脚本不值得为排版冒险

**带命名空间前缀的标签不能用 querySelector。**
`dc:creator`、`content:encoded` 里的 `dc:` 在 CSS 里会被当成伪类，
真实浏览器直接抛 `not a valid selector`，整个源都读不出来
（表现是界面上一条 "Failed to fetch"）。带冒号时改用 `getElementsByTagName`，
它按字面名字匹配。

**有些源把 HTML 再转义一层。**
潮流周刊的 `<description>` 里是字面的 `&lt;img src=...`。不先解一层实体会
把整段当成纯文本，页面上全是 `&lt;`。`htmlToText` 现在先 `unescapeOnce` 再解析标签。

测试用的是真实抓下来的夹具，不是手写样例：

- `v2ex-atom.xml` — Atom 格式，49 条
- `sspai-rss.xml` — RSS 2.0
- `zhoubao-rss.xml` — 带 `dc:` 命名空间 + 正文双层转义（这两个 bug 就是它暴露的）

`test-dom.mjs` 是极小的 DOM 桩（不装 jsdom）。它**故意和浏览器一样严格**：
遇到过非法选择器会像真浏览器那样抛错 —— 桩太宽松的话，线上必崩的 bug 测不出来。

### 正文渲染：白名单，零依赖

`src/lib/rich.js` 把正文 HTML 转成 React 元素，用**白名单**而不是消毒：

- 允许 27 个排版标签，其余一律**降级成子节点**（内容不丢，只摘掉壳）
- `script` / `style` / `noscript` / `template` 连内容一起丢
- 属性也白名单：`<a>` 只留 href/title，`<img>` 只留 src/alt，事件处理器进不来
- `href` 只放行 http(s) 和相对地址，`javascript:` / `data:text/html` 直接丢弃
- 外链自动带 `target=_blank rel="noreferrer noopener"`

**为什么不用 rehype 那一套**：完整栈打包后 226KB（gzip 62KB），跟整个插件
现有体积差不多。而实际需求只是"保留几种标签的样式"，不需要通用 AST 工具链。
自己做只增加 4KB。

### 正文样式

所有尺寸相对正文 13px 用 em，改一处字号整套跟着变。
`node-html-parser` 是 Node 端库（672KB，依赖 parse5），浏览器里打包不合适。

`src/styles.css` 的 `.dg-prose` 下统一了：段落间距 0.85em、标题三级字号、
行内代码底色、代码块横向滚动且**不折行**（折行会破坏缩进）、
引用左边框、图片圆角且不超宽、表格横向滚动。

### 已知边界

- Cloudflare 盾的站点（ruanyifeng.com）返回 "Just a moment..."，抓不到内容
- 只抓 RSS，不抓 HTML 页面
- 正文是纯文本，图片和富文本排版会丢失
