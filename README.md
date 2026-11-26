# V 站速记

在 DeepSeek Harness 里按 `⌥V` 呼出的只读 V2EX 小窗。

## 架构

```
index.js          宿主插件：注册路由、代理取数、信任校验
  ├── DNS 兜底    系统 DNS 被污染 → Cloudflare DoH 拿真实 IP
  ├── 取数        纯 JSON API（hot / latest / show.json）
  └── 解析        字段投影，不抓 HTML

src/              前端源码（React 18 + Vite + Tailwind v4）
  ├── components/ Panel 小窗 / Sheet 设置 / Select 选择器 / Fish 加载
  ├── lib/        api 取数、prefs 外观预设
  └── styles.css  全部样式收在 .dg-* 下
        ↓ npm run build
dist/client.js    单文件产物（JS + CSS 内联），由 index.js 原样返回
```

改前端要重新构建：`npm run build`。没产物时 `/dsh-glance/client.js` 会明确报错。

## 取数：为什么是 API

| 接口 | 用途 | 实测 |
|---|---|---|
| `/api/topics/hot.json` | 热门 | 10 条 |
| `/api/topics/latest.json` | 最新 | 约 39 条，`?p=` 翻页无效（内容相同） |
| `/api/topics/show.json?node_name=x` | 节点 | **固定 10 条**，不能翻页 |
| `/api/topics/show.json?id=x` | 正文 | 正常 |
| `/api/replies/show.json?topic_id=x` | 回复 | 一次返回全部 |

**为什么不做原站的 12 个 tab**：`tech` 对应节点其实是「科技」、`play` 是 Google Play，
`creative` / `city` 没有同名节点 —— 用 API 复现不了。所以筛选改成节点树，
这是纯 API 方案的必然取舍。

多个 `node_name` 合并请求也试过：只返回最后一个节点的 10 条。

### 外观与 Harness 统一：拷贝设计系统

要做到「换到别的 agent 里外观也一样」，就不能依赖宿主运行时。所以把 Harness 的设计系统
**整份拷进项目**，由 `scripts/sync-theme.mjs` 生成：

```
src/theme/dsh-tokens.css    162 个 alias token（浅色 + 深色两套）
src/theme/dsh-globals.css   elevation / 字体 / 遮罩模糊
src/theme/dsh-parts.css     组件几何：胶囊按钮 / 菜单卡片 / 菜单项 / 弹窗
```

生成的文件都是**自包含**的：作用域挂在 `.dg-root`，不依赖宿主提供任何东西。
放进任何页面都能保持同一套外观。

宿主升级后重新对齐：

```bash
npm run sync-theme
```

脚本从 `@deepseek-ai/dsh-client-ui-theme` 和 `dsh-client-ui-primitives` 里读原始定义，
不是手抄，所以不会随版本漂移。宿主路径可用 `DSH_HOST_ROOT` 覆盖。

**验证过可移植性**：把产物注入一个完全空白、没有任何宿主的页面，
`--dsw-alias-label-primary` 仍是 `#0f1115`、面板背景仍是 `#fff`、强制深色仍是 `#2c2c2e`。
所以这份 UI 可以整份拷到别的 agent 里用。

### 抽取时踩过的三个坑

这三个都以「样式规则都在、元素也匹配、但取出来是空」的形式出现，很容易误判：

1. **静态色板是另一个字符串**。alias token 全写成
   `--dsw-alias-label-primary: var(--dsw-static-neutral-bluish-1000)`，
   只拷 alias 不拷色板，每个值都解析成空。色板在 `design_platform_css` 里，得单独取。
2. **定位锚点要用「定义」而非「引用」**。`--dsw-static-neutral-bluish-1000` 在 alias 表里
   以 `var(...)` 形式出现，用纯变量名 `indexOf` 会抓错字符串，要用带冒号的 `...1000:`。
3. **同名规则不止一条**。色板字符串里有两条 `body`，第一条才是真色板（73 个
   `--dsw-static-*: #hex`），第二条是别的。不能「取最后一份」，要挑带色板定义的那条。

