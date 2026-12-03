import { describe, expect, it, vi } from "vitest";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import type { Project } from "@/core/Project";
import type { Section } from "@/core/stage/stageObject/entity/Section";

vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (value: unknown) => value }));
vi.mock("@/core/render/canvas2d/renderer", () => ({
  Renderer: { FONT_SIZE: 16, NODE_PADDING: 4, NODE_ROUNDED_RADIUS: 12 },
}));
vi.mock("@/core/service/Settings", () => ({
  Settings: { sectionBigTitleOpacity: 0.5, sectionBackgroundFillMode: "titleOnly", sectionBitTitleRenderType: "cover" },
}));
vi.mock("@/utils/font", () => ({}));
vi.mock("i18next", () => ({ default: { t: () => "添加标题" } }));
import { SectionRenderer } from "./SectionRenderer";

describe("section overview title detail", () => {
  it("keeps the compact title inside the upper-left corner and gives short and empty titles a minimum width", () => {
    const camera = { currentScale: 1 };
    const background = vi.fn();
    const drawText = vi.fn();
    const ctx = { save: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), restore: vi.fn() };
    const section = {
      text: "short\nsecond line",
      color: Color.Blue,
      rectangle: new Rectangle(new Vector(20, 1200), new Vector(600, 300)),
    } as Section;
    const originalRectangle = section.rectangle.clone();
    const viewport = new Rectangle(Vector.getZero(), new Vector(3000, 4000));
    const renderer = new SectionRenderer({
      camera,
      canvas: { ctx },
      renderer: {
        transformWorld2View: (rectangle: Rectangle) =>
          new Rectangle(rectangle.location.multiply(camera.currentScale), rectangle.size.multiply(camera.currentScale)),
      },
      sectionMethods: { isSectionBigTitleActive: () => false },
      stageStyleManager: { currentStyle: { Background: Color.White, StageObjectBorder: Color.Black } },
      shapeRenderer: { renderRect: background },
      textRenderer: {
        measureMultiLineTextSize: (title: string, fontSize: number) =>
          new Vector((title.length * fontSize) / 2, fontSize),
        renderText: drawText,
      },
    } as unknown as Project);

    for (const scale of [1, 2, 0.3, 1]) {
      camera.currentScale = scale;
      renderer.renderBackgroundColor(section);
      const title = renderer.renderTitle(section, viewport)!;

      expect(title.size).toEqual(new Vector(152, 24));
      expect(title.left).toBe(section.rectangle.left * scale + 4);
      expect(title.top).toBe(section.rectangle.top * scale + 4);
      expect(drawText.mock.lastCall?.slice(0, 3)).toEqual([
        "short second line",
        title.location.add(new Vector(8, 4)),
        16,
      ]);
      expect(ctx.rect).toHaveBeenLastCalledWith(title.left, title.top, title.width, title.height);
      expect(section.rectangle).toEqual(originalRectangle);
    }
    expect(background).not.toHaveBeenCalled();

    camera.currentScale = 0.25;
    expect(renderer.renderTitle(section, viewport)).toBeUndefined();
    camera.currentScale = 1;
    section.text = "长标题".repeat(40);
    expect(renderer.renderTitle(section, viewport)).toBeUndefined();
    camera.currentScale = 0.05;
    expect(renderer.renderTitle(section, viewport)).toBeUndefined();
    expect(drawText).toHaveBeenCalledTimes(4);
    expect(ctx.clip).toHaveBeenCalledTimes(4);
    expect(ctx.restore).toHaveBeenCalledTimes(4);
    section.text = "";
    expect(renderer.renderTitle(section, viewport)).toBeDefined();
    expect(drawText).toHaveBeenCalledTimes(4);
    camera.currentScale = 1;

    section.text = "short";
    expect(renderer.renderTitle(section, viewport)?.size).toEqual(new Vector(88, 24));
    section.text = "";
    expect(renderer.renderTitle(section, viewport)?.size).toEqual(new Vector(88, 24));
    expect(background.mock.lastCall?.[1]).toEqual(Color.Transparent);
    expect(drawText.mock.lastCall?.[0]).toBe("添加标题");
    section.isCollapsed = true;
    expect(renderer.renderTitle(section, viewport)?.top).toBe(section.rectangle.top + 4);
    section.isEditingTitle = true;
    expect(renderer.renderTitle(section, viewport)).toBeUndefined();
  });

  it.each([
    [0.1, 0.2],
    [0.25, 0.5],
    [1, 2],
    [2, 2.5],
    [8, 2.875],
  ])("draws subtle section borders at scale %s", (scale, width) => {
    const draw = vi.fn();
    const borderColor = Color.Black.toNewAlpha(0.8);
    const renderer = new SectionRenderer({
      camera: { currentScale: scale },
      renderer: { transformWorld2View: (point: Vector) => point },
      sectionMethods: { isSectionBigTitleActive: () => true },
      stageStyleManager: { currentStyle: { StageObjectBorder: borderColor } },
      shapeRenderer: { renderRect: draw, renderDashedRect: draw },
      references: { sections: {} },
    } as unknown as Project);
    for (const parentSection of [undefined, {} as Section]) {
      const section = {
        text: "Group",
        color: Color.Transparent,
        parentSection,
        rectangle: new Rectangle(Vector.getZero(), new Vector(800, 400)),
      } as Section;
      const expectedWidth = parentSection ? width : Math.max(1, width);
      for (const borderStyle of ["solid", "dashed"] as const) {
        section.borderStyle = borderStyle;
        renderer.render(section);
        expect(draw.mock.lastCall?.[2]).toEqual(borderColor.toNewAlpha(0.48));
        expect(draw.mock.lastCall?.[3]).toBe(expectedWidth);
      }
      section.isCollapsed = true;
      draw.mockClear();
      renderer.render(section);
      expect(draw.mock.calls.map((call) => call[2].a)).toEqual([0.48, 0.48]);
      expect(draw.mock.calls.map((call) => call[3])).toEqual([expectedWidth, expectedWidth]);
    }
  });

  it("keeps the overview highlight separate from the title glyphs", () => {
    const background = vi.fn();
    const renderer = new SectionRenderer({
      camera: { currentScale: 1 },
      renderer: { transformWorld2View: (rectangle: Rectangle) => rectangle },
      sectionMethods: { isSectionBigTitleActive: () => true },
      stageStyleManager: { currentStyle: { Background: Color.Black } },
      shapeRenderer: { renderRect: background },
    } as unknown as Project);
    const section = {
      color: Color.Transparent,
      rectangle: new Rectangle(Vector.getZero(), new Vector(80, 40)),
      isEditingTitle: true,
    } as Section;
    renderer.renderOverviewHighlight(section);
    expect(background).toHaveBeenCalledWith(section.rectangle, Color.Black.toNewAlpha(0.5), Color.Transparent, 0, 12);
  });
});
