# 发布到 DSH 1024Store

市场做**只读静态校验**：不装依赖、不执行插件代码，只检查文件树和 manifest。
所以能不能上架，在推送前就能确定。

```bash
node scripts/preflight.mjs    # 29 项，模拟市场的校验逻辑
```

全部通过再往下走。

## 一、发布到 npm（解锁一键安装）

商店只从 npm 安装。不发 npm 的话，插件会被收录，但只有仓库链接、
**没有安装命令**。

```bash
npm login                 # 一次性
npm publish --access public
```

发布后核对：

```bash
npm view dsh-glance dsh.bundle
# 应输出 { patch: './cordis.patch.yml' }
```

包内容可以先用 `npm pack --dry-run` 确认。`files` 是白名单，
开发用的脚本、源码之外的杂项不会进包。

## 二、加 GitHub topic（自动收录）

仓库页 → About 旁的齿轮 → Topics 加：

```
dsh-plugin
deepseek-harness
dsh
```

抓取服务会扫描带 `dsh-plugin` topic 的公开仓库，静态校验通过后自动
收录。这一步零 PR，成本最低。

## 三、提 catalog PR（人工精选）

目录仓库是 [imsai-sh/awesome-deepseek-harness-plugins](https://github.com/imsai-sh/awesome-deepseek-harness-plugins)。

1. Fork，基于默认分支开新分支
2. 只新增**一个**文件：`catalog/plugins/lvmaoya--vimoe-glance.json`

```json
{
  "$schema": "../schema/plugin.schema.json",
  "id": "lvmaoya/vimoe-glance",
  "name": "vimoe-glance",
  "repository": "https://github.com/lvmaoya/vimoe-glance",
  "category": "ui",
  "description": {
    "en": "A floating panel opened with Option-V: day-based todos and an RSS reader, with bidirectional agent access through two tools.",
    "zh": "按 ⌥V 呼出的浮窗：按天浏览的待办和 RSS 阅读器，通过两个工具与 agent 双向读写。"
  },
  "added": "2026-11-30"
}
```

文件名规则：`owner/repository` → `/` 换成 `--`，各段小写并把非字母数字
折成 `-`。

3. **不要**改 README、workflow 或脚本 —— 它们是 CI 生成的投影，
   改了就过不了 `static-review`
4. PR 标题：`catalog: add lvmaoya/vimoe-glance`
5. 通过 `Plugin submission review / static-review` 后自动 squash 合并，
   然后 CI 自动同步到 [deepseek1024.com](https://deepseek1024.com/)

## 四、发版

```bash
npm version patch         # 或 minor / major
node scripts/preflight.mjs
npm publish --access public
git push --follow-tags
```

记得重新构建并提交 `dist/client.js` —— 它在版本控制里，忘了构建
就等于发布旧产物。

## 检查清单

- [ ] `node scripts/preflight.mjs` 全过
- [ ] `dist/client.js` 是最新的（改过 `src/` 就要重建）
- [ ] `npm view dsh-glance version` 是新版本
- [ ] 仓库加了 `dsh-plugin` topic
- [ ] About 写了描述、填了 Homepage
- [ ] 打了 release tag 并写了 notes
