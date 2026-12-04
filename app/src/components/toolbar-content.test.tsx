// @vitest-environment jsdom

import { Project } from "@/core/Project";
import { KeyBindsUI } from "@/core/service/controlService/shortcutKeysEngine/KeyBindsUI";
import { allKeyBinds } from "@/core/service/controlService/shortcutKeysEngine/shortcutKeysRegister";
import { Settings } from "@/core/service/Settings";
import { TabWorkspace } from "@/core/TabWorkspace";
import { activeTabAtom, isClassroomModeAtom, store, workspacePanelAtom } from "@/state";
import { Color } from "@graphif/data-structures";
import { createStore, Provider, useAtomValue } from "jotai";
import {
  AlignStartHorizontal,
  Brush,
  Columns3,
  DiamondMinus,
  DiamondPlus,
  GitBranch,
  GripHorizontal,
  GripVertical,
  Hand,
  ListTree,
  Minus,
  MousePointer2,
  Package,
  Plus,
  Rows3,
  VectorSquare,
} from "lucide-react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parse } from "yaml";
import ToolbarContent, { CanvasEditPanel } from "./toolbar-content";
import { WorkspacePanelControls, WorkspaceSidePanel } from "./workspace-panel";

vi.mock("@/core/Project", () => ({ Project: class {} }));
vi.mock("@/core/Tab", () => ({ isResourceTab: () => false }));
vi.mock("@/core/TabWorkspace", () => ({ TabWorkspace: { focus: vi.fn() } }));
vi.mock("@/core/service/controlService/shortcutKeysEngine/shortcutKeysRegister", () => ({ allKeyBinds: [] }));
vi.mock("@/sub/AIWindow", () => ({ default: () => <textarea aria-label="AI draft" /> }));
vi.mock("@/sub/NodeDetailsWindow", () => ({ default: () => <div>Node details content</div> }));
const keyBindStore = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), save: vi.fn() }));
const platform = vi.hoisted(() => ({ isMac: false }));
vi.mock("@/utils/store", () => ({ createStore: async () => keyBindStore }));
vi.mock("@/utils/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/platform")>()),
  get isMac() {
    return platform.isMac;
  },
}));
vi.mock("react-i18next", () => {
  const translations: Record<string, string> = {
    "actions.alignTop": "上对齐",
    "actions.splitTextNodes": "拆分文本节点",
    "keyBinds:toggleCommandPalette.title": "命令面板",
    "keyBinds:toggleCommandPalette.description": "按名称搜索功能、快捷键和最近打开的文件",
  };
  return {
    useTranslation: () => ({
      t: (key: string, options?: { defaultValue?: string }) => translations[key] ?? options?.defaultValue ?? key,
    }),
  };
});
vi.mock("@/core/service/feedbackService/ColorManager", () => ({
  ColorManager: {
    getUserEntityFillColors: async () => [new Color(255, 0, 0, 1)],
    subscribe: () => () => {},
  },
}));
vi.mock("@/core/service/Settings", async () => {
  const { useSyncExternalStore } = await import("react");
  const values: Record<string, unknown> = {};
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  return {
    Settings: new Proxy(
      { use: (key: string) => [useSyncExternalStore(subscribe, () => values[key])] },
      {
        set: (_, key, value) => {
          values[String(key)] = value;
          listeners.forEach((listener) => listener());
          return true;
        },
        get: (target, key) => (key === "use" ? target.use : values[String(key)]),
      },
    ),
  };
});

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let selected: number;
let project: Project;
const align = vi.fn();
const create = vi.fn();
const tidyTree = vi.fn();
const rectangleLayout = vi.fn();
const arrangeVertical = vi.fn();
const arrangeHorizontal = vi.fn();
const createTwin = vi.fn();
const pack = vi.fn();
const jumpBinding = {
  id: "jumpToSelectedEntities",
  defaultKey: "j",
  icon: MousePointer2,
  when: () => selected > 0,
  isToggle: true,
  onPress: (project?: Project) => project!.controller.layerMoving.toggleJump(),
};
const packBinding = {
  id: "packEntityToSection",
  defaultKey: "g",
  icon: Package,
  when: () => selected > 0,
  onPress: pack,
  isToggle: true,
};
const twinBinding = {
  id: "createTwinTextNode",
  defaultKey: "S-y",
  icon: GitBranch,
  when: () => selected > 0,
  onPress: createTwin,
};
const dragBinding = {
  id: "toggleMouseDragMode",
  defaultKey: "h",
  icon: Hand,
  isToggle: true,
  when: () => true,
  onPress: () => {
    Settings.mouseLeftMode = Settings.mouseLeftMode === "drag" ? "selectAndMove" : "drag";
  },
};
const drawingBinding = {
  id: "checkoutLeftMouseToDrawing",
  defaultKey: "p",
  icon: Brush,
  isToggle: true,
  when: () => true,
  onPress: () => {
    Settings.mouseLeftMode = Settings.mouseLeftMode === "draw" ? "selectAndMove" : "draw";
  },
};

