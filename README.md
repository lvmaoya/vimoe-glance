# 速记 glance

在 DSH 里按 `⌥V` 呼出的浮窗。上半身是待办，下半身是 RSS 阅读器，
两者都能让 agent 直接读写。

<img src="docs/images/todo.png" width="320" alt="按天浏览的待办列表" />

## 安装

```bash
dsh1024 plugin --profile web add dsh-glance
```

装完重启 DSH，刷新页面，按 `⌥V` 呼出。

不需要手写 patch —— 包内声明了 `dsh.bundle.patch`，装进 profile 后
DSH 会自己把它加入插件层栈。

<details>
<summary>从源码安装 / 想改代码</summary>

```bash
git clone https://github.com/lvmaoya/vimoe-glance
cd vimoe-glance
npm install          # 装构建依赖
npm run dev          # 改 src/ 自动重建 dist/client.js
```

然后在 profile 的 `cordis.patch.yml` 里指向本地：

```yaml
- insert:
    - id: dsh-glance
      name: file:///你的路径/vimoe-glance/index.js
```

改完前端要刷新浏览器 —— 没有 HMR，注入通道只认单文件产物。

</details>

## 待办属于「那一天」

这是和其它待办工具最不一样的地方。

标题栏中间是日期。翻到 12 月 1 日再新建，这条就落在 12 月 1 日，
不会跑到今天。

<img src="docs/images/daynav.png" width="320" alt="左右箭头翻到别的日子" />

为什么要这样？因为**补记昨天做过的事**是一个真实需求。如果所有
待办都堆在「今天」，昨天的进展就没地方写，回头看也分不清哪天做
了什么。

日期两侧的箭头平时是隐形的，鼠标移到标题栏才浮现 —— 它们不常
用，不该一直占着注意力。

点一下日期回到今天。

## 待办怎么用

- **勾选** 标记完成，完成项变灰加删除线
- **双击** 改文字
- **拖动** 调整顺序
- **×** 删除
- 长文本最多显示两行，超出打省略号

## 统计

设置里第一项。上面四个指标块，下面按日期折叠的历史。

<img src="docs/images/stats.png" width="420" alt="任务统计：指标块 + 按日期折叠" />

日期一律写具体日期加周几（`12月3日 周四`），不写「今天」「昨天」——
这是往回看的地方，相对说法要人自己换算。

## 订阅

双击标题栏，从待办切到 RSS。

<img src="docs/images/rss.png" width="320" alt="RSS 阅读器" />

**两级订阅源**：分组挂叶子。比如「技术阅读」下面挂几个博客，
「V2EX」下面挂几个板块。添加时按域名自动归组。

<img src="docs/images/sites.png" width="420" alt="订阅源管理：分组、叶子、连通性测试" />

**连通性测试**：每个源后面三个小圆点，分别表示 DNS、HTTP、解析
是否通过。抓不到内容时能直接看出卡在哪一步，不用瞎猜。

**OPML 导入导出**，方便从别的阅读器搬过来。

**正文在宿主里抓取。** 大部分 feed 没有 `Access-Control-Allow-Origin`，
浏览器直连会被 CORS 拦，所以抓取这一步交给 DSH 进程做。

## 让 agent 管

两个工具，模型可以直接调用：

```js
glance_todo    list / add / complete / uncomplete / update / delete / clear_done
glance_feeds   list / add / remove / rename / import / export
```

实际用起来是这样：

> **你**：明天提醒我交电费
>
> **agent**：*调用 `glance_todo` add，date 传「明天」* —— 建好了，12月4日。

> **你**：这周的待办我完成了哪些？
>
> **agent**：*读取后* —— 完成 4 条：补令牌、修删除按钮、加周几、写文档。

`add` 的 `date` 参数支持这些写法：

| 写法 | 例子 |
|---|---|
| 相对日 | `今天` `明天` `后天` `昨天` `前天` |
| 天数偏移 | `+3` `3天后` `2天前` |
| 周几 | `周三` `下周一` `礼拜三` |
| 绝对日期 | `2026-12-05` `12-05` |

**改动是双向实时的。** agent 加了待办，面板上立刻出现（SSE 推送，
不用重开）；你在界面上勾选，agent 下次读取就能看到。

日期解析失败会明确报错，不会静默建成今天 —— 否则你要到那天才发现
任务没在。

## 外观

直接复用 DSH 的设计 token，所以它看起来像 Harness 的一部分，不像
贴在旁边的第三方挂件。

面板可以拖动、可以调四角缩放，位置和尺寸会记住。

`Esc` 或点面板外收起。

## 已知限制

- 面板和 agent 工具都只支持 DSH（依赖它的页面注入和 `ctx.tools`）
- 正文净化是白名单，极端嵌套的 HTML 可能显示不完整

## License

MIT
