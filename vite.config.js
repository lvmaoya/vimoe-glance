import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * 把整份产物内联进一个 IIFE 文件。
 *
 * 宿主只有「单文件 <script src>」这一条注入通道，不能再有额外的 JS/CSS 请求，
 * 所以 JS 与 CSS 必须合并进同一个文件，CSS 用 <style> 注入。
 *
 * 产物固定写到 dist/client.js；插件根目录的 client.js 是源文件，绝不覆盖。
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
        "(function(){try{var s=document.createElement('style');s.id='__dg_style';s.textContent=" +
        JSON.stringify(css) +
        ";document.head.appendChild(s)}catch(e){}})();";
      this.emitFile({
        type: "asset",
        fileName: "client.js",
        source:
          "/* V 站速记 — 构建产物，请勿手改；源码在 src/ */\n" +
          "(function(){\n" +
          styleTag +
          "\n" +
          js +
          "\n})();\n",
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), singleFile()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    target: "es2020",
    cssCodeSplit: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
  define: { "process.env.NODE_ENV": '"production"' },
});
