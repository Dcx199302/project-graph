// @vitest-environment jsdom

import type { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { Color, Vector } from "@graphif/data-structures";
import { afterEach, expect, it, vi } from "vitest";
import { Renderer } from "./renderer";

vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (value: unknown) => value }));
vi.mock("@/core/service/Settings", () => ({
  Settings: { isPauseRenderWhenManipulateOvertime: true, windowBackgroundAlpha: 0.72 },
}));
vi.mock("@/core/service/controlService/shortcutKeysEngine/KeyBindsUI", () => ({ KeyBindsUI: {} }));
vi.mock("@/core/stage/stageObject/abstract/StageEntity", () => ({ Entity: class {} }));
vi.mock("@/core/stage/stageObject/abstract/StageObject", () => ({ StageObject: class {} }));
vi.mock("@/core/stage/stageObject/association/ArcEdge", () => ({ ArcEdge: class {} }));
vi.mock("@/core/stage/stageObject/association/CubicCatmullRomSplineEdge", () => ({
  CubicCatmullRomSplineEdge: class {},
}));
vi.mock("@/core/stage/stageObject/association/LineEdge", () => ({ LineEdge: class {} }));
vi.mock("@/core/stage/stageObject/association/MutiTargetUndirectedEdge", () => ({
  MultiTargetUndirectedEdge: class {},
}));
vi.mock("@/core/stage/stageObject/entity/TextNode", () => ({ TextNode: class {} }));
vi.mock("@/utils/font", () => ({ getTextSize: vi.fn() }));

afterEach(() => vi.restoreAllMocks());

it("paints the resized canvas immediately, even when regular rendering is paused", () => {
  vi.spyOn(window, "devicePixelRatio", "get").mockReturnValue(2);
  const element = document.createElement("canvas");
  const setHeight = vi.spyOn(HTMLCanvasElement.prototype, "height", "set");
  const ctx = { clearRect: vi.fn(), setTransform: vi.fn(), imageSmoothingEnabled: false };
  const renderBackground = vi.fn();
  const renderNodes = vi.fn((): number => renderer.frameIndex);
  const renderer = new Renderer({
    canvas: { element, ctx },
    camera: { currentScale: 1, location: Vector.getZero(), shakeLocation: Vector.getZero() },
    stageStyleManager: { currentStyle: { Background: Color.White } },
    shapeRenderer: { renderRect: renderBackground },
    stageObjectColorManager: { renderWithColorPreview: (render: () => void) => render() },
    stageManager: { getSelectedStageObjects: () => [], getAssociations: () => [] },
    entityRenderer: {
      renderAllSectionsBackground: vi.fn(),
      renderAllEntities: renderNodes,
      renderAllSectionTitles: vi.fn(),
    },
    drawingControllerRenderer: { renderTempDrawing: vi.fn() },
    controller: {
      isManipulateOverTime: () => true,
      cutting: { warningEntity: [], warningAssociations: [], warningSections: [] },
      nodeConnection: { isUsing: false },
      layerMoving: { isActive: false },
      pressingKeySet: new Set(),
    },
    mouseInteraction: { hoverEdges: [], hoverSections: [], hoverMultiTargetEdges: [], hoverConnectPoints: [] },
    rectangleSelect: { getRectangle: () => null },
    keyboardOnlyGraphEngine: { isCreating: () => false },
    searchContentHighlightRenderer: { render: vi.fn() },
    keyBindHintEngine: { update: vi.fn(), render: vi.fn() },
    collaboration: { currentPresences: [], getRemoteCursors: () => [], getRemoteCursorChats: () => [] },
    tags: [],
  } as unknown as Project);

  renderer.resizeWindow(800, 600);
  expect(element.width).toBe(1600);
  expect(element.height).toBe(1200);
  expect(ctx.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0);
  expect(ctx.clearRect).toHaveBeenCalledWith(0, 0, 800, 600);
  expect(renderBackground.mock.calls[0][1].a).toBe(Settings.windowBackgroundAlpha);
  expect(renderNodes).toHaveBeenCalledOnce();

  renderer.tick();
  renderer.resizeWindow(800, 600);
  renderer.resizeWindow(0, 600);
  expect(renderNodes).toHaveBeenCalledOnce();

  renderer.resizeWindow(900, 600);
  expect(element.width).toBe(1800);
  expect(setHeight).toHaveBeenCalledOnce();
  expect(renderNodes.mock.results.map(({ value }) => value)).toEqual([1, 2]);
});