beforeEach(async () => {
  platform.isMac = false;
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  selected = 0;
  Settings.mouseLeftMode = "selectAndMove";
  Settings.viewerMode = false;
  Settings.autoFillPenStrokeColor = [0, 0, 0, 0];
  Settings.autoFillPenStrokeColorEnable = false;
  store.set(isClassroomModeAtom, false);
  store.set(activeTabAtom, undefined);
  project = {
    id: "test-project",
    stageManager: { getSelectionSummary: () => String(selected) },
    rectangleSelect: { getRectangle: () => null },
    layoutManager: {
      layoutSelectedWeightedTree: vi.fn(() => true),
      layoutSelectedDiagram: vi.fn(() => true),
      isSelectedDiagram: vi.fn(() => false),
      cancelSelectedDiagram: vi.fn(() => true),
    },
    canvas: { element: document.createElement("canvas") },
    historyManager: { canUndo: false, canRedo: false },
    controller: {
      resetCountdownTimer: vi.fn(),
      layerMoving: {
        canJump: jumpBinding.when,
        isActive: false,
        toggleJump() {
          this.isActive = !this.isActive;
        },
      },
    },
    loop: vi.fn(),
  } as unknown as Project;
  KeyBindsUI.registerOneUIKeyBind(
    "alignTop",
    "8 8",
    true,
    align,
    undefined,
    undefined,
    () => selected >= 2,
    AlignStartHorizontal,
  );
  allKeyBinds.push(drawingBinding, jumpBinding, packBinding, twinBinding, dragBinding);
  await KeyBindsUI.registerAllUIKeyBinds();
  KeyBindsUI.registerOneUIKeyBind(
    "tidyTreeLayout",
    "S-f",
    true,
    tidyTree,
    undefined,
    undefined,
    () => selected >= 2,
    ListTree,
  );
  KeyBindsUI.registerOneUIKeyBind(
    "rectangleLayout",
    "",
    true,
    rectangleLayout,
    undefined,
    undefined,
    () => selected >= 2,
    VectorSquare,
  );
  KeyBindsUI.registerOneUIKeyBind(
    "arrangeSelectedVertical",
    "",
    true,
    arrangeVertical,
    undefined,
    undefined,
    () => selected >= 2,
    Rows3,
  );
  KeyBindsUI.registerOneUIKeyBind(
    "arrangeSelectedHorizontal",
    "",
    true,
    arrangeHorizontal,
    undefined,
    undefined,
    () => selected >= 2,
    Columns3,
  );
  KeyBindsUI.registerOneUIKeyBind(
    "createTextNodeFromSelectedTop",
    "C-arrowup",
    true,
    create,
    undefined,
    undefined,
    () => false,
    Plus,
    (current) => current === project,
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  KeyBindsUI.uiStopListen();
  allKeyBinds.length = 0;
  keyBindStore.get.mockReset();
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function button(label: string) {
  return container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
}

function panel(label: string) {
  return container.querySelector<HTMLDivElement>(
    `[role="dialog"][aria-label="${label}"], [data-canvas-edit-section="${label}"][data-state="open"]`,
  );
}

async function render(editor = false) {
  await act(async () =>
    root.render(
      <Provider store={store}>
        <ToolbarContent project={project} />
        {editor && <CanvasEditPanel project={project} />}
      </Provider>,
    ),
  );
}

it("opens the AI page by default and keeps its draft when switching or collapsing the side panel", async () => {
  const workspaceStore = createStore();
  const projects = { ai: project, edit: project, details: project };
  function Workspace() {
    const panel = useAtomValue(workspacePanelAtom);
    return (
      <>
        <WorkspacePanelControls projects={projects}>{null}</WorkspacePanelControls>
        <WorkspaceSidePanel projects={projects} page={panel.page} visible={panel.open} />
      </>
    );
  }
  await act(async () =>
    root.render(
      <Provider store={workspaceStore}>
        <Workspace />
      </Provider>,
    ),
  );
  const sidebar = container.querySelector<HTMLElement>("#workspace-right-panel")!;
  const ai = button("ai");
  const edit = button("editCanvas");
  const draft = container.querySelector<HTMLTextAreaElement>('[aria-label="AI draft"]')!;
  expect(sidebar.hidden).toBe(false);
  expect(ai.getAttribute("aria-pressed")).toBe("true");
  expect(edit.getAttribute("aria-pressed")).toBe("false");
  draft.value = "Unsent draft";

  await act(async () => edit.click());
  expect(ai.getAttribute("aria-pressed")).toBe("false");
  expect(edit.getAttribute("aria-pressed")).toBe("true");
  expect(draft.closest<HTMLElement>("[data-pg-ai-panel]")?.hidden).toBe(true);
  for (const section of ["create", "align", "layout", "connect", "more"]) expect(button(section)).not.toBeNull();

  await act(async () => button("collapseRightPanel").click());
  expect(sidebar.hidden).toBe(true);
  await act(async () => button("expandRightPanel").click());
  expect(sidebar.hidden).toBe(false);
  expect(edit.getAttribute("aria-pressed")).toBe("true");

  const details = button("nodeDetailsWindow:title");
  await act(async () => details.click());
  expect(details.getAttribute("aria-pressed")).toBe("true");
  expect(edit.getAttribute("aria-pressed")).toBe("false");
  expect(sidebar.textContent).toContain("Node details content");

  await act(async () => ai.click());
  expect(ai.getAttribute("aria-pressed")).toBe("true");
  expect(draft.closest<HTMLElement>("[data-pg-ai-panel]")?.hidden).toBe(false);
  expect(draft.value).toBe("Unsent draft");
});

it("reflects mode changes, applies a saved pen color and preserves selection when switching back", async () => {
  selected = 2;
  const unregister = vi.fn();
  const registerToolbarShortcuts = vi.fn<Project["keyBindHintEngine"]["registerToolbarShortcuts"]>(() => unregister);
  project.keyBindHintEngine = { registerToolbarShortcuts } as unknown as Project["keyBindHintEngine"];
  await render();
  expect(registerToolbarShortcuts).toHaveBeenCalledOnce();
  const [shortcuts] = registerToolbarShortcuts.mock.calls[0];
  expect(shortcuts.actionIds.has("createTextNodeFromSelectedTop")).toBe(true);
  expect(shortcuts.actionIds.has("packEntityToSection")).toBe(true);
  expect(shortcuts.numberedKeys.has("A-8")).toBe(true);
  expect(shortcuts.numberedKeys.has("C-3")).toBe(true);
  expect(shortcuts.numberedKeys.has("C-4")).toBe(false);
  expect(button("selectAndMove").getAttribute("aria-pressed")).toBe("true");
  await act(async () => {
    Settings.mouseLeftMode = "draw";
  });
  expect(button("draw").getAttribute("aria-pressed")).toBe("true");
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[aria-label="penColors"] button:last-child')!.click(),
  );
  expect(Settings.autoFillPenStrokeColor).toEqual([255, 0, 0, 1]);
  expect(Settings.autoFillPenStrokeColorEnable).toBe(true);
  await act(async () => button("selectAndMove").click());
  expect(Settings.mouseLeftMode).toBe("selectAndMove");
  expect(selected).toBe(2);
  expect(container.querySelector('[aria-label="penColors"]')).toBeNull();
  await act(async () => store.set(isClassroomModeAtom, true));
  expect(container.querySelector('[role="toolbar"]')).toBeNull();
  expect(unregister).toHaveBeenCalledOnce();
});

it("shows H and toggles the hand tool once per press or click", async () => {
  await render();
  const hand = button("drag");
  expect(hand.querySelector(".lucide-hand")).not.toBeNull();
  expect(hand.querySelector("kbd")?.textContent).toBe("h");
  await act(async () => hand.click());
  expect(hand.getAttribute("aria-pressed")).toBe("true");
  await act(async () => hand.click());
  expect(button("selectAndMove").getAttribute("aria-pressed")).toBe("true");

  store.set(activeTabAtom, Object.assign(Object.create(Project.prototype), project));
  KeyBindsUI.uiStartListen();
  const key = (type: "keydown" | "keyup", key: string, repeat = false) =>
    act(async () => window.dispatchEvent(new KeyboardEvent(type, { key, repeat })));
  await key("keydown", "h");
  expect(hand.getAttribute("aria-pressed")).toBe("true");
  await key("keydown", "h", true);
  expect(hand.getAttribute("aria-pressed")).toBe("true");
  await key("keyup", "h");
  await key("keydown", "h");
  expect(button("selectAndMove").getAttribute("aria-pressed")).toBe("true");

  await act(async () => KeyBindsUI.changeOneUIKeyBind("toggleMouseDragMode", "j"));
  expect(keyBindStore.set).toHaveBeenCalledWith("toggleMouseDragMode", { key: "j", isEnabled: true });
  expect(hand.querySelector("kbd")?.textContent).toBe("j");
  await key("keydown", "h");
  expect(hand.getAttribute("aria-pressed")).toBe("false");
  await key("keydown", "j");
  expect(hand.getAttribute("aria-pressed")).toBe("true");
  await key("keydown", "j", true);
  expect(hand.getAttribute("aria-pressed")).toBe("true");
  await key("keyup", "j");
  await key("keydown", "j");
  expect(hand.getAttribute("aria-pressed")).toBe("false");
});

it("keeps key sequences that contain H", async () => {
  const white = vi.fn();
  KeyBindsUI.registerOneUIKeyBind("testWhite", "w h i t e e", true, white);
  store.set(activeTabAtom, Object.assign(Object.create(Project.prototype), project));
  KeyBindsUI.uiStartListen();
  try {
    for (const key of ["w", "h", "i", "t", "e", "e"]) {
      await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key })));
    }
    await vi.advanceTimersByTimeAsync(250);
    expect(white).toHaveBeenCalledOnce();
    expect(Settings.mouseLeftMode).toBe("selectAndMove");
  } finally {
    KeyBindsUI.unregisterOneUIKeyBind("testWhite");
  }
});