**深色有两种触发方式**：

- `data-theme="auto"`（默认）— 跟着宿主的 `body[data-ds-dark-theme]` 走；
- `data-theme="dark"` — 强制深色，完全不看宿主。

### 关键色值对照

| 我们的变量 | 宿主 token | 浅色 / 深色 |
|---|---|---|
| `--dg-bg` | `--dsw-alias-bg-layer-2` | `#fff` / `#2c2c2e` |
| `--dg-fg` | `--dsw-alias-label-primary` | `#0f1115` / `#f9fafb` |
| `--dg-field` | `--dsw-specific-selector` | `#f5f6f7` / `#353638` |
| `--dg-selected` | `--dsw-alias-button-ghost-active-fill` | `#ebeef2` / `#43454a` |
| `--dg-shadow-menu` | `--dsw-elevation-prominent` | 同一套三层阴影 |

一个容易踩的坑：`bg-layer-3` 在浅色下是**纯白**，不是灰。官方设置面板的选择器用的是
`--dsw-specific-selector`，用错那个 token 选择器就会变成一片白。

### 组件规格来自宿主组件库

`@deepseek-ai/dsh-client-ui-primitives` 里有成品 Button / Menu / Modal / Pill，
每个 `.module.css` 都标了对应的 figma 节点。它们只能在宿主自己的构建里用
（React 没暴露到全局、`react-dom` 没装），所以**照抄规格、自己实现**：

| 我们的组件 | 抄自 | 关键数值 |
|---|---|---|
| 选择器 | `Button`（figma 1:155） | h36 / r18 / padding 0 14 / 14px |
| 下拉卡片 | `Menu.list`（figma 122:9481） | r20 / padding 4 / min-width 218 |
| 下拉选项 | `Menu.item` | min-height 40 / padding 8 10 / r10 |
| 弹窗遮罩 | `Modal.mask` | `bg-mask-1` + `blur(2px)` |

### 关于 Tailwind

用过一轮，后来移除了：全套 Tailwind 的工具层 10.6KB，只服务 `truncate` 和 `shrink-0`
两个类。手写三个 CSS 类更划算。

## 前端

细节规格（面板尺寸、选择器、下拉、鱼、渐隐阴影、快捷键、Esc 层级）见下方各节，
这些数值当初都是从 Harness 官方界面量出来的，重写后照搬。

# dsh-vimoe-glance

在 DeepSeek Harness 里摸鱼看 V2EX 的小窗。**只读**：不登录、不发言、不点赞、不感谢。

```
⌥V      呼出 / 收起（非 Mac：Ctrl+Alt+V）
Esc     收起
点外面   收起
切窗口   自动收起
拖头部   移动面板
拖边缘   八个方向缩放（最小 320×280）
```

平时只是右下角一个几乎看不见的小圆点，鼠标划过才微微显形。

## 界面

面板没有标题文字、没有关闭按钮、没有底栏提示，左上角是一个衬线斜体的 **V** 字（非加粗，作艺术字用）：

- **列表态**：`V` 只是品牌，右上角是一个**三杠图标**，点开进入菜单；
- **正文态**：`V` 变成返回键，点它回到列表；
- **加载态**：一条只用明暗表现的鱼横穿而过，身子与尾巴的透明度错开，像在摆尾；
  全程单色（`#8b949e`），不使用任何强调色，也没有转圈或占位条。
  鱼在整个内容区**正中心**（`position:absolute; inset:0` + flex 居中），
  不是靠 padding 假装居中，所以面板拉伸后仍然居中。
- **错误态**：一行灰色说明，下面一个**文字按钮**「重试」。不画按钮框、不填底色，
  只用下划线加悬停加深来提示可点，和整体「不加壳」的调子一致。

面板本身无边框、无阴影，只有一层纯色表面，视觉上贴着会话区而不是浮在上面。

### 没有滚动条

