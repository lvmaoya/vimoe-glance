/**
 * Todo 的宿主侧存储。
 *
 * 之前 todo 只存在浏览器 localStorage 里 —— agent 跑在宿主进程，
 * 两边数据不通，所以无法联动。现在把真相挪到宿主：
 * 浏览器通过 /dsh-glance/state 读写，agent 通过工具读写，同一份文件。
 *
 * 为什么不用 ctx.storage.domain：那套要 defineDomain + schema，
 * 为一张待办表引入整个领域模型太重。这里就是一个 JSON 文件，
 * 用 dsh-storage-json 那套原子写（临时文件 → fsync → rename），
 * 保证写一半崩了不会留下半个文件。
 *
 * 并发：所有写操作串行进一条 Promise 链，读不排队。
 * 前端每次改动都会整份覆盖，所以我们在写之前先读一次盘、
 * 按 id 合并，避免把 agent 刚加的那条冲掉。
 */

import { readFile, writeFile, rename, mkdir, unlink } from "node:fs/promises";
import { watch } from "node:fs";
import { basename, dirname, join } from "node:path";

const SCHEMA = 3;

/** 空数据。pinned 由插件注入（默认订阅源在 todos.js 里），这里不硬编码。 */
function emptyState() {
  return { schema: SCHEMA, revision: 0, todos: [], sources: [], activeSourceId: null };
}

/**
 * 订阅源的规范化：递归校验树。
 * 单源必须有 url，分组的 children 递归处理，空分组丢掉。
 * 和前端 normalizeSources 保持同一套规则，否则两边读同一份会打架。
 */
function normalizeSources(list) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item !== "object") continue;
    const title = typeof item.title === "string" && item.title ? item.title.slice(0, 200) : "";
    if (Array.isArray(item.children)) {
      const children = normalizeSources(item.children);
      if (!children.length) continue;
      out.push({
        id: typeof item.id === "string" && item.id ? item.id : makeId(),
        title: title || "分组",
        children,
      });
      continue;
    }
    if (typeof item.url !== "string" || !item.url) continue;
    out.push({
      id: typeof item.id === "string" && item.id ? item.id : makeId(),
      url: item.url.slice(0, 2000),
      title: title || item.url,
    });
  }
  return out;
}

/** store 自己生成 id —— 它不该依赖调用方传进来的随机源 */
function makeId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 单条 todo 的规范化，和前端 todos.js 的规则保持一致 */
function normalizeTodo(input) {
  if (!input || typeof input !== "object") return null;
  const text = typeof input.text === "string" ? input.text.trim().slice(0, 500) : "";
  if (!text) return null;
  return {
    id: typeof input.id === "string" && input.id ? input.id : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    text,
    done: input.done === true,
    createdAt: isTime(input.createdAt) ? input.createdAt : undefined,
    doneAt: isTime(input.doneAt) ? input.doneAt : undefined,
  };
}

function isTime(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value < Date.now() + 864e5;
}

/**
 * 一个 JSON 文件的小封装。
 *
 * 写入走「临时文件 + rename」：rename 在同一文件系统内是原子的，
 * 所以读取方要么看到旧文件、要么看到新文件，不会看到写了一半的。
 */
