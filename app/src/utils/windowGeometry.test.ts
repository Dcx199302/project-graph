// @vitest-environment jsdom

import { beforeEach, expect, it, vi } from "vitest";

const { isFullscreen, restoreStateCurrent } = vi.hoisted(() => ({
  isFullscreen: vi.fn<() => Promise<boolean>>(),
  restoreStateCurrent: vi.fn<() => Promise<void>>(),
}));

vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ isFullscreen }) }));
vi.mock("@tauri-apps/plugin-window-state", () => ({
  restoreStateCurrent,
  StateFlags: { SIZE: 1, POSITION: 2, MAXIMIZED: 4 },
}));

beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.resetModules();
});

it("restores window geometry once across page reloads", async () => {
  isFullscreen.mockResolvedValue(false);
  const initial = await import("./windowGeometry");
  await initial.restoreWindowGeometryOnLaunch();

  vi.resetModules();
  const reloaded = await import("./windowGeometry");
  await reloaded.restoreWindowGeometryOnLaunch();
  expect(restoreStateCurrent).toHaveBeenCalledExactlyOnceWith(initial.WINDOW_GEOMETRY_FLAGS);
});

it("does not apply a saved frame to a full-screen window", async () => {
  isFullscreen.mockResolvedValue(true);
  const { restoreWindowGeometryOnLaunch } = await import("./windowGeometry");
  await restoreWindowGeometryOnLaunch();
  isFullscreen.mockResolvedValue(false);
  await restoreWindowGeometryOnLaunch();
  expect(restoreStateCurrent).not.toHaveBeenCalled();
});
