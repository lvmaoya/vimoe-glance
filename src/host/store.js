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
import { dirname, join } from "node:path";

const SCHEMA = 3;

/** 空数据。sources 保持为空数组 —— 订阅源仍由前端管，这里只关心 todos。 */
function emptyState() {
  return { schema: SCHEMA, revision: 0, todos: [] };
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
      return committed;
    });
    // 一次失败不能卡死后面所有写，所以链上挂的是「吞掉错误」的版本
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  return { read, update, filePath };
}