it("shows P on the pen, replaces the old default and keeps custom pen bindings", async () => {
  keyBindStore.get.mockResolvedValue({ key: "b b b", isEnabled: true });
  await KeyBindsUI.registerAllUIKeyBinds();
  expect(keyBindStore.set).toHaveBeenCalledWith(drawingBinding.id, { key: "p", isEnabled: true });
  await render();
  const pen = button("draw");
  expect(pen.querySelector("kbd")?.textContent).toBe("p");
  expect(button("connectAndCut")).toBeNull();

  await act(async () => pen.click());
  expect(pen.getAttribute("aria-pressed")).toBe("true");
  await act(async () => pen.click());
  expect(Settings.mouseLeftMode).toBe("selectAndMove");

  keyBindStore.get.mockResolvedValue({ key: "g p", isEnabled: true });
  await act(async () => KeyBindsUI.registerAllUIKeyBinds());
  expect(pen.querySelector("kbd")?.textContent).toBe("g, p");
});

it("toggles drawing once per P press and preserves longer shortcuts beginning with P", async () => {
  await KeyBindsUI.changeOneUIKeyBind(dragBinding.id, "j");
  await render();
  const sequence = vi.fn();
  await act(async () => KeyBindsUI.registerOneUIKeyBind("testPenSequence", "p s c 0", true, sequence));
  store.set(activeTabAtom, Object.assign(Object.create(Project.prototype), project));
  KeyBindsUI.uiStartListen();
  const press = (key: string, repeat = false) =>
    act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key, repeat })));
  try {
    await press("p");
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(Settings.mouseLeftMode).toBe("draw");
    await press("p", true);
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(Settings.mouseLeftMode).toBe("draw");
    await press("p");
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(Settings.mouseLeftMode).toBe("selectAndMove");
    for (const key of ["p", "s", "c", "0"]) await press(key);
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(sequence).toHaveBeenCalledOnce();
    expect(Settings.mouseLeftMode).toBe("selectAndMove");
    await press("p");
    await press("j");
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(Settings.mouseLeftMode).toBe("drag");
  } finally {
    await act(async () => KeyBindsUI.unregisterOneUIKeyBind("testPenSequence"));
  }
});

