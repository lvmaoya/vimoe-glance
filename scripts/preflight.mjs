#!/usr/bin/env node
/**
 * 发布前自检。
 *
 * 市场（1024 Store / awesome 目录）做的是**只读静态校验**：不装依赖、
 * 不执行插件代码，只看文件树和 manifest。所以本地把同样的检查跑一遍，
 * 就能提前知道 PR 会不会被拒。
 *
 *     node scripts/preflight.mjs
 *
 * 只读，不改任何文件。
 */
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = "") => {
  if (cond) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
};

const readJson = (rel) => JSON.parse(readFileSync(join(ROOT, rel), "utf8"));
const has = (rel) => existsSync(join(ROOT, rel));

console.log("\n【包清单】");
const pkg = readJson("package.json");
ok("有 package.json", true);
ok("name 非空", typeof pkg.name === "string" && pkg.name.length > 0, String(pkg.name));
ok("version 合法", /^\d+\.\d+\.\d+/.test(pkg.version ?? ""), String(pkg.version));
ok("license 已声明", Boolean(pkg.license), String(pkg.license));
ok("未标记 private", pkg.private !== true);
ok("main 指向 index.js", pkg.main === "index.js", String(pkg.main));

console.log("\n【市场硬性要求】");
const patch = pkg.dsh?.bundle?.patch;
ok("声明了 dsh.bundle.patch", typeof patch === "string" && patch.length > 0, String(patch));
if (typeof patch === "string") {
  const rel = patch.replace(/^\.\//, "");
  ok("patch 文件真实存在", has(rel), rel);
  if (has(rel)) {
    const body = readFileSync(join(ROOT, rel), "utf8");
    ok("patch 非空", body.trim().length > 0);
    ok("patch 里有 insert", body.includes("insert"));
    ok("patch 引用包名而非绝对路径", body.includes(pkg.name), body.slice(0, 80));
    ok("patch 不含本机绝对路径", !/file:\/\/\//.test(body), "含 file:///");
  }
}

console.log("\n【npm 发布内容】");
const files = pkg.files ?? [];
ok("files 是白名单", Array.isArray(files) && files.length > 0);
for (const need of ["index.js", "cordis.patch.yml", "dist/client.js", "src/host", "src/lib"]) {
  ok(`files 含 ${need}`, files.includes(need), files.join(","));
}
ok("产物已构建", has("dist/client.js"), "先跑 npm run build");

console.log("\n【运行时可加载】");
try {
  const mod = await import(join(ROOT, "index.js"));
  ok("导出 name", typeof mod.name === "string" && mod.name.length > 0, String(mod.name));
  ok("导出 apply", typeof mod.apply === "function");
  ok("未导出 inject", mod.inject === undefined);
} catch (err) {
  ok("index.js 可加载", false, err.message);
}

console.log("\n【展示元数据】");
for (const loc of ["locale/zh.json", "locale/en.json"]) {
  if (!has(loc)) {
    ok(`${loc} 存在`, false);
    continue;
  }
  const data = readJson(loc);
  ok(`${loc} 有 name`, typeof data.name === "string" && data.name.length > 0);
  ok(`${loc} 有 description`, typeof data.description === "string" && data.description.length > 10);
}
ok("README 存在", has("README.md"));
ok("LICENSE 存在", has("LICENSE"));

console.log("\n【敏感信息】");
const suspects = [];
for (const rel of ["index.js", "package.json", "cordis.patch.yml", "README.md"]) {
  if (!has(rel)) continue;
  const body = readFileSync(join(ROOT, rel), "utf8");
  if (/npm_[A-Za-z0-9]{36}/.test(body)) suspects.push(`${rel}: npm token`);
  if (/ghp_[A-Za-z0-9]{36}/.test(body)) suspects.push(`${rel}: GitHub token`);
  if (/\/Users\/[a-z]+\//.test(body) && rel !== "README.md") suspects.push(`${rel}: 本机路径`);
}
ok("无令牌或本机路径泄漏", suspects.length === 0, suspects.join(", "));

console.log(`\n结果: ${pass} 通过 / ${fail} 失败\n`);
process.exit(fail > 0 ? 1 : 0);