内容区不显示滚动条（`::-webkit-scrollbar` 宽度 0 + `scrollbar-width:none`），
改用上下两道 18px 的白色渐隐阴影暗示「上面/下面还有内容」：

| 位置 | 上阴影 | 下阴影 |
|---|---|---|
| 顶部 | 无 | 有 |
| 中部 | 有 | 有 |
| 底部 | 有 | 无 |
| 内容不够高 | 无 | 无 |

阴影画在滚动容器的**父层**（`.__dg_scroll` 的 `::before` / `::after`），所以它固定贴边、
不随内容一起滚走。深色模式用 `#1b1d21` 的对应渐变。

### 设置弹窗

点右上角三杠，打开一个**独立的大弹窗**，不再是挤在小窗里的面板。

规格直接对齐 Harness 自己的设置面板（从运行中的界面量出来的，不是估的）：

| 项 | 官方 | 本插件 |
|---|---|---|
| 尺寸 | 800×800 | 800×800 |
| 圆角 | 32px | 32px |
| 左栏宽 | 188px | 188px |
| 条目 | 40px 高 / 12px 圆角 / 14px 字 | 一致 |
| 关闭按钮 | 28×28 圆形 | 一致 |
| 遮罩 | `rgba(0,0,0,.16)` | 一致 |
| 投影 | 0.5px 描边 + 8px + 大范围 | 一致 |

之所以不再塞进 420px 小窗：这是低频功能，没必要受小窗尺寸限制。弹窗与看帖小窗**互不干扰** ——
开弹窗时小窗仍在原处，关弹窗回到原来的列表，不重新请求。

面板是左右两栏：左侧一级菜单，右侧该节的设置详情。

```
┌──────────────────────────────────────────── ✕ ┐
│ 设置                                          │
├──────────┬────────────────────────────────────┤
│ 内容   ▪ │  板块                     技术 ⌄   │
│ 外观     │  原站首页的一级筛选                │
│          │  子板块                 Claude ⌄   │
│          │  当前板块下的细分节点              │
└──────────┴────────────────────────────────────┘
```

标题栏横贯整个面板顶部，标题靠左、关闭按钮靠右，下面是左右两栏。

面板标题「设置」16px / 字重 500，与关闭按钮同在一条横贯顶部的标题栏里，
宽度与面板等宽（实测 800/800）。

### 筛选：分组 → 节点

纯 API 之后，筛选结构是「分组 → 节点」两级，节点树写在 `index.js` 的 `GROUPS` 常量里：

```
热门       热榜（全站 10 条）
最新       最新（约 39 条）
编程       程序员 / 前端开发 / Python / Claude / OpenAI / 数据库 / 浏览器 / 算法 / Linux / git
Apple     Apple / MacBook / iPhone / iPad / macOS / Apple TV / Xcode
生活       问与答 / 分享发现 / 分享创造 / 奇思妙想 / 生活 / 剧集 / 摄影 / 健身
工作       酷工作 / 优惠信息 / 外包 / 创业组队 / 公司运营
城市       北京 / 上海 / 深圳 / 杭州 / 成都 / 广州 / 香港 / 武汉
```

节点名只允许 `^[a-z0-9][a-z0-9-]{0,40}$` 且必须在白名单里，其余一律回落「热门」，
所以不会被用来拼任意路径。

热榜与最新没有下级节点，但**自己就是可选项**，所以后端给它们一个同名的 child，
前端下拉统一按 `group → children` 渲染，不用特判。

### 与原站的差异

原站是 12 个 tab（技术 / 创意 / 好玩 / Apple / 酷工作 / 交易 / 城市 / 问与答 / 最热 / 全部 / R2 / VXNA），
每个 tab 下还有自己的 `#SecondaryTabs` 二级节点。这一层**用 API 复现不了**：

- `tech` 对应的节点其实是「科技」，不是原站的「技术」板块
- `play` 对应 Google Play
- `creative` / `city` 根本没有同名节点

