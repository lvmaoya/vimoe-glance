/**
 * 给 agent 用的订阅源工具。
 *
 * 和 glance_todo 分开而不是塞进同一个工具：两者的领域不同，
 * 模型看到 "glance_todo" 就知道是待办，"glance_feeds" 是订阅源。
 * 合起来会让 description 变成一锅粥，参数也会互相干扰。
 *
 * 复用 src/lib/tree.js 的纯函数 —— 它们是环境无关的（不用 DOM、不用 localStorage），
 * 宿主侧直接 import 就行。这样"同域名自动归组"这类规则只有一份实现，
 * agent 添加和界面添加走的是同一套逻辑。
 */

import { addSourceAuto, flatten, isGroup, mergeImported } from "../lib/tree.js";

/** 与前端一致的新 id */
function makeId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * 把各种宿主状态里可能出现的 sources 补齐。
 * 老文件没有 sources 字段时返回空数组，由调用方决定要不要铺默认源。
 */
function sourcesOf(state) {
  return Array.isArray(state?.sources) ? state.sources : [];
}

/** 给模型看的扁平列表：分组也列出来，但标明它是分组 */
function view(nodes) {
  return flatten(nodes).map((row) => ({
    id: row.id,
    title: row.node.title,
    depth: row.depth,
    group: isGroup(row.node),
    // 分组没有 url，用空串而不是省略 —— 模型更容易处理固定字段
    url: isGroup(row.node) ? "" : row.node.url,
    parentId: row.parentId ?? "",
  }));
}