it("puts Weighted Layout in the right panel and keeps Group on the toolbar", async () => {
  const saved = {
    [packBinding.id]: { key: "h", isEnabled: true },
    [twinBinding.id]: { key: "S-y", isEnabled: true },
    [dragBinding.id]: { key: "", isEnabled: true },
    toolbarPackShortcutMigrated: true,
  };
  keyBindStore.get.mockImplementation(async (id: keyof typeof saved) => saved[id]);
  await KeyBindsUI.registerAllUIKeyBinds();
  expect(keyBindStore.set).toHaveBeenCalledWith(packBinding.id, { key: "g", isEnabled: true });
  expect(keyBindStore.set).toHaveBeenCalledWith(dragBinding.id, { key: "h", isEnabled: true });
  expect(keyBindStore.set).toHaveBeenCalledWith("toolbarDragShortcutMigrated", true);
  await render(true);
  expect(button("drag").querySelector("kbd")?.textContent).toBe("h");

  const packButton = button("keyBinds:packEntityToSection.title");
  const weightedLayoutButton = button("actions.weightedTreeLayout");
  const toolbar = container.querySelector('[role="toolbar"]')!;
  expect([...toolbar.querySelectorAll("button")].slice(2, 5)).toEqual([
    button("draw"),
    button("keyBinds:jumpToSelectedEntities.title"),
    packButton,
  ]);
  expect(toolbar.contains(weightedLayoutButton)).toBe(false);
  expect(panel("layout")?.contains(weightedLayoutButton)).toBe(true);
  await act(async () => weightedLayoutButton.click());
  expect(project.layoutManager.layoutSelectedWeightedTree).toHaveBeenCalledOnce();
  expect(packButton.querySelector("kbd")?.textContent).toBe("g");
  expect(packButton.disabled).toBe(true);
  expect(button("organize")).toBeNull();
  await act(async () => button("more").click());
  const more = panel("more")!;
  for (const id of [
    "openOutlineWindow",
    "clickTagPanelButton",
    "openReferencesWindow",
    "openAttachmentsWindow",
    "openBackgroundManagerWindow",
  ]) {
    expect(button(`keyBinds:${id}.title`)).toBeNull();
  }
  for (const id of [
    "textNodeToSection",
    "unpackEntityFromSection",
    "folderSection",
    "toggleSectionLock",
    "createTwinTextNode",
  ]) {
    expect(more.contains(button(`keyBinds:${id}.title`))).toBe(true);
  }
  expect(more.contains(packButton)).toBe(false);
  await act(async () => {
    selected = 1;
    vi.advanceTimersByTime(100);
  });
  expect(packButton.disabled).toBe(false);
  await act(async () => packButton.click());
  expect(pack).toHaveBeenCalledExactlyOnceWith(project, "toolbar");

  const active = Object.assign(Object.create(Project.prototype), project);
  store.set(activeTabAtom, active);
  KeyBindsUI.uiStartListen();
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "g" })));
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "g", repeat: true })));
  expect(pack).toHaveBeenLastCalledWith(active);
  expect(pack).toHaveBeenCalledTimes(2);
  expect(Settings.mouseLeftMode).toBe("selectAndMove");
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Y", shiftKey: true })));
  expect(createTwin).toHaveBeenCalledExactlyOnceWith(active);
});

it("reserves a description row in More and updates it as the mouse moves between actions", async () => {
  await render(true);
  await act(async () => button("more").click());
  const findDescription = (popup: string) => panel(popup)?.querySelector('[data-slot="toolbar-action-description"]');
  const description = findDescription("more")!;
  expect(description.textContent).toBe("");

  const twin = button("keyBinds:createTwinTextNode.title");
  const lock = button("keyBinds:toggleSectionLock.title");
  expect(twin.disabled).toBe(true);
  const pointer = (element: Element, type: "pointerover" | "pointerout", relatedTarget?: Element) =>
    element.dispatchEvent(new PointerEvent(type, { pointerType: "mouse", bubbles: true, relatedTarget }));
  await act(async () => pointer(twin.parentElement!, "pointerover"));
  expect(description.querySelector("span")?.textContent).toBe("createTwinTextNode.title");
  expect(description.querySelector("kbd")?.textContent).toBe("shift+y");

  await act(async () => KeyBindsUI.changeOneUIKeyBind("createTwinTextNode", "n"));
  expect(description.querySelector("kbd")?.textContent).toBe("n");
  await act(async () => pointer(twin.parentElement!, "pointerout", lock.parentElement!));
  expect(description.querySelector("span")?.textContent).toBe("toggleSectionLock.title");
  expect(description.querySelector("kbd")).toBeNull();
  await act(async () => pointer(lock.parentElement!, "pointerout", description));
  expect(description.textContent).toBe("");

  await act(async () => pointer(button("keyBinds:alignTop.title").parentElement!, "pointerover"));
  expect(findDescription("align")).toBeNull();
});

