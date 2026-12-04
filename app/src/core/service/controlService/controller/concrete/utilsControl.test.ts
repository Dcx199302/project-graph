// @vitest-environment jsdom

import type { Project } from "@/core/Project";
import { SectionRenderer } from "@/core/render/canvas2d/entityRenderer/section/SectionRenderer";
import { InputElement } from "@/core/render/domElement/inputElement";
import type { Section } from "@/core/stage/stageObject/entity/Section";
import { activeTabAtom, store, workspacePanelAtom } from "@/state";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { expect, it, vi } from "vitest";
import { ControllerUtils } from "./utilsControl";

vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (value: unknown) => value }));
vi.mock("@/core/TabWorkspace", () => ({}));
vi.mock("@/core/render/canvas2d/renderer", () => ({
  Renderer: { FONT_SIZE: 32, NODE_PADDING: 14, NODE_ROUNDED_RADIUS: 6 },
}));
vi.mock("@/core/service/Settings", () => ({
  Settings: { sectionBitTitleRenderType: "cover", defaultFontFamily: "sans-serif" },
}));
vi.mock("@/core/service/controlService/shortcutKeysEngine/KeyBindsUI", () => ({}));
vi.mock("@/core/stage/stageObject/entity/ReferenceBlockNode", () => ({}));
vi.mock("@/core/stage/stageObject/entity/MediaNode", () => ({}));
vi.mock("@/core/stage/stageObject/entity/SvgNode", () => ({}));
vi.mock("./utilsControlTools", () => ({ AutoCompleteManager: class {} }));

function setup(cameraScale: number, worldLocation: Vector, text = "原来的分组名", visibleTitle?: Rectangle) {
  const canvasBounds = new DOMRect(100, 50, 500, 300);
  const rectangle = new Rectangle(worldLocation, new Vector(500, 200));
  const section = {
    text,
    rectangle,
    color: Color.Transparent,
    isEditingTitle: false,
    rename(newTitle: string) {
      this.text = newTitle;
    },
  };
  const recordStep = vi.fn();
  const project = {
    camera: { currentScale: cameraScale, stopImmediately: vi.fn() },
    canvas: {
      element: { getBoundingClientRect: () => canvasBounds },
      viewToClient: (point: Vector) => point.multiply(0.5).add(new Vector(canvasBounds.left, canvasBounds.top)),
      viewToClientScale: () => Vector.same(0.5),
    },
    controller: { isCameraLocked: false, resetCountdownTimer: vi.fn() },
    entityRenderer: { getSectionTitleBounds: () => visibleTitle },
    historyManager: { recordStep },
    renderer: {
      transformWorld2View: (value: Vector | Rectangle) =>
        value instanceof Rectangle
          ? new Rectangle(value.location.multiply(cameraScale), value.size.multiply(cameraScale))
          : value.multiply(cameraScale),
    },
    sectionMethods: { isObjectBeLockedBySection: () => false },
    stageStyleManager: {
      currentStyle: {
        Background: Color.White,
        CollideBoxSelected: Color.Blue,
      },
    },
    textRenderer: {
      measureMultiLineTextSize: () => new Vector(112, 32),
      fitWrappedTextInRectangle: (title: string, bounds: Rectangle) => {
        if (!title) return;
        const lines = title.split("\n");
        const width = 0.9 * bounds.width;
        const fontSize = Math.min(width / Math.max(...lines.map((line) => line.length)), bounds.height * 0.9);
        return { fontSize, lineHeight: 1.15, width, lines };
      },
    },
    loop: vi.fn(),
  } as unknown as Project;
  project.sectionRenderer = new SectionRenderer(project);
  project.inputElement = new InputElement(project);

  const result = new ControllerUtils(project).editSectionTitle(section as Section);
  const input = document.activeElement as HTMLTextAreaElement;
  return { canvasBounds, section, input, project, recordStep, result };
}

