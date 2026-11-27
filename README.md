# 速记

在 DSH 里按 `⌥V` 呼出的自包含小窗。默认是 **Todo**，双击标题栏切到**订阅**（网站浏览，未完成）。

外观直接使用 Harness 的设计系统（token 拷贝过来，见下文），所以跟宿主是一致的。

## 架构

```
index.js          宿主插件：注入 <script>、提供产物、守住访问边界
src/              前端源码（React 18 + Vite）
  ├── components/ Panel 组装 / PanelHead 标题栏 / Todos 列表
  │                Sites 订阅 / Sheet 设置 / Select 下拉
  ├── hooks/      useDragResize 拖动缩放、useScrollFade 渐隐
  ├── lib/        todos 数据层、geometry 纯几何、prefs 外观预设
  ├── theme/      从宿主提来的设计 token
  └── styles.css  全部样式收在 .dg-* 下
        ↓ npm run build
dist/client.js    单文件产物（JS + CSS 内联），由 index.js 原样返回
```

改前端必须重新构建：`npm run build`。没产物时 `/dsh-glance/client.js` 会明确报错，
不会悄悄读到旧文件。

宿主侧只做一件事：把 `dist/client.js` 发出去。**它不存任何用户数据。**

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

## 订阅（网站浏览）

订阅页显示真实网站，收藏的网址在**设置 → 网站**里管理。

### 为什么必须走代理

直接 `<iframe src="https://github.com">` 是不行的，实测 10 个主流站点：
github / HN / v2ex / MDN → `ERR_BLOCKED_BY_RESPONSE`（X-Frame-Options 或 CSP）
bilibili / 知乎 → 连不上
**没有一个能直接嵌入。**

Electron 那边的路也堵死了：宿主设了 `webviewTag: false`、`will-attach-webview` 里
`preventDefault()`，新建窗口一律 `deny`；插件跑在 `sandbox: true` 的渲染进程里，
拿不到 `BrowserWindow`（真正的浏览器视图是主进程的 `WebContentsView`）。

所以只能让**宿主**去抓页面：`/dsh-glance/page/<base64url>` → 抓回来 → 剥掉
`X-Frame-Options` / `CSP` → 注入 `<base>` → 交给 iframe。

### 实测效果

github 通过代理后：正文 6005 字符、26 个样式表、11/25 张图、149 个链接，标题正常。

### 三个必须做对的细节

**① `<base>` 注入是命门**

不做的话页面里的相对路径全部 404，白屏。在 `<head>` 开标签后插入
`<base href="原站地址">`，相对引用就重新指向原站了。
实测 solidot 从「图片 0/0、样式表 0」变成「图片 2/2、样式表 3」。

**② 前缀路由不能带尾斜杠**

宿主匹配规则是 `pathname === prefix || pathname.startsWith(prefix + "/")`。
注册 `/dsh-glance/page/` 会拼成 `page//xxx`，永远命中不了 —— 表现为稳定的 404。

**③ 连 IP 必须显式写 Host**

为了绕开本机 DNS 污染，代理是解析出 IP 再连的。这时如果不发 `Host` 头，
服务器不知道要哪个虚拟主机，github 的表现是**无限重定向**（最后报「重定向次数过多」）。

### 边界

- 只允许 `http` / `https`，其余协议直接拒绝
- 不代理 POST，页面里的表单提交不会生效
- 不重写 CSS/JS 里的 URL —— `<base>` 已经覆盖绝大多数情况
- Cloudflare 盾的站点（如 ruanyifeng、w3.org）返回 "Just a moment..."，代理绕不过
- 20s 超时、8MB 上限、最多 5 次重定向