it("shows named feature buttons in More and runs them through the toolbar shortcuts", async () => {
  const openCommands = vi.fn();
  const splitNodes = vi.fn();
  KeyBindsUI.registerOneUIKeyBind("toggleCommandPalette", "C-k", true, openCommands);
  KeyBindsUI.registerOneUIKeyBind(
    "splitTextNodes",
    "k e i",
    true,
    splitNodes,
    undefined,
    undefined,
    () => selected > 0,
  );

  await render(true);
  expect(button("命令面板")).toBeNull();
  await act(async () => button("more").click());

  const commandButton = button("命令面板");
  const splitButton = button("拆分文本节点");
  expect(panel("more")?.contains(commandButton)).toBe(true);
  expect(commandButton.textContent).toBe("命令面板");
  expect(commandButton.getAttribute("aria-description")).toBe("按名称搜索功能、快捷键和最近打开的文件");
  expect(splitButton.disabled).toBe(true);

  await act(async () => {
    selected = 1;
    vi.advanceTimersByTime(100);
  });
  expect(splitButton.disabled).toBe(false);
  await act(async () => splitButton.click());
  expect(splitNodes).toHaveBeenCalledExactlyOnceWith(project, "toolbar");
  expect(panel("more")).not.toBeNull();

  await act(async () => button("命令面板").click());
  expect(TabWorkspace.focus).toHaveBeenLastCalledWith(project.id);
  expect(openCommands).toHaveBeenCalledExactlyOnceWith(project, "toolbar");
});

it.each(["en", "id", "zh_CN", "zh_TW", "zh_TWC"])(
  "loads canvas editing labels and descriptions from %s",
  (language) => {
    const { keyBinds } = parse(readFileSync(resolve(import.meta.dirname, `../locales/${language}.yml`), "utf8"));
    for (const id of [
      "toggleCommandPalette",
      "generateNodeTreeByText",
      "generateNodeTreeByMarkdown",
      "generateNodeMermaidByText",
      "generateNodeGraphByText",
      "splitTextNodes",
      "mergeTextNodes",
      "dagGraphAdjust",
      "openLogicNodePanel",
      "setSelectedEdgesToDouble",
    ]) {
      expect(keyBinds[id], `keyBinds:${id}`).toMatchObject({
        title: expect.stringMatching(/\S/),
        description: expect.stringMatching(/\S/),
      });
    }
  },
);

it("toggles Jump To after the brush with a click or J and preserves the longer J shortcut", async () => {
  await render();
  const jump = button("keyBinds:jumpToSelectedEntities.title");
  expect(jump.querySelector("kbd")?.textContent).toBe("j");
  expect(jump.disabled).toBe(true);
  await act(async () => {
    selected = 1;
    vi.advanceTimersByTime(100);
  });
  await act(async () => jump.click());
  expect(jump.getAttribute("aria-pressed")).toBe("true");

  const stealth = vi.fn();
  KeyBindsUI.registerOneUIKeyBind("testStealth", "j a c k a l", true, stealth);
  store.set(activeTabAtom, Object.assign(Object.create(Project.prototype), project));
  KeyBindsUI.uiStartListen();
  const press = (key: string) => act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key })));
  try {
    await press("j");
    await act(async () => vi.advanceTimersByTimeAsync(400));
    expect(jump.getAttribute("aria-pressed")).toBe("false");
    await press("j");
    await press("Escape");
    await act(async () => vi.advanceTimersByTimeAsync(400));
    expect(jump.getAttribute("aria-pressed")).toBe("false");
    for (const key of ["j", "a", "c", "k", "a", "l"]) await press(key);
    await act(async () => vi.advanceTimersByTimeAsync(400));
    expect(stealth).toHaveBeenCalledOnce();
    expect(jump.getAttribute("aria-pressed")).toBe("false");
  } finally {
    KeyBindsUI.unregisterOneUIKeyBind("testStealth");
  }
});

it("preserves key sequences that start with or pass through G", async () => {
  selected = 1;
  const generate = vi.fn();
  const tag = vi.fn();
  KeyBindsUI.registerOneUIKeyBind("testGenerate", "g e n", true, generate);
  KeyBindsUI.registerOneUIKeyBind("testTag", "t a g g", true, tag);
  store.set(activeTabAtom, Object.assign(Object.create(Project.prototype), project));
  KeyBindsUI.uiStartListen();
  const press = (key: string) => act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key })));
  try {
    for (const key of ["g", "e", "n", "t", "a", "g", "g"]) await press(key);
    await vi.advanceTimersByTimeAsync(250);
    expect(generate).toHaveBeenCalledOnce();
    expect(tag).toHaveBeenCalledOnce();
    expect(pack).not.toHaveBeenCalled();

    await press("g");
    await vi.advanceTimersByTimeAsync(250);
    expect(pack).toHaveBeenCalledOnce();
  } finally {
    KeyBindsUI.unregisterOneUIKeyBind("testGenerate");
    KeyBindsUI.unregisterOneUIKeyBind("testTag");
  }
});

