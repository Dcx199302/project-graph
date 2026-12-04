// @vitest-environment jsdom

import { Project } from "@/core/Project";
import { onNewDraft, onOpenFile } from "@/core/service/GlobalMenu";
import { isWelcomeTab } from "@/core/Tab";
import { TabWorkspace } from "@/core/TabWorkspace";
import { activeTabAtom, store, tabsAtom } from "@/state";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { URI } from "vscode-uri";
import WelcomeWindow from "./WelcomeWindow";

vi.mock("@/components/ui/dialog", () => ({ Dialog: {} }));
vi.mock("@/components/ui/markdown", () => ({ default: () => null }));
vi.mock("@/core/Project", async () => {
  const { Tab } = await import("@/core/Tab");
  return {
    Project: class extends Tab {
      readonly stage = [];
      readonly isDraft = true;

      constructor(readonly uri: URI) {
        super({});
      }

      getComponent = () => () => null;
    },
  };
});
vi.mock("@/core/service/AssetsRepository", () => ({ AssetsRepository: {} }));
vi.mock("@/core/service/GlobalMenu", () => ({ onNewDraft: vi.fn(), onOpenFile: vi.fn() }));
vi.mock("@/core/service/Settings", () => ({ Settings: {} }));
vi.mock("@/core/service/Telemetry", () => ({ Telemetry: {} }));
vi.mock("@/core/service/Tutorials", () => ({ Tutorials: { isFinished: async () => true } }));
vi.mock("@/core/service/dataFileService/RecentFileManager", () => ({
  RecentFileManager: { sortTimeRecentFiles: async () => {}, getRecentFiles: async () => [] },
}));
vi.mock("@/utils/platform", () => ({ isMac: false }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "1.0" }));
const { dropListener } = vi.hoisted(() => ({
  dropListener: { current: undefined as ((event: { payload: { kind: string; paths: string[] } }) => void) | undefined },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (_event: string, callback: NonNullable<typeof dropListener.current>) => {
    dropListener.current = callback;
    return () => {
      if (dropListener.current === callback) dropListener.current = undefined;
    };
  },
}));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: async () => new Response("[]") }));
vi.mock("i18next", () => ({ default: { t: (key: string) => key } }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("./RecentFilesWindow", () => ({ default: { open: vi.fn() } }));
vi.mock("./SettingsWindow", () => ({ default: { open: vi.fn() } }));

it("keeps a single welcome tab until a file or draft is opened", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  const welcome = WelcomeWindow.open();

  try {
    expect(WelcomeWindow.open()).toBe(welcome);
    expect(isWelcomeTab(welcome)).toBe(true);
    expect(welcome.layout).toBe("docked");
    expect(store.get(tabsAtom)).toEqual([welcome]);
    await act(async () => root.render(createElement(welcome.getComponent())));

    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(welcome.closing).toBe(false);
    expect(onNewDraft).not.toHaveBeenCalled();

    vi.mocked(onOpenFile).mockResolvedValue(undefined);
    await act(async () => node.querySelector<HTMLButtonElement>('[aria-label="openFile"]')!.click());
    expect(onOpenFile).toHaveBeenCalledOnce();
    expect(store.get(activeTabAtom)).toBe(welcome);
    expect(welcome.closing).toBe(false);

    const draft = new Project(URI.parse("draft:10"));
    TabWorkspace.open(draft);
    WelcomeWindow.open();
    await act(async () => node.querySelector<HTMLButtonElement>('[aria-label="newDraft"]')!.click());
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(onNewDraft).not.toHaveBeenCalled();
    expect(store.get(tabsAtom)).toEqual([draft]);
    expect(store.get(activeTabAtom)).toBe(draft);

    const dropWelcome = WelcomeWindow.open();
    await act(async () => root.render(createElement(dropWelcome.getComponent())));
    const filePath = "/dragged.prg";
    vi.mocked(onOpenFile).mockClear().mockResolvedValue(draft);
    dropListener.current!({ payload: { kind: "drop", paths: ["/ignored.png", filePath] } });
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(onOpenFile).toHaveBeenCalledExactlyOnceWith(URI.file(filePath), "拖拽prg文件到欢迎页");
    expect(store.get(tabsAtom)).toEqual([draft]);
  } finally {
    await act(async () => root.unmount());
    node.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