所以改用节点树组织，这是纯 API 方案的必然取舍 —— 换来的是不再依赖 HTML 正则解析，
V 站改版也不会让列表失效。

### 外观与持久化（对零痕迹的一处让步）

外观偏好写在 `localStorage` 的**单个键** `__dg_prefs` 里：

```json
{"theme":"auto","font":"md","radius":"md","density":"md"}
```

只存外观，**不存任何浏览记录** —— 不存 feed、不存 topicId、不存标题、不存时间。
这是从"零痕迹"退让出来的一步：样式要记得住，就必须落一点东西在浏览器里。
如果连这一点也不接受，清掉这个键即可，功能照常，只是每次刷新回到默认。

主题的"跟随"跟随系统深浅色；选"浅"或"深"则固定，不再跟随。

样式层面顺带做了一次重构：颜色、圆角、字号、密度全部收进 CSS 变量
（`--dg-bg` / `--dg-fg` / `--dg-radius` / `--dg-fs` / `--dg-rowPY`），
深色模式从原先散在 6 处收敛成一处定义，每个预设只改一个 `data-*` 属性。

### 拖动与缩放

按住头部空白处拖动面板，四条边与四个角都能拉伸。手柄的命中区是 6～12px 的隐形热区，
视觉上完全不可见；`V` 和两个 tab 是按钮，按在它们上面不会触发拖动。

位置与尺寸从 `right/bottom` 改成了 `left/top` 定位 —— 拖动和缩放都要同时改两个轴，
单一坐标来源才不会出现「拖到一半面板跳回去」。

几个边界约定：

- 缩放不会被「推」走：从左边或上边往里缩，对边固定不动，只有被拖的那条边移动；
- 缩到 `320×280` 就停住，对上边/左边的情况会反向钳住，避免面板越缩越偏；
- 拖动允许部分移出窗口，但至少留 48×40 可见，随时能抓回来；
- 窗口缩放时自动把面板拉回视野内；
- 位置与尺寸只活在内存里：收起再打开保持原样，刷新回到默认的右下角。

## 为什么需要宿主代理

这台机器的 DNS 把 `www.v2ex.com` 解析到了 `108.160.165.48`（以及 Facebook 的 IPv6），TLS 握手直接断，浏览器里的 `fetch` 和 `<img>` 都会失败。插件因此在宿主进程里做了三件事：

1. 用 Cloudflare DoH（`https://1.1.1.1/dns-query`）解析真 IP，缓存 5 分钟；
2. 按 `servername: www.v2ex.com` 直连该 IP，证书校验照常 —— 只绕开被污染的解析，不放松 TLS；
3. 把结果压成面板够用的小 JSON，经 `127.0.0.1` 同源交给页面。

解析失败时的回退顺序：`VIMOE_HOST_IP` 环境变量 → 系统 DNS。

## 结构

| 文件 | 作用 |
|---|---|
| `index.js` | 宿主半侧：DoH 解析、取数、限流缓存、注册只读路由、注入前端 |
| `src/` | 浏览器半侧源码：React 组件 + 样式 |
| `dist/client.js` | 构建产物（单文件 IIFE，JS+CSS 内联），由 `index.js` 原样返回 |
| `vite.config.js` | 构建配置：把 JS 与 CSS 合成一个文件 |
| `test.mjs` | 冒烟测试：驱动真实上游 + 信任栅栏断言 |

## 路由（全部 GET）

| 路由 | 上游 | 缓存 |
|---|---|---|
| `/dsh-glance/api/feeds` | 无（本地常量） | 不缓存 |
| `/dsh-glance/api/feed?id=` | `hot.json` / `latest.json` / `show.json?node_name=` | 60s |
| `/dsh-glance/api/topic?id=` | `/api/topics/show.json` | 5min |
| `/dsh-glance/api/replies?topicId=` | `/api/replies/show.json` | 5min |
| `/dsh-glance/client.js` | `dist/client.js` | — |

