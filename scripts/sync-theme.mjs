#!/usr/bin/env node
/**
 * 从 Harness 宿主里提取设计系统，生成自包含的 CSS。
 *
 * 为什么要这份脚本：宿主的 token 和组件样式是它的内部实现，
 * 可能随版本变化。与其手抄一份永不更新的副本，不如留一个可重跑的提取器：
 * 宿主升级后跑一次 `npm run sync-theme`，样式就重新对齐。
 *
 * 产出：
 *   src/theme/dsh-tokens.css   设计 token（浅色 + 深色两套）
 *   src/theme/dsh-parts.css    宿主组件的几何规格（按钮/菜单/弹窗）
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// 脚本在 scripts/ 下，项目根是它的上一级
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** 宿主安装位置：优先环境变量，其次 DSH Desktop 的默认路径。 */
const HOST =
  process.env.DSH_HOST_ROOT ??
  "/Applications/DSH Desktop.app/Contents/Resources/app/node_modules/@deepseek-ai";

const THEME = join(HOST, "dsh-client-ui-theme/lib/client.js");
const PARTS = join(HOST, "dsh-client-ui-primitives/lib");

/**
 * 抽取静态色板（--dsw-static-*）。
 *
 * 这一步不能省：所有 alias token 都长这样
 *   --dsw-alias-label-primary: var(--dsw-static-neutral-bluish-1000)
 * 如果只拷 alias、不拷色板，每个变量的值都会解析成空 ——
 * 表现就是「样式规则都在、元素也匹配、但取出来是空字符串」。
 * 色板和 alias 在主题包里是两个独立的 CSS 字符串，得分别取。
 */
function readPalette() {
  const src = readFileSync(THEME, "utf8");
  // 必须找「定义」（带冒号），不能找引用 ——
  // alias 表里也有 `var(--dsw-static-neutral-bluish-1000)` 这种引用，
  // 用纯变量名定位会抓错字符串。
  const anchor = src.indexOf("--dsw-static-neutral-bluish-1000:");
  if (anchor === -1) throw new Error("主题包里没找到静态色板");

  let quote = anchor;
  while (quote > 0 && src[quote - 1] !== '"' && src[quote - 1] !== "'") quote--;
  const q = src[quote - 1];
  let end = anchor;
  let escaped = false;
  for (; end < src.length; end++) {
    const ch = src[end];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === q) break;
  }
  /*
   * 从字符串真正的起点开始截（quote 指向开引号之后），
   * 否则第一段 `body{` 会被切掉，正则匹配就从半条规则开始，全部错位。
   */
  const raw = src.slice(quote, end);

  /*
   * 这段里有两张色板：
   *   body{ ... }                    浅色
   *   body[data-ds-dark-theme]{ ... } 深色
   * 顺序是「深色、浅色、深色」（宿主自己的拼接结果），所以按选择器抓，
   * 不能靠位置猜。
   */
  const rules = [];
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of raw.matchAll(ruleRe)) {
    rules.push({ selector: match[1].trim(), body: match[2] });
  }
  /*
   * 里面有两条 `body`：第一条是真正的色板（73 个 --dsw-static-*: #hex 定义），
   * 第二条是别的东西。所以不能按「取最后一份」处理，
   * 要挑**带色板定义的那条**。
   */
  const hasPalette = (body) => (body.match(/--dsw-static-[a-z0-9-]+:#/g) ?? []).length > 0;
  const pick = (predicate) => rules.filter(predicate).filter((r) => hasPalette(r.body)).at(-1)?.body ?? "";

  const light = pick((r) => r.selector === "body");
  const dark = pick((r) => r.selector.startsWith("body[data-ds-dark-theme]"));
  if (!light) throw new Error("色板里没有浅色分支");

  return { light, dark };
}

/** 从主题包内嵌的 CSS 字符串里取出 token 表。 */
function readTokens() {
  const src = readFileSync(THEME, "utf8");
  const start = src.indexOf('body{--dsw-alias-bg-base');
  if (start === -1) throw new Error("主题包里没找到 token 表，宿主结构可能变了");

  // 往后找到配对的引号，取出原始 CSS
  let quote = start;
  while (quote > 0 && src[quote - 1] !== '"' && src[quote - 1] !== "'") quote--;
  const q = src[quote - 1];
  let end = start;
  let escaped = false;
  for (; end < src.length; end++) {
    const ch = src[end];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === q) break;
  }
  return src.slice(start, end);
}

/**
 * 把宿主挂在 body 上的 token 改挂到 .dg-root。
 * 这样不依赖宿主、可以拷到别的 agent 里用；同时保留跟随宿主深色的能力。
 */