it.each([new Vector(9900, 5900), new Vector(3000, 2800)])(
  "anchors a readable overview title editor at %o",
  async (point) => {
    const overviewTitle = new Rectangle(point.multiply(0.1).subtract(new Vector(0, 90)), new Vector(80, 24));
    const { canvasBounds, section, input, project, recordStep, result } = setup(0.1, point, undefined, overviewTitle);

    expect(input).toBeInstanceOf(HTMLTextAreaElement);
    expect(input.value).toBe("原来的分组名");
    expect(section.isEditingTitle).toBe(true);
    expect(input.style.fontSize).toBe("16px");
    expect(input.style.backgroundColor).toBe("rgb(245, 245, 245)");
    expect(input.style.outline).toBe("none");
    expect(parseFloat(input.style.left)).toBeGreaterThanOrEqual(canvasBounds.left);
    expect(parseFloat(input.style.left) + parseFloat(input.style.maxWidth)).toBeLessThanOrEqual(canvasBounds.right);
    expect(parseFloat(input.style.top)).toBeGreaterThanOrEqual(canvasBounds.top);
    expect(parseFloat(input.style.top) + parseFloat(input.style.maxHeight)).toBeLessThanOrEqual(canvasBounds.bottom);
    const sectionTop = canvasBounds.top + point.y * 0.05;
    expect(parseFloat(input.style.top) + parseFloat(input.style.minHeight)).toBeLessThan(sectionTop);

    input.value = "改名后立即可见";
    input.dispatchEvent(new Event("input"));
    expect(section.text).toBe(input.value);
    expect(input.isConnected).toBe(true);
    expect(recordStep).not.toHaveBeenCalled();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await result;

    expect(input.isConnected).toBe(false);
    expect(section.isEditingTitle).toBe(false);
    expect(project.controller.isCameraLocked).toBe(false);
    expect(recordStep).toHaveBeenCalledOnce();
  },
);

it("opens details in the workspace sidebar for the clicked node", () => {
  const first = { isSelected: true };
  const clicked = { isSelected: false };
  const stage = [first, clicked];
  const project = {
    stage,
    stageManager: {
      getSelectedEntities: () => stage.filter((node) => node.isSelected),
      clearSelectAll: () => {
        first.isSelected = clicked.isSelected = false;
      },
    },
    loop: vi.fn(),
  } as unknown as Project;
  const oldActive = store.get(activeTabAtom);
  const oldPanel = store.get(workspacePanelAtom);
  store.set(activeTabAtom, project);
  try {
    new ControllerUtils(project).editNodeDetails(clicked as Section);
    expect(project.stageManager.getSelectedEntities()).toEqual([clicked]);
    expect(store.get(workspacePanelAtom)).toEqual({ page: "details", open: true });
  } finally {
    store.set(activeTabAtom, oldActive);
    store.set(workspacePanelAtom, oldPanel);
  }
});

it("anchors the editor to the inset title and retains an unchanged multiline title", async () => {
  const title = "原来的分组名\n第二行";
  const { section, input, recordStep, result } = setup(1, new Vector(100, 100), title);
  expect(input.style.fontSize).toBe("16px");
  expect(input.style.left).toBe("152px");
  expect(input.style.top).toBe("102px");
  expect(input.style.minWidth).toBe("88px");
  expect(input.style.textAlign).toBe("left");
  expect(input.rows).toBe(1);
  expect(input.value).toBe(title);

  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  await result;
  expect(section.text).toBe(title);
  expect(recordStep).not.toHaveBeenCalled();
});

