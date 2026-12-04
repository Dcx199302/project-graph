// @vitest-environment jsdom

import type { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { UrlNode } from "@/core/stage/stageObject/entity/UrlNode";
import { resolveLinkTitle } from "@/utils/linkTitle";
import { Color, Vector } from "@graphif/data-structures";
import { EventEmitter } from "node:events";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MyContextMenuContent, { isContextActionVisible } from "./context-menu-content";
import { LinkNodeEditor } from "./link-node-editor";
import { ContextMenu, ContextMenuTrigger } from "./ui/context-menu";

vi.mock("@/components/ui/dialog", () => ({ Dialog: {} }));
vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (value: unknown) => value }));
vi.mock("@/core/render/canvas2d/renderer", () => ({ Renderer: { FONT_SIZE: 24, NODE_PADDING: 10 } }));
vi.mock("@/utils/font", () => ({
  getTextSize: (text: string) => new Vector(text.length * 12, 24),
  resolveFontFamily: () => "sans-serif",
}));
vi.mock("@/utils/linkTitle", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/linkTitle")>()),
  resolveLinkTitle: vi.fn(),
}));
vi.mock("@/core/service/controlService/shortcutKeysEngine/KeyBindsUI", () => ({
  KeyBindsUI: { getUIKeyBind: () => undefined },
}));
const undo = vi.hoisted(() => vi.fn());
vi.mock("@/core/service/controlService/shortcutKeysEngine/shortcutKeysRegister", () => ({
  allKeyBinds: [{ id: "undo", when: () => true, onPress: undo }],
}));
vi.mock("@/core/service/feedbackService/ColorManager", () => ({
  ColorManager: { getUserEntityFillColors: async () => [], subscribe: () => () => {} },
}));
vi.mock("@/sub/ColorPaletteWindow", () => ({ default: { open: vi.fn() } }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    async init() {}
    async entries() {
      return [];
    }
    async set() {}
    async save() {}
  },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const defaultConfig = Settings.contextMenuConfig;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  Settings.contextMenuConfig = defaultConfig;
  Settings.mouseLeftMode = "selectAndMove";
  Settings.autoFillPenStrokeColorEnable = true;
  Settings.autoFillPenStrokeColor = Color.Transparent.toArray();
  vi.mocked(resolveLinkTitle).mockReset();
  vi.unstubAllGlobals();
});

async function openMenu(project: Project) {
  await act(async () => {
    root.render(
      <ContextMenu modal={false}>
        <ContextMenuTrigger>Canvas</ContextMenuTrigger>
        <MyContextMenuContent project={project} location={Vector.getZero()} />
      </ContextMenu>,
    );
  });
  const trigger = container.querySelector('[data-slot="context-menu-trigger"]')!;
  await act(async () => trigger.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
}

async function openPalette(project: Project, label: string) {
  await openMenu(project);
  const palette = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
    (item) => item.textContent === label,
  )!;
  expect(palette).toBeDefined();
  await act(async () => palette.click());
  return document.querySelector<HTMLElement>('[data-slot="context-menu-sub-content"] [role="menuitem"][aria-label]')!;
}

it("applies a swatch from the context menu of a single section", async () => {
  const setSelectedStageObjectColor = vi.fn();
  const group = Object.create(Section.prototype);
  const project = {
    copyEngine: { canPaste: true },
    stageManager: { getSelectedStageObjects: () => [group] },
    stageObjectColorManager: { setSelectedStageObjectColor },
    sectionMethods: { isObjectBeLockedBySection: () => false },
  } as unknown as Project;
  const swatch = await openPalette(project, "changeColor");
  expect(swatch).toBeTruthy();
  await act(async () => swatch.click());
  expect(setSelectedStageObjectColor).toHaveBeenCalledExactlyOnceWith(new Color(235, 205, 205));
});