it("shows a neutral icon label above its trigger only after a sustained hover", async () => {
  await render();
  const trigger = button("drag");
  const tooltip = () => container.querySelector('[data-slot="tooltip-content"]');
  const moveOverIcon = () => {
    trigger.dispatchEvent(new PointerEvent("pointerover", { pointerType: "mouse", bubbles: true }));
    trigger.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", bubbles: true }));
  };
  const leaveIcon = () =>
    trigger.dispatchEvent(new PointerEvent("pointerout", { pointerType: "mouse", bubbles: true }));

  await act(async () => {
    moveOverIcon();
    vi.advanceTimersByTime(799);
  });
  expect(tooltip()).toBeNull();
  await act(async () => {
    leaveIcon();
    vi.advanceTimersByTime(800);
  });
  expect(tooltip()).toBeNull();

  await act(async () => {
    moveOverIcon();
    vi.advanceTimersByTime(800);
  });
  expect(tooltip()?.getAttribute("data-side")).toBe("top");
  expect(tooltip()?.classList.contains("bg-neutral-800")).toBe(true);
  expect(tooltip()?.classList.contains("bg-primary/75")).toBe(false);
  expect(tooltip()?.hasAttribute("data-follow-cursor")).toBe(false);
  expect(tooltip()?.textContent).toContain("drag");
  await act(async () => leaveIcon());
  expect(tooltip()).toBeNull();
});

it("updates the editor from single to multiple selection and validates again before running", async () => {
  await render(true);
  const alignTop = button("keyBinds:alignTop.title");
  expect(alignTop.disabled).toBe(true);
  await act(async () => alignTop.click());
  expect(align).not.toHaveBeenCalled();
  await act(async () => {
    selected = 1;
    vi.advanceTimersByTime(100);
  });
  expect(alignTop.disabled).toBe(true);
  await act(async () => {
    selected = 2;
    vi.advanceTimersByTime(100);
  });
  expect(alignTop.disabled).toBe(false);
  await act(async () => {
    selected = 0;
    alignTop.click();
  });
  expect(align).not.toHaveBeenCalled();
  selected = 2;
  await act(async () => button("keyBinds:alignTop.title").click());
  expect(align).toHaveBeenCalledWith(project, "toolbar");
  expect(button("align").getAttribute("aria-expanded")).toBe("true");
});

it("keeps a disabled action's tooltip to one line with its name and shortcut", async () => {
  await render(true);
  const alignTop = button("keyBinds:alignTop.title");
  expect(alignTop.disabled).toBe(true);
  await act(async () => {
    alignTop.parentElement!.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", bubbles: true }));
    vi.advanceTimersByTime(800);
  });

  const tooltip = document.querySelector('[data-slot="tooltip-content"]');
  expect(tooltip?.classList.contains("whitespace-nowrap")).toBe(true);
  expect(tooltip?.firstChild?.textContent).toBe("上对齐");
  expect(tooltip?.querySelector("kbd")?.textContent).toBe("8, 8");
  expect(tooltip?.textContent).not.toContain("disabled.");
});

it("groups alignment and arrangement in the editor away from the canvas toolbar", async () => {
  allKeyBinds.push({
    id: "alignTop",
    defaultKey: "8 8",
    icon: AlignStartHorizontal,
    when: () => selected >= 2,
    onPress: align,
  });
  KeyBindsUI.unregisterOneUIKeyBind("alignTop");
  await render(true);
  const trigger = button("align");
  expect(trigger.querySelector(".lucide-align-horizontal-justify-center")).not.toBeNull();
  expect(container.querySelector('[role="toolbar"] [aria-label="align"]')).toBeNull();
  expect(button("keyBinds:alignTop.title").querySelector("svg.lucide-align-start-horizontal")).not.toBeNull();
  expect([...panel("align")!.querySelectorAll("button")].map((action) => action.getAttribute("aria-label"))).toEqual(
    [
      "alignTop",
      "alignBottom",
      "alignLeft",
      "alignRight",
      "alignCenterHorizontal",
      "alignCenterVertical",
      "arrangeSelectedVertical",
      "arrangeSelectedHorizontal",
      "alignHorizontalSpaceBetween",
      "alignVerticalSpaceBetween",
    ].map((id) => `keyBinds:${id}.title`),
  );
  await act(async () => trigger.click());
  expect(panel("align")).toBeNull();
  expect(button("keyBinds:alignTop.title")).toBeNull();
  expect(button("keyBinds:layoutToSquare.title")).not.toBeNull();
});

it("groups directional creation, tree growth and structure paste in a collapsible section", async () => {
  await render(true);
  const trigger = button("create");
  const section = panel("create")!;
  for (const id of [
    ...["Top", "Right", "Left", "Down"].map((direction) => `createTextNodeFromSelected${direction}`),
    "createTextNodeFromCameraLocation",
    "generateNodeTreeWithDeepMode",
    "generateNodeTreeWithBroadMode",
    "generateNodeTreeByText",
  ]) {
    expect(section.contains(button(`keyBinds:${id}.title`))).toBe(true);
  }
  await act(async () => trigger.click());
  expect(panel("create")).toBeNull();
});

