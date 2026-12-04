import { getCurrentWindow } from "@tauri-apps/api/window";
import { restoreStateCurrent, StateFlags } from "@tauri-apps/plugin-window-state";

export const WINDOW_GEOMETRY_FLAGS = StateFlags.SIZE | StateFlags.POSITION | StateFlags.MAXIMIZED;

export async function restoreWindowGeometryOnLaunch(): Promise<void> {
  // Vite 整页刷新会重新执行入口脚本，但仍使用同一个原生窗口。
  const key = "pg-window-geometry-initialized";
  if (sessionStorage.getItem(key)) return;
  sessionStorage.setItem(key, "1");

  if (!(await getCurrentWindow().isFullscreen())) {
    await restoreStateCurrent(WINDOW_GEOMETRY_FLAGS);
  }
}