it("shows the pen palette in drawing mode and enables the color when you click a swatch", async () => {
  Settings.mouseLeftMode = "draw";
  Settings.autoFillPenStrokeColorEnable = false;
  const project = {
    copyEngine: { canPaste: true },
    stageManager: { getSelectedStageObjects: () => [] },
  } as unknown as Project;
  const swatch = await openPalette(project, "pen-stroke-color");
  expect(swatch).toBeTruthy();
  await act(async () => swatch.click());
  expect(Settings.autoFillPenStrokeColor).toEqual([235, 205, 205, 1]);
  expect(Settings.autoFillPenStrokeColorEnable).toBe(true);
});

it("opens the native custom color picker from the same menu and applies its choice", async () => {
  const setSelectedStageObjectColor = vi.fn();
  const group = Object.assign(Object.create(Section.prototype), { color: Color.Blue });
  const project = {
    copyEngine: { canPaste: true },
    stageManager: { getSelectedStageObjects: () => [group] },
    stageObjectColorManager: { setSelectedStageObjectColor },
    sectionMethods: { isObjectBeLockedBySection: () => false },
  } as unknown as Project;
  await openPalette(project, "changeColor");
  const menu = document.querySelector('[data-slot="context-menu-sub-content"]')!;
  const input = menu.querySelector<HTMLInputElement>('input[type="color"]')!;
  const item = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
    (element) => element.textContent === "customColor",
  )!;
  const openPicker = vi.spyOn(input, "click");
  expect(input.value).toBe("#0000ff");
  expect(menu.textContent).not.toContain("openPalette");
  await act(async () => item.click());
  expect(openPicker).toHaveBeenCalledOnce();
  expect(input.isConnected).toBe(true);
  expect(setSelectedStageObjectColor).not.toHaveBeenCalled();

  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "#123456");
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(setSelectedStageObjectColor).toHaveBeenCalledExactlyOnceWith(Color.fromHex("#123456"));
});

it("keeps tagging the selection available under the top-level canvas object tools", () => {
  const actions = Settings.globalMenuConfig.find((item) => item.id === "actions");
  const objectTools = actions?.children?.find((item) => item.id === "canvasObjectTools");
  expect(objectTools?.children).toContainEqual(expect.objectContaining({ id: "changeTagBySelected" }));
});

it("offers a jump link for a single node selected on the canvas", () => {
  const id = "exportSelectedEntityPrgDeepLink";
  const node = Object.create(Section.prototype);
  expect(Settings.contextMenuConfig).toContainEqual(expect.objectContaining({ id }));
  expect(isContextActionVisible(id, { selected: [node], editable: [], canPaste: false })).toBe(true);
  expect(isContextActionVisible(id, { selected: [], editable: [], canPaste: true })).toBe(false);
});

async function mountLinkEditor() {
  const events = new EventEmitter();
  const node = new UrlNode({} as Project, { title: "Example", url: "https://example.com" });
  node.moveTo = vi.fn();
  node.rectangle.location = new Vector(100, 150);
  const recordStep = vi.fn();
  const project = Object.assign(events, {
    stage: [node],
    loop: vi.fn(),
    renderer: { transformWorld2View: (point: Vector) => point },
    canvas: {
      viewToClient: (point: Vector) => point,
      viewToClientScale: () => Vector.same(1),
      element: { getBoundingClientRect: () => new DOMRect(0, 0, 1200, 800) },
    },
    camera: { currentScale: 1 },
    stageStyleManager: { currentStyle: { Background: Color.Black } },
    historyManager: { recordStep },
  }) as unknown as Project;
  await act(async () => root.render(<LinkNodeEditor project={project} />));
  return { node, recordStep, open: () => act(async () => events.emit("edit-link-node", node, false)) };
}

function linkAddressInput() {
  return container.querySelector<HTMLInputElement>('input[placeholder="linkNodeAddress"]')!;
}