it("previews alignment while Option is held and runs the eight numbered actions in order", async () => {
  project = Object.assign(Object.create(Project.prototype), project);
  store.set(activeTabAtom, project);
  const performed = vi.fn();
  const ids = [
    "alignTop",
    "alignBottom",
    "alignLeft",
    "alignRight",
    "alignCenterHorizontal",
    "alignCenterVertical",
    "arrangeSelectedVertical",
    "arrangeSelectedHorizontal",
  ];
  for (const id of ids) {
    KeyBindsUI.registerOneUIKeyBind(
      id,
      "",
      true,
      () => performed(id),
      undefined,
      undefined,
      () => selected >= 2,
    );
  }
  KeyBindsUI.uiStartListen();
  await render();
  const press = (type: "keydown" | "keyup", init: KeyboardEventInit) =>
    act(async () => window.dispatchEvent(new KeyboardEvent(type, { cancelable: true, ...init })));

  expect(button("align")).toBeNull();
  await press("keydown", { key: "Alt", altKey: true });
  expect(button("align").querySelector("kbd")?.textContent).toBe("Alt");
  const actions = [...panel("align")!.querySelectorAll("button")];
  expect(actions.map((action) => action.querySelector("kbd")?.textContent)).toEqual(ids.map((_, i) => String(i + 1)));
  await press("keydown", { key: "¡", code: "Digit1", altKey: true });
  expect(performed).not.toHaveBeenCalled();

  selected = 2;
  for (const [i, key] of [..."¡™£¢∞§¶•"].entries()) {
    await press("keydown", { key, altKey: true, code: `Digit${i + 1}` });
  }
  await press("keydown", { key: "•", code: "Digit8", altKey: true, repeat: true });
  await press("keydown", { key: "1", code: "Digit1", altKey: true, metaKey: true });
  expect(performed.mock.calls).toEqual(ids.map((id) => [id]));
  expect(panel("align")).not.toBeNull();
  await press("keyup", { key: "Alt" });
  expect(panel("align")).toBeNull();

  const input = document.createElement("input");
  container.append(input);
  input.focus();
  await press("keydown", { key: "Alt", altKey: true });
  await press("keydown", { key: "¡", code: "Digit1", altKey: true });
  expect(panel("align")).toBeNull();
  expect(performed).toHaveBeenCalledTimes(8);
  input.blur();

  await press("keydown", { key: "Alt", altKey: true });
  expect(panel("align")!.querySelectorAll("button")).toHaveLength(8);
  await act(async () => window.dispatchEvent(new Event("blur")));
  expect(panel("align")).toBeNull();
});

it("shows the waypoints and opposing arrows in the connection section", async () => {
  await render(true);
  const trigger = button("connect");
  expect(trigger.querySelector("svg.lucide-waypoints")).not.toBeNull();
  expect(
    button("keyBinds:connectAllSelectedEntities.title").querySelector("svg.lucide-arrow-right-left"),
  ).not.toBeNull();
});

it("refreshes line actions when the edge type changes without changing the selection count", async () => {
  const reverse = vi.fn();
  let hasLine = false;
  KeyBindsUI.registerOneUIKeyBind("reverseEdges", "", true, reverse, undefined, undefined, () => hasLine);
  try {
    await render(true);
    const action = button("keyBinds:reverseEdges.title");
    expect(panel("connect")?.contains(action)).toBe(true);
    expect(action.disabled).toBe(true);
    await act(async () => {
      hasLine = true;
      vi.advanceTimersByTime(100);
    });
    expect(action.disabled).toBe(false);
    await act(async () => action.click());
    expect(reverse).toHaveBeenCalledExactlyOnceWith(project, "toolbar");
  } finally {
    await act(async () => KeyBindsUI.unregisterOneUIKeyBind("reverseEdges"));
  }
});

it("uses Ctrl and the numbered keys for the layout menu in its displayed order", async () => {
  const layoutHorizontal = vi.fn();
  const layoutVertical = vi.fn();
  allKeyBinds.push(
    {
      id: "layoutToSquare",
      defaultKey: "5 5",
      icon: GripHorizontal,
      when: () => selected >= 2,
      onPress: layoutHorizontal,
    },
    {
      id: "layoutToSquareVertical",
      defaultKey: "",
      icon: GripVertical,
      when: () => selected >= 2,
      onPress: layoutVertical,
    },
  );
  await KeyBindsUI.registerAllUIKeyBinds();
  project = Object.assign(Object.create(Project.prototype), project);
  store.set(activeTabAtom, project);
  KeyBindsUI.uiStartListen();
  const ctrl = (type: "keydown" | "keyup", key: string, ctrlKey: boolean) =>
    act(async () => window.dispatchEvent(new KeyboardEvent(type, { key, ctrlKey, cancelable: true })));
  await render();
  expect(button("layout")).toBeNull();
  await ctrl("keydown", "Control", true);
  expect(button("layout").querySelector("kbd")?.textContent).toBe("Ctrl");
  const horizontal = button("keyBinds:layoutToSquare.title");
  const vertical = button("keyBinds:layoutToSquareVertical.title");
  const rectangle = button("keyBinds:rectangleLayout.title");
  const actions = [horizontal, vertical, rectangle];
  expect([...panel("layout")!.querySelectorAll("button")]).toEqual(actions);
  expect(actions.map((action) => action.querySelector("kbd")?.textContent)).toEqual(["1", "2", "3"]);
  expect(horizontal.querySelector("svg.lucide-grip-horizontal")).not.toBeNull();
  expect(vertical.querySelector("svg.lucide-grip-vertical")).not.toBeNull();
  expect(rectangle.querySelector("svg.lucide-vector-square")).not.toBeNull();
  expect(actions.every((action) => action.disabled)).toBe(true);
  await ctrl("keydown", "3", true);
  expect(rectangleLayout).not.toHaveBeenCalled();

  await act(async () => {
    selected = 2;
    vi.advanceTimersByTime(100);
  });
  expect(actions.every((action) => !action.disabled)).toBe(true);
  const existingBinding = vi.fn();
  KeyBindsUI.registerOneUIKeyBind("testExistingCtrl2", "C-2", true, existingBinding);
  const handlers = [layoutHorizontal, layoutVertical, rectangleLayout];
  try {
    for (const [index, handler] of handlers.entries()) {
      await ctrl("keydown", String(index + 1), true);
      expect(handler).toHaveBeenCalledExactlyOnceWith(project, "toolbar");
    }
    expect(existingBinding).not.toHaveBeenCalled();
    expect(panel("layout")).not.toBeNull();
    await ctrl("keyup", "Control", false);
    expect(panel("layout")).toBeNull();
  } finally {
    KeyBindsUI.unregisterOneUIKeyBind("testExistingCtrl2");
  }
});

