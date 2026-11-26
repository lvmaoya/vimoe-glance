import { createRoot } from "react-dom/client";
import { Panel } from "./components/Panel";
import "./styles.css";

/**
 * 注入入口。
 *
 * 宿主是别人家的页面，所以：
 *   1. 自己建容器、自己挂 root，不碰宿主已有节点；
 *   2. 重复注入时复用（二次加载不会叠出两个小窗）；
 *   3. 全程 try/catch，加载失败静默，绝不连累宿主。
 */
const CONTAINER_ID = "__dg_mount";

function boot() {
  if (typeof document === "undefined") return;

  let host = document.getElementById(CONTAINER_ID);
  if (host && host.dataset.mounted === "1") return;
  if (!host) {
    host = document.createElement("div");
    host.id = CONTAINER_ID;
    document.body.appendChild(host);
  }
  host.dataset.mounted = "1";

  createRoot(host).render(<Panel />);
}

try {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
} catch {
  /* 静默：宁可插件不出现，也不能影响宿主 */
}
