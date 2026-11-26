import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DIST_FILE = fileURLToPath(new URL("./dist/client.js", import.meta.url));
const OUT_FILE = fileURLToPath(new URL("./client.js", import.meta.url));
const DIST_DIR = fileURLToPath(new URL("./dist", import.meta.url));

/**
 * 把整份产物内联进一个 IIFE 文件。
 * 宿主只有「单文件 <script src>」这一条注入通道，不能再有额外的 JS/CSS 请求，
 * 所以 JS 与 CSS 必须合并成同一个文件，CSS 用 <style> 注入。
 */
function singleFile() {
  return {
    name: "dg-single-file",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      let js = "";
      let css = "";
      for (const [name, item] of Object.entries(bundle)) {
        if (item.type === "chunk") js += item.code;
        else if (name.endsWith(".css")) css += item.source;
        delete bundle[name];
      }
      const styleTag =
        "(function(){try{var s=document.createElement('style');s.textContent=" +
        JSON.stringify(css) +
        ";document.head.appendChild(s)}catch(e){}})();";
      this.emitFile({
        type: "asset",
        fileName: "client.js",
        source: "(function(){\n" + styleTag + "\n" + js + "\n})();\n",
      });
    },
    // dist/client.js 复制到插件根目录（index.js 读的就是根目录那个），再清理 dist
    closeBundle() {
      writeFileSync(OUT_FILE, readFileSync(DIST_FILE));
      rmSync(DIST_DIR, { recursive: true, force: true });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), singleFile()],
  build: {
    sourcemap: false,
    target: "es2020",
    cssCodeSplit: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
  define: { "process.env.NODE_ENV": '"production"' },
});