it("groups tidy tree layout with the other layout tools", async () => {
  selected = 2;
  await render(true);
  const tree = panel("layout")!.querySelector<HTMLButtonElement>('button[aria-label="keyBinds:tidyTreeLayout.title"]')!;
  expect(tree.querySelector("svg.lucide-list-tree")).not.toBeNull();
  await act(async () => tree.click());
  expect(tidyTree).toHaveBeenCalledExactlyOnceWith(project, "toolbar");
});

it.each([
  ["fishbone", "fish-symbol"],
  ["bilateralMindMap", "waypoints"],
  ["organizationChart", "network"],
  ["logicChartRight", "list-tree"],
  ["logicChartLeft", "list-tree"],
] as const)("toggles %s from the Layout section", async (layout, icon) => {
  await render(true);
  const label = `canvasToolbar:actions.${layout}Layout`;
  const action = [...panel("layout")!.querySelectorAll("button")].find((action) => action.textContent === label)!;
  expect(action.querySelector(`svg.lucide-${icon}`)).not.toBeNull();
  expect(action.getAttribute("aria-pressed")).toBe("false");
  await act(async () => action.click());
  expect(project.layoutManager.layoutSelectedDiagram).toHaveBeenCalledExactlyOnceWith(layout);
  expect(panel("layout")).not.toBeNull();
  vi.mocked(project.layoutManager.isSelectedDiagram).mockImplementation((kind) => kind === layout);
  await act(async () => vi.advanceTimersByTime(100));
  const active = panel("layout")!.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')!;
  expect(active.textContent).toBe(label);
  await act(async () => active.click());
  expect(project.layoutManager.cancelSelectedDiagram).toHaveBeenCalledExactlyOnceWith(layout);
});

it("shows both font-size controls and their shortcuts under More", async () => {
  platform.isMac = true;
  const actions = [
    ["increaseFontSizeAndSpacing", "M-=", "⌘+", DiamondPlus, "diamond-plus"],
    ["decreaseFontSizeAndSpacing", "M--", "⌘-", DiamondMinus, "diamond-minus"],
    ["increaseFontSize", "=", "+", Plus, "plus"],
    ["decreaseFontSize", "-", "-", Minus, "minus"],
  ] as const;
  const handlers = actions.map(([id, key, , icon]) => {
    const handler = vi.fn();
    KeyBindsUI.registerOneUIKeyBind(id, key, true, handler, undefined, undefined, () => selected > 0, icon);
    return handler;
  });
  await render(true);
  for (const [id] of actions) expect(button(`keyBinds:${id}.title`)).toBeNull();

  await act(async () => button("more").click());
  const buttons = actions.map(([id, , shortcut, , icon]) => {
    const action = button(`keyBinds:${id}.title`);
    expect(panel("more")?.contains(action)).toBe(true);
    expect(action.querySelector(`svg.lucide-${icon}`)).not.toBeNull();
    expect(action.querySelector("kbd")?.textContent).toBe(shortcut);
    expect(action.disabled).toBe(true);
    return action;
  });

  await act(async () => {
    selected = 2;
    vi.advanceTimersByTime(100);
  });
  for (const [index, action] of buttons.entries()) {
    expect(action.disabled).toBe(false);
    await act(async () => action.click());
    expect(handlers[index]).toHaveBeenCalledExactlyOnceWith(project, "toolbar");
    expect(panel("more")).not.toBeNull();
  }
  await act(async () => KeyBindsUI.changeOneUIKeyBind("increaseFontSize", "M-k"));
  expect(button("keyBinds:increaseFontSize.title").querySelector("kbd")?.textContent).toBe("⌘k");
  await act(async () => {
    for (const [id] of actions) KeyBindsUI.unregisterOneUIKeyBind(id);
  });
});

it("enables both arrangements only for multiple selected nodes", async () => {
  await render(true);
  const vertical = button("keyBinds:arrangeSelectedVertical.title");
  const horizontal = button("keyBinds:arrangeSelectedHorizontal.title");
  expect(vertical.querySelector("svg.lucide-layout-arrow-down")).not.toBeNull();
  expect(horizontal.querySelector("svg.lucide-layout-arrow-right")).not.toBeNull();
  expect(vertical.disabled).toBe(true);
  expect(horizontal.disabled).toBe(true);
  await act(async () => {
    selected = 2;
    vi.advanceTimersByTime(100);
  });
  expect(vertical.disabled).toBe(false);
  expect(horizontal.disabled).toBe(false);
  await act(async () => vertical.click());
  expect(arrangeVertical).toHaveBeenCalledExactlyOnceWith(project, "toolbar");
  await act(async () => button("keyBinds:arrangeSelectedHorizontal.title").click());
  expect(arrangeHorizontal).toHaveBeenCalledExactlyOnceWith(project, "toolbar");
});

it("runs directional creation from the editor using its toolbar condition", async () => {
  await render(true);
  expect(container.querySelector('[role="toolbar"] [aria-label="create"]')).toBeNull();
  const createAbove = button("keyBinds:createTextNodeFromSelectedTop.title");
  expect(createAbove.disabled).toBe(false);
  expect(await KeyBindsUI.execute("createTextNodeFromSelectedTop", project)).toBe(false);
  await act(async () => createAbove.click());
  expect(create).toHaveBeenCalledWith(project, "toolbar");
  expect(button("create").getAttribute("aria-expanded")).toBe("true");
});