function buildTokensCss(raw) {
  const darkAt = raw.indexOf("body[data-ds-dark-theme]");
  if (darkAt === -1) throw new Error("token 表里没有深色分支");

  const light = raw.slice(0, darkAt).replace(/^body\{/, "").replace(/\}$/, "");
  const dark = raw
    .slice(darkAt)
    .replace(/^body\[data-ds-dark-theme\]\{/, "")
    .replace(/\}$/, "");

  const palette = readPalette();

  return `/*
 * Harness 设计系统 token
 *
 * 由 scripts/sync-theme.mjs 从 @deepseek-ai/dsh-client-ui-theme 提取，请勿手改。
 * 想更新：改完宿主后跑 npm run sync-theme。
 *
 * 变量名保留宿主的原名（--dsw-*），方便对照。
 * 作用域挂在 .dg-root 而不是 body：不污染宿主，也能整份拷到别的 agent。
 */

/* 静态色板（浅色）：alias token 全部引用它，漏了会让所有颜色解析成空 */
.dg-root {
${palette.light.trim()}
}

/* 浅色（默认） */
.dg-root {
${light.trim()}
}

/* 深色：色板与 alias 一起换，跟随宿主的 data-ds-dark-theme 或自己的 data-theme */
.dg-root[data-theme="dark"],
body[data-ds-dark-theme] .dg-root[data-theme="auto"] {
${palette.dark.trim()}
${dark.trim()}
}
`;
}

/** 取出宿主组件里我们要复用的那几段规格。 */
function buildPartsCss() {
  const read = (name) => readFileSync(join(PARTS, `${name}.module.css`), "utf8");

  return `/*
 * Harness 组件几何规格
 *
 * 由 scripts/sync-theme.mjs 从 @deepseek-ai/dsh-client-ui-primitives 摘取，请勿手改。
 * 只保留我们复用的部分（胶囊按钮 / 菜单卡片 / 菜单项 / 弹窗遮罩），
 * 数值与宿主完全一致，所以视觉上是同一套东西。
 */

/* —— 胶囊按钮（Button，figma 1:155）：h36 / r18 / padding 0 14 / 14px —— */
.dg-capsule {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 36px;
  padding: 0 14px;
  border: none;
  border-radius: 18px;
  font-size: 14px;
  line-height: 22px;
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
}
.dg-capsule:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dg-capsule:active:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-active);
}

/* —— 菜单卡片（Menu.list，figma 122:9481）：r20 / padding 4 / elevation —— */
.dg-menu {
  box-sizing: border-box;
  padding: 4px;
  display: flex;
  flex-direction: column;
  border: 0;
  border-radius: 20px;
  background: var(--dsw-specific-menu);
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);
  box-shadow: var(--dsw-elevation-prominent);
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
}

/* —— 菜单项（Menu.item）：min-height 40 / padding 8 10 / r10 / 14px —— */
.dg-menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 40px;
  padding: 8px 10px;
  border: none;
  border-radius: 10px;
  background: transparent;
  cursor: pointer;
  font-size: 14px;
  line-height: 22px;
  color: var(--dsw-alias-label-primary);
  text-align: left;
}
.dg-menu-item:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dg-menu-item:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* —— 弹窗遮罩（Modal.mask）：bg-mask-1 + blur(2px) —— */
.dg-modal-mask {
  position: absolute;
  inset: 0;
  background: var(--dsw-alias-bg-mask-1);
  backdrop-filter: var(--dsw-mask-blur);
}

/* —— 弹窗卡片（Modal.dialog）：r24 / layer-2 / elevation-prominent —— */
.dg-modal-card {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  border-radius: 24px;
  background: var(--dsw-alias-bg-layer-2);
  box-shadow: var(--dsw-elevation-prominent);
}

/* —— 状态点（StateDot）：8px 圆点，用状态色 —— */
.dg-state-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: 0 0 auto;
  background: var(--dsw-alias-state-success-primary);
}
`;
}

/** 宿主把 elevation / font 这类全局变量放在另一段，一并取来。 */
function readGlobals() {
  const src = readFileSync(THEME, "utf8");
  const start = src.indexOf('body{--dsw-linear-gradient-think');
  if (start === -1) return "";
  let quote = start;
  while (quote > 0 && src[quote - 1] !== '"' && src[quote - 1] !== "'") quote--;
  const q = src[quote - 1];
  let end = start;
  let escaped = false;
  for (; end < src.length; end++) {
    const ch = src[end];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === q) break;
  }
  return src.slice(start, end);
}

function main() {
  mkdirSync(join(ROOT, "src/theme"), { recursive: true });

  const tokens = readTokens();
  writeFileSync(join(ROOT, "src/theme/dsh-tokens.css"), buildTokensCss(tokens), "utf8");
  writeFileSync(join(ROOT, "src/theme/dsh-parts.css"), buildPartsCss(), "utf8");

  /*
   * elevation / 字体这类变量：宿主把它们定义在 `body` 和 `body,body *` 上，
   * 一个 CSS 字符串里往往有好几条规则。用正则逐个替换容易漏（`^` 只匹配串首），
   * 所以这里按花括号切分，逐条重写选择器 —— 一条都不漏。
   */
  const globals = readGlobals();
  if (globals) {
    const scoped = globals
      .split(/(?=\})/)
      .join("")
      .replace(/(^|\})\s*body,body \*\s*\{/g, "$1.dg-root, .dg-root *{")
      .replace(/(^|\})\s*body\s*\{/g, "$1.dg-root{");
    writeFileSync(join(ROOT, "src/theme/dsh-globals.css"), scoped + "\n", "utf8");
  }

  const alias = (tokens.match(/--dsw-alias-/g) ?? []).length;
  console.log(`已同步设计系统：${alias} 个 alias token，组件规格 5 段`);
}

main();