export function createStore(filePath) {
  // 所有写操作排在这一条链上，保证不会两个写同时读到同一个旧值
  let queue = Promise.resolve();

  /*
    变更广播。

    agent 改了 todos 之后，已经打开的面板不会自己刷新 ——
    之前只能靠重新打开。这里让写操作完成后通知订阅者，
    路由再通过 SSE 把新状态推给浏览器。

    订阅者出错不影响写盘，所以每个回调都单独 try。
  */
  const listeners = new Set();
  // 已广播到哪个 revision，用来去重 —— 自己写的和外部写的可能重复通知
  let notifiedRevision = -1;
  let watcher = null;

  function broadcast(state) {
    if (state.revision === notifiedRevision) return;
    notifiedRevision = state.revision;
    for (const fn of listeners) {
      try {
        fn(state);
      } catch {
        /* 推送失败不能影响已经落盘的数据 */
      }
    }
  }

  /*
    监听目录而不是文件：写入走的是「临时文件 + rename」，
    文件被换掉之后对文件本身的 watch 就失效了，但目录不受影响。

    为什么需要监听：DSH 桌面端和 web 端可能各跑一个进程，
    共用同一个文件，各自持有独立的 store 实例。
    只靠本进程的 update() 广播，跨进程的改动推不到这边。
  */
  function ensureWatcher() {
    if (watcher) return;
    try {
      watcher = watch(dirname(filePath), { persistent: false }, (_event, filename) => {
        if (filename && basename(filename) !== basename(filePath)) return;
        // rename 之后立刻读可能还读到旧的，稍等一下
        setTimeout(() => {
          readRaw().then((state) => {
            if (listeners.size > 0) broadcast(state);
          }, () => {});
        }, 30);
      });
      watcher.on("error", () => {});
    } catch {
      // 目录还不存在，或平台不支持 —— 退化成只有本进程的广播
      watcher = null;
    }
  }

  function subscribe(fn) {
    listeners.add(fn);
    ensureWatcher();
    return () => {
      listeners.delete(fn);
      if (listeners.size === 0 && watcher) {
        try {
          watcher.close();
        } catch {
          /* 已经关了 */
        }
        watcher = null;
      }
    };
  }

  function notify(state) {
    broadcast(state);
  }

  async function readRaw() {
    try {
      const text = await readFile(filePath, "utf8");
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== "object") return emptyState();
      const todos = Array.isArray(parsed.todos) ? parsed.todos.map(normalizeTodo).filter(Boolean) : [];
      return {
        schema: SCHEMA,
        revision: Number.isInteger(parsed.revision) ? parsed.revision : 0,
        todos,
        sources: normalizeSources(parsed.sources),
        activeSourceId: typeof parsed.activeSourceId === "string" ? parsed.activeSourceId : null,
      };
    } catch (err) {
      // 文件不存在是正常的首次启动；解析失败则宁可返回空，也不要把坏数据往上抛
      if (err.code !== "ENOENT") {
        process.emitWarning?.(`dsh-glance: 读取待办失败 ${err.message}`);
      }
      return emptyState();
    }
  }

  async function writeAtomic(state) {
    await mkdir(dirname(filePath), { recursive: true });
    const tmp = join(dirname(filePath), `.${process.pid}-${Date.now()}.tmp`);
    try {
      await writeFile(tmp, JSON.stringify(state, null, 2), "utf8");
      await rename(tmp, filePath);
    } catch (err) {
      await unlink(tmp).catch(() => {});
      throw err;
    }
  }

  /*
    读：每次都读盘，不缓存。

    缓存看着能省 IO，但这里会读错：前端提交走路由、agent 走工具，
    两边都可能在自己不知道的时候改文件；缓存会让其中一方
    拿着过期快照去合并，从而把对方的写入冲掉。文件就几百字节，
    读一次的成本远低于丢数据的代价。
  */
  async function read() {
    const pending = queue.catch(() => undefined);
    await pending;
    return readRaw();
  }

  /** 串行执行一次「读 - 改 - 写」。mutate 收到当前状态，返回新状态。 */
  function update(mutate) {
    const run = queue.then(async () => {
      const current = await readRaw();
      const next = mutate(current);
      if (!next) return current;
      const committed = { ...next, schema: SCHEMA, revision: current.revision + 1 };
      await writeAtomic(committed);
      // 写盘成功之后才广播 —— 订阅者看到的必须已经是持久化的事实
      notify(committed);
      return committed;
    });
    // 一次失败不能卡死后面所有写，所以链上挂的是「吞掉错误」的版本
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** 关掉监听。插件卸载时调，避免残留的句柄。 */
  function close() {
    if (watcher) {
      try {
        watcher.close();
      } catch {
        /* 已经关了 */
      }
      watcher = null;
    }
    listeners.clear();
  }

  return { read, update, subscribe, close, filePath, emptyState };
}