同一上游请求最小间隔 300ms，UA 如实写 `dsh-vimoe-glance/0.1`。

## 安全边界

- 只认回环 Host（`127.0.0.0/8`、`localhost`、`::1`）；
- `Sec-Fetch-Site: cross-site` / `same-site` 一律 403；
- 带 `Origin` 时必须与 Host 同源，否则 403；
- 只允许 `GET` / `HEAD`，没有任何写接口；
- 上游报错折成 `502 {ok:false}`，绝不抛进宿主；
- 正文渲染用 `dangerouslySetInnerHTML`，前面过一层 `sanitize()`：去掉 `script` / `style` /
  `iframe` / `object` / `embed` / `form` / `input` / `button`，剥掉所有 `on*` 事件属性，
  并把 `javascript:` 抹掉。这是**正则过滤**，比原先「DOMParser 解析后按白名单重建 DOM」宽松，
  是一次安全性上的退让 —— 换来的是正文里图片、代码块、链接都能正常显示。

## 挂载

在 `~/.dsh/profiles/desktop/cordis.patch.yml` 里：

```yaml
- insert:
    - id: dsh-vimoe-glance
      name: file:///Users/lvmaoya/Desktop/ceeg-projects/harness-learning/vimoe-glance/index.js
```

该 profile 是 `patchReload: live`，改完保存即热加载。若没生效，重启 DSH Desktop。

## 测试

```bash
node test.mjs        # 后端：真实上游 + 信任栅栏
npm run build        # 前端：产物写到 dist/client.js
```

`test.mjs` 会真的去 V 站取数（需要这台机器的 DoH 通路正常），同时断言信任栅栏的拒绝路径。

## 已验证（React 版实测）

在真机上用 CDP 驱动真实会话量出来的，不是估计：

| 项 | 实测 |
|---|---|
| 挂载 | `#__dg_mount` 存在，`.dg-dot` 可见 |
| 快捷键 `⌥V` | 呼出小窗，列表 10 条真实数据 |
| 小窗尺寸 | 420×520 |
| 正文 | 标题 + 内容 + 140 条回复正常渲染 |
| 返回列表 | 10 条，不重新请求 |
| 设置弹窗 | 800×800、圆角 32px、标题 `left=24`、左栏 188px 纵向排列、关闭按钮 28×28 |
| 选择器 | 高 36px、圆角 18px、14px 字 |
| 下拉 | 圆角 20px、内边距 4px、选项 40px 高、分组标题、当前项带勾 |
| 筛选切换 | 选「Claude」后列表内容确实变化（10 条） |
| 外观 | 4 项标题与描述齐全；选「大」后 `data-font=lg` |
| Esc 层级 | 先关弹窗、小窗仍在 |
| 运行时异常 | **0** |
| 产物体积 | 167KB（gzip 52.9KB），无任何外部请求 |

后端 28 项断言全部通过（含信任栅栏四种拒绝路径、节点白名单、正文与回复）。

**未验证**：桌面端（Electron `file://`）的实际加载。Web 端已确认可用；
桌面端需要重启 DSH Desktop 让新的注入行生效。

### 重构后修掉的三处走样

| 症状 | 根因 | 修法 |
|---|---|---|
| 设置弹窗没有背景色 | `Sheet` 渲染在 `.dg-root` 之外，而 CSS 变量定义在 `.dg-root` 上，`var(--dg-bg)` 解析为空 | 把 `Sheet` 移进 `.dg-root` 子树，靠继承拿变量 |
| logo 不是原来的样子 | 重写时用了自绘几何路径，还画成两个字母 | 回到衬线斜体 `V`（Georgia / italic / 400 / 17px），与最初一致 |
| 加载的鱼不像鱼 | 画成静止三角块，没有摆尾 | 梭形身体 + 独立尾巴，`dg-wag` 摆尾叠加明暗错开 |

## 不做

登录态、发帖回帖、收藏、节点浏览、搜索、历史落盘、桌面通知。收起即清空，不留「刚在看什么」的痕迹。