function changeLinkInput(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function submitByClickingOutside() {
  return act(async () => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
}

it.each(["Enter", "outside click"])("saves the link editor and resizes the card on %s", async (exit) => {
  const { node, recordStep, open } = await mountLinkEditor();
  const originalWidth = node.rectangle.width;
  await open();
  const editor = container.querySelector<HTMLElement>("[data-link-node-editor]")!;
  const title = container.querySelector<HTMLInputElement>('input[aria-label="linkNodeTitle"]')!;
  const address = linkAddressInput();
  expect(editor.style.top).toBe("150px");
  expect(address.style.top).toBe("230px");
  expect(editor.querySelectorAll("input")).toHaveLength(2);
  expect(editor.querySelector("button, label")).toBeNull();
  expect(title.value).toBe("Example");
  expect(address.value).toBe("https://example.com");
  await act(async () => {
    changeLinkInput(title, "更长的自定义链接标题");
    changeLinkInput(address, "https://example.org");
  });
  await act(async () => {
    if (exit === "Enter") address.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    else document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  });

  expect(node.title).toBe("更长的自定义链接标题");
  expect(node.url).toBe("https://example.org");
  expect(node.rectangle.location).toEqual(new Vector(100, 150));
  expect(node.rectangle.width).toBeGreaterThan(originalWidth);
  expect(node.rectangle.height).toBe(72);
  expect(container.querySelector("[data-link-node-editor]")).toBeNull();
  expect(node.moveTo).not.toHaveBeenCalled();
  expect(recordStep).toHaveBeenCalledOnce();
  node.rename("短");
  expect(node.rectangle.width).toBeLessThan(originalWidth);
});

it("keeps invalid input and an unsaved title in the link editor until the address is corrected", async () => {
  const { node, recordStep, open } = await mountLinkEditor();
  await open();
  const title = container.querySelector<HTMLInputElement>('input[aria-label="linkNodeTitle"]')!;
  const address = linkAddressInput();
  await act(async () => {
    changeLinkInput(title, "New title");
    changeLinkInput(address, "https://");
  });
  await submitByClickingOutside();

  expect(address.isConnected).toBe(true);
  expect(address.value).toBe("https://");
  expect(address.getAttribute("aria-invalid")).toBe("true");
  expect(title.value).toBe("New title");
  expect(node.title).toBe("Example");
  expect(node.url).toBe("https://example.com");
  expect(recordStep).not.toHaveBeenCalled();

  await act(async () => changeLinkInput(address, "https://example.org"));
  await submitByClickingOutside();
  expect(address.isConnected).toBe(false);
  expect(node.title).toBe("New title");
  expect(node.url).toBe("https://example.org");
  expect(recordStep).toHaveBeenCalledOnce();
});

it("saves consecutive link addresses immediately and only applies the latest page title", async () => {
  const first = Promise.withResolvers<string>();
  const second = Promise.withResolvers<string>();
  vi.mocked(resolveLinkTitle).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const { node, open } = await mountLinkEditor();
  node.customTitle = false;
  const saveAddress = async (address: string) => {
    await open();
    await act(async () => changeLinkInput(linkAddressInput(), address));
    await submitByClickingOutside();
    expect(node.url).toBe(address);
  };
  await saveAddress("https://first.example");
  await saveAddress("https://second.example");

  await act(async () => first.resolve("First page"));
  expect(node.title).toBe("second.example");
  await act(async () => second.resolve("Second page"));
  expect(node.title).toBe("Second page");
});

it("honors the configured grid layout and runs its icon action", async () => {
  Settings.contextMenuConfig = [
    {
      type: "group",
      id: "custom",
      visible: true,
      layout: "grid",
      cols: 2,
      children: [
        { type: "separator", id: "spacer" },
        { type: "item", id: "undo", icon: "Undo" },
      ],
    },
  ];
  const project = {
    copyEngine: { canPaste: true },
    stageManager: { getSelectedStageObjects: () => [] },
  } as unknown as Project;
  await openMenu(project);
  const group = document.querySelector<HTMLElement>('[data-slot="context-menu-group"]')!;
  expect(group.style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
  expect(group.firstElementChild?.tagName).toBe("SPAN");
  const button = group.querySelector<HTMLElement>('[aria-label="undo"]')!;
  await act(async () => button.click());
  expect(undo).toHaveBeenCalledExactlyOnceWith(project, "toolbar");
});