it("edits the centered title in place using its fitted font size and no visible field", async () => {
  const title = new Rectangle(new Vector(135, 155), new Vector(180, 90));
  const { canvasBounds, section, input, recordStep, result } = setup(0.5, new Vector(200, 300), "分组", title);
  try {
    expect(input.style.left).toBe(`${canvasBounds.left + title.center.x * 0.5}px`);
    expect(input.style.top).toBe(`${canvasBounds.top + title.center.y * 0.5}px`);
    expect(input.style.transform).toBe("translate(-50%, -50%)");
    expect(input.style.textAlign).toBe("center");
    expect(input.style.fontSize).toBe("45px");
    expect(input.style.backgroundColor).toBe("transparent");
    expect(input.style.border).toBe("0px");
    expect(input.style.boxShadow).toBe("");

    const initialWidth = input.style.width;
    input.value = "这是更长的分组标题";
    input.dispatchEvent(new Event("input"));
    const reducedSize = parseFloat(input.style.fontSize);
    expect(reducedSize).toBeLessThan(45);
    expect(input.style.width).toBe(initialWidth);
    expect(input.style.transform).toBe("translate(-50%, -50%)");
    expect(section.text).toBe("分组");
    expect(recordStep).not.toHaveBeenCalled();

    input.value = "新标题";
    input.dispatchEvent(new Event("input"));
    expect(parseFloat(input.style.fontSize)).toBeGreaterThan(reducedSize);
  } finally {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await result;
  }
  expect(section.text).toBe("新标题");
  expect(recordStep).toHaveBeenCalledOnce();
});

it.each([
  [2, "内置123组件"],
  [4, "内置组件123"],
] as const)("keeps the complete overview title visible when inserting at index %i", async (index, expected) => {
  const visibleTitle = new Rectangle(new Vector(135, 155), new Vector(180, 90));
  const { section, input, result } = setup(0.5, new Vector(200, 300), "内置组件", visibleTitle);
  // 模拟浏览器比 Canvas 的字体度量稍宽，在临界宽度会多换一行。
  const width = () => Math.ceil(parseFloat(input.style.fontSize) * input.value.length * 1.15);
  vi.spyOn(input, "scrollWidth", "get").mockImplementation(() => width());
  vi.spyOn(input, "scrollHeight", "get").mockImplementation(() => {
    const wraps = input.wrap !== "off" && width() > Math.ceil(parseFloat(input.style.width));
    return Math.ceil(parseFloat(input.style.lineHeight) * (wraps ? 2 : 1));
  });
  try {
    input.setRangeText("123", index, index, "end");
    input.scrollTop = 30;
    input.scrollLeft = 20;
    input.dispatchEvent(new InputEvent("input", { data: "123", inputType: "insertText" }));

    expect(input.value).toBe(expected);
    expect(input.selectionStart).toBe(index + 3);
    expect(input.selectionEnd).toBe(index + 3);
    expect(input.wrap).toBe("off");
    expect(input.scrollWidth).toBeLessThanOrEqual(Math.ceil(parseFloat(input.style.width)));
    expect(input.scrollHeight).toBeLessThanOrEqual(parseFloat(input.style.height));
    expect(input.scrollTop).toBe(0);
    expect(input.scrollLeft).toBe(0);
  } finally {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await result;
  }
  expect(section.text).toBe(expected);
});

it("starts with an empty field when editing an unnamed section", async () => {
  const { section, input, recordStep, result } = setup(1, new Vector(100, 100), "");
  expect(input.value).toBe("");
  expect(input.style.left).toBe("152px");
  expect(input.style.top).toBe("102px");

  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  await result;
  expect(section.text).toBe("");
  expect(recordStep).not.toHaveBeenCalled();
});

it("preserves existing line breaks during edits and inserts a new line with Shift+Enter", async () => {
  const { section, input, result, recordStep } = setup(0.1, new Vector(400, 200), "第一行\n第二行");
  expect(input.value).toBe("第一行\n第二行");
  input.value = "修改第一行\n第二行";
  input.dispatchEvent(new Event("input"));
  input.setSelectionRange(input.value.length, input.value.length);
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, cancelable: true }));
  expect(input.value).toBe("修改第一行\n第二行\n");
  expect(input.isConnected).toBe(true);

  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  await result;
  expect(section.text).toBe("修改第一行\n第二行\n");
  expect(recordStep).toHaveBeenCalledOnce();
});