export function createFeedTools(store, { getDefaults } = {}) {
  const FEED = {
    type: "object",
    properties: {
      id: { type: "string" },
      title: { type: "string" },
      depth: { type: "number" },
      group: { type: "boolean" },
      url: { type: "string" },
      parentId: { type: "string" },
    },
    required: ["id", "title", "depth", "group", "url", "parentId"],
    additionalProperties: false,
  };

  const OUTPUT = {
    schema: {
      type: "object",
      properties: {
        ok: { type: "boolean" },
        message: { type: "string" },
        feeds: { type: "array", items: FEED },
        opml: { type: "string" },
      },
      required: ["ok", "message"],
      additionalProperties: false,
    },
    // render 必须返回 content 数组，不能是字符串
    render: (_args, value) => {
      const body = Array.isArray(value.feeds) && value.feeds.length > 0
        ? `${value.message}\n${value.feeds
            .map((f) => `${"  ".repeat(f.depth)}${f.group ? "▸" : "·"} ${f.title}${f.url ? ` — ${f.url}` : ""}`)
            .join("\n")}`
        : value.message;
      // 导出时把 OPML 原文一并给模型看，否则它拿不到结果
      return [{ type: "text", text: value.opml ? `${body}\n\n${value.opml}` : body }];
    },
  };

  return [
    {
      name: "glance_feeds",
      description:
        "Read and change the user's glance RSS feed sources (the 订阅源 tab in the DSH settings panel). " +
        "Actions: list (show the whole tree), add (add one or more feed URLs; same-host feeds are auto-grouped), " +
        "remove (delete by id), rename (change a group or feed title), " +
        "import (merge an OPML document; duplicates by url are skipped), " +
        "export (return the current sources as OPML). " +
        "Adding a feed does NOT fetch or verify it — use the panel's connectivity test for that.",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["list", "add", "remove", "rename", "import", "export"],
            description: "What to do.",
          },
          feeds: {
            type: "array",
            description:
              "For action=add: feeds to add. Each needs a url; title is optional (defaults to the url's last path segment).",
            items: {
              type: "object",
              properties: {
                url: { type: "string" },
                title: { type: "string" },
              },
              required: ["url"],
              additionalProperties: false,
            },
          },
          ids: {
            type: "array",
            items: { type: "string" },
            description: "For action=remove: source ids to delete.",
          },
          id: { type: "string", description: "For action=rename: the id to rename." },
          title: { type: "string", description: "For action=rename: the new title." },
          opml: { type: "string", description: "For action=import: the OPML document text." },
        },
        required: ["action"],
        additionalProperties: false,
      },
      output: OUTPUT,
      async execute(args) {
        const action = args.action;

        /** 读当前状态；sources 为空时用默认源铺一份，避免 agent 看到空列表 */
        const load = async () => {
          const state = await store.read();
          if (sourcesOf(state).length === 0 && typeof getDefaults === "function") {
            return { ...state, sources: getDefaults() };
          }
          return state;
        };

        if (action === "list") {
          const state = await load();
          const feeds = view(sourcesOf(state));
          return { ok: true, message: `共 ${feeds.length} 个条目（含分组）`, feeds };
        }

        if (action === "add") {
          const input = Array.isArray(args.feeds) ? args.feeds : [];
          const clean = input
            .map((f) => {
              const url = typeof f?.url === "string" ? f.url.trim() : "";
              if (!url) return null;
              // 标题没给就取路径最后一段 —— 同域名多个源时才区分得开
              let title = typeof f.title === "string" ? f.title.trim() : "";
              if (!title) {
                try {
                  const segments = new URL(url).pathname.split("/").filter(Boolean);
                  title = segments[segments.length - 1] || new URL(url).hostname;
                } catch {
                  title = url;
                }
              }
              return { id: makeId(), url, title: title.slice(0, 200) };
            })
            .filter(Boolean);

          if (clean.length === 0) {
            return { ok: false, message: "没有可添加的源（feeds 里没有合法 url）", feeds: view(sourcesOf(await load())) };
          }

          // 已在列表里的 url 跳过，避免重复
          let skipped = 0;
          const state = await store.update((current) => {
            const base = sourcesOf(current).length === 0 && typeof getDefaults === "function"
              ? getDefaults()
              : sourcesOf(current);
            const existing = new Set(flatten(base).filter((r) => !isGroup(r.node)).map((r) => r.node.url));
            let nodes = base;
            for (const feed of clean) {
              if (existing.has(feed.url)) {
                skipped += 1;
                continue;
              }
              existing.add(feed.url);
              nodes = addSourceAuto(nodes, feed, makeId);
            }
            return { ...current, sources: nodes, activeSourceId: current.activeSourceId ?? null };
          });

          const added = clean.length - skipped;
          return {
            ok: added > 0,
            message: added > 0
              ? `已添加 ${added} 个源${skipped ? `（跳过 ${skipped} 个重复）` : ""}`
              : `全部 ${skipped} 个都已存在，没有新增`,
            feeds: view(sourcesOf(state)),
          };
        }

        if (action === "remove") {
          const ids = new Set((Array.isArray(args.ids) ? args.ids : []).filter((x) => typeof x === "string"));
          if (ids.size === 0) {
            return { ok: false, message: "缺少 ids", feeds: view(sourcesOf(await load())) };
          }
          let removed = 0;
          const state = await store.update((current) => {
            const prune = (nodes) => {
              const out = [];
              for (const node of nodes ?? []) {
                if (ids.has(node.id)) {
                  removed += 1;
                  continue;
                }
                if (isGroup(node)) {
                  const children = prune(node.children);
                  // 子项全被删掉的分组也一并移除
                  if (children.length === 0) continue;
                  out.push({ ...node, children });
                  continue;
                }
                out.push(node);
              }
              return out;
            };
            const next = prune(sourcesOf(current));
            return { ...current, sources: next };
          });
          return {
            ok: removed > 0,
            message: removed > 0 ? `已删除 ${removed} 个条目` : "没找到匹配的 id",
            feeds: view(sourcesOf(state)),
          };
        }

        if (action === "rename") {
          const id = typeof args.id === "string" ? args.id : "";
          const title = typeof args.title === "string" ? args.title.trim().slice(0, 200) : "";
          if (!id || !title) {
            return { ok: false, message: "rename 需要 id 和 title", feeds: view(sourcesOf(await load())) };
          }
          let hit = false;
          const state = await store.update((current) => ({
            ...current,
            sources: (() => {
              const walk = (nodes) =>
                (nodes ?? []).map((node) => {
                  if (node.id === id) {
                    hit = true;
                    return { ...node, title };
                  }
                  return isGroup(node) ? { ...node, children: walk(node.children) } : node;
                });
              return walk(sourcesOf(current));
            })(),
          }));
          return {
            ok: hit,
            message: hit ? `已重命名为「${title}」` : "没找到该 id",
            feeds: view(sourcesOf(state)),
          };
        }

        if (action === "import") {
          const xml = typeof args.opml === "string" ? args.opml : "";
          if (!xml.trim()) {
            return { ok: false, message: "opml 是空的", feeds: view(sourcesOf(await load())) };
          }
          // 动态引入：opml 解析只在用到时加载，不拖慢启动
          const { parseOpml } = await import("../lib/opml.js");
          const imported = parseOpml(xml);
          if (imported.length === 0) {
            return { ok: false, message: "OPML 里没有解析出任何订阅源", feeds: view(sourcesOf(await load())) };
          }
          const state = await store.update((current) => {
            const base = sourcesOf(current).length === 0 && typeof getDefaults === "function"
              ? getDefaults()
              : sourcesOf(current);
            return { ...current, sources: mergeImported(base, imported, makeId) };
          });
          return {
            ok: true,
            message: `已导入，现有 ${view(sourcesOf(state)).length} 个条目`,
            feeds: view(sourcesOf(state)),
          };
        }

        // export
        {
          const state = await load();
          const { buildOpml } = await import("../lib/opml.js");
          const opml = buildOpml(sourcesOf(state), "glance feeds");
          return {
            ok: true,
            message: `已导出 OPML（${opml.length} 字符）`,
            feeds: view(sourcesOf(state)),
            opml,
          };
        }
      },
    },
  ];
}
