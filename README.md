# 速记 glance

在 DSH 里按 `⌥V` 呼出的浮窗。待办 + RSS 阅读器，也能让 agent 直接管。

## 安装

```bash
dsh1024 plugin --profile web add dsh-glance
```

**只需要这一条。** 装完重启 DSH，刷新页面，按 `⌥V`。

不需要配置 patch —— 包内声明了 `dsh.bundle.patch`，装进 profile 后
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

## 待办

**按天浏览。** 标题栏中间是日期，点一下回到今天；两侧箭头翻页，鼠标移上去才浮现。

**待办属于具体某一天。** 翻到 27 日点 `+`，新建的就落在 27 日，不会跑到今天。这样才能补记昨天做过的事。

**拖动排序**，双击改文字，勾选标记完成。

**统计**分两块：上面四个指标块（总数、已完成、进行中、完成率），下面按日期折叠的历史。

## 订阅

**RSS 阅读器。** 双击标题栏切换过来。

**两级订阅源**——分组加叶子，比如 V2EX 下面挂十个板块。添加时按域名自动归组。

**OPML 导入导出**，方便从别的阅读器搬过来。

**连通性测试**，三个小圆点分别表示 DNS、HTTP、解析是否通过。抓不到时能直接看出卡在哪一步。

**正文在宿主里抓取**，因为大部分 feed 没有 `Access-Control-Allow-Origin`，浏览器直连会被 CORS 拦。

## 让 agent 管

两个工具，模型可以直接调用：

```js
glance_todo    list / add / complete / uncomplete / update / delete / clear_done
glance_feeds   list / add / remove / rename / import / export
```

所以你可以直接说「明天提醒我交电费」「把上周那条删掉」，它会落地到正确的那一天。

`add` 的日期参数支持这些写法：

| 写法 | 例子 |
|---|---|
| 相对日 | `今天` `明天` `后天` `昨天` `前天` |
| 天数偏移 | `+3` `3天后` `2天前` |
| 周几 | `周三` `下周一` `礼拜三` |
| 绝对日期 | `2026-12-05` `12-05` |

**改动是双向实时的。** agent 加了待办，面板上立刻出现；你在界面上勾选，agent 下次读取就能看到。

日期解析失败会明确报错，不会静默建成今天——不然你要到那天才发现任务没在。

## 外观

直接复用 DSH 的设计 token，所以它看起来是 Harness 的一部分，不像贴在旁边的第三方挂件。

面板可以拖动、可以调大小，位置和尺寸会记住。

## 已知限制

- 面板和 agent 工具都只支持 DSH（依赖它的页面注入和 `ctx.tools`）
- 正文净化是白名单，极端嵌套的 HTML 可能显示不完整

## License

MIT
