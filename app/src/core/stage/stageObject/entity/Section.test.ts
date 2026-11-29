import { describe, expect, it, vi } from "vitest";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
vi.mock("@/core/Project", () => ({ Project: class {} }));
vi.mock("@/core/render/canvas2d/renderer", () => ({ Renderer: { FONT_SIZE: 24, NODE_PADDING: 10 } }));
vi.mock("@/core/service/Settings", () => ({ Settings: {} }));
vi.mock("@/core/stage/stageObject/abstract/ConnectableEntity", () => ({ ConnectableEntity: class {} }));
vi.mock("@/core/stage/stageObject/abstract/StageEntity", () => ({ Entity: class {} }));
vi.mock("@/core/stage/stageObject/association/MutiTargetUndirectedEdge", () => ({
  MultiTargetUndirectedEdge: class {},
}));
vi.mock("@/utils/font", () => ({
  getMultiLineTextSize: (text: string, fontSize: number) => {
    const lines = text.split("\n");
    return new Vector((Math.max(...lines.map((line) => line.length)) * fontSize) / 2, fontSize * lines.length);
  },
}));
import { Section } from "./Section";
import { MultiTargetUndirectedEdge } from "../association/MutiTargetUndirectedEdge";
import { CollisionBox } from "../collisionBox/collisionBox";

describe("section enclosure bounds", () => {
  it("reserves enough height for every title line in an empty or collapsed group", () => {
    const section = new Section({} as never, { text: "第一行\n第二行\n第三行\n第四行" });

    expect(section.rectangle.height).toBe(116);
    section.isCollapsed = true;
    expect(section.rectangle.height).toBe(116);
  });

  it("keeps the area to the right of a compact title usable after loading and renaming a group", () => {
    const left = new Rectangle(new Vector(100, 150), Vector.same(40));
    const right = new Rectangle(new Vector(420, 100), Vector.same(40));
    const originalChildBounds = [left.clone(), right.clone()];
    const children = [left, right].map((bounds) => ({ collisionBox: new CollisionBox([bounds]) }));
    const savedBounds = Rectangle.fromEdges(64, 14, 496, 226);
    const fullWidthHeader = new Rectangle(savedBounds.location, new Vector(savedBounds.width, 50));
    const section = new Section({ stageManager: { getAssociations: () => [] } } as never, {
      text: "标题\n第二行\n第三行",
      children: children as never,
      _collisionBoxNormal: new CollisionBox([...savedBounds.getBoundingLines(), fullWidthHeader]),
    });

    const titleBounds = () => section.collisionBox.shapes.at(-1)!.getRectangle();
    expect(section.rectangle.top).toBe(right.top - Section.contentPadding);
    expect(titleBounds().width).toBe(88);
    expect(section.collisionBox.isContainsPoint(titleBounds().center)).toBe(true);
    expect(section.collisionBox.isContainsPoint(new Vector(right.center.x, titleBounds().center.y))).toBe(false);

    section.rename("x".repeat(48) + "\n第二行\n第三行");
    expect(titleBounds().width).toBe(400);
    expect(titleBounds().bottom).toBe(right.top - Section.titleInset);
    expect(section.rectangle.top).toBe(right.top - section.contentTopPadding);

    section.rename("");
    expect(titleBounds().width).toBe(88);
    expect(section.rectangle.top).toBe(right.top - Section.contentPadding);
    expect(children.map((child) => child.collisionBox.getRectangle())).toEqual(originalChildBounds);
  });

  it.each(["convex", "circle"])("includes internal %s outlines but excludes crossing edges", (renderType) => {
    const node = (x: number) => ({
      collisionBox: new CollisionBox([new Rectangle(new Vector(x, 100), new Vector(40, 40))]),
    });
    const a = node(100),
      b = node(200),
      outside = node(2000);
    const edge = Object.assign(Object.create(MultiTargetUndirectedEdge.prototype), {
      renderType,
      associationList: [a, b],
      collisionBox: new CollisionBox([new Rectangle(new Vector(50, 20), new Vector(300, 300))]),
    });
    const crossing = Object.assign(Object.create(MultiTargetUndirectedEdge.prototype), {
      renderType,
      associationList: [a, outside],
      collisionBox: new CollisionBox([new Rectangle(new Vector(-1000, -1000), new Vector(4000, 4000))]),
    });
    const section = Object.assign(Object.create(Section.prototype), {
      text: "group",
      children: [a, b],
      project: { stageManager: { getAssociations: () => [edge, crossing] } },
      _collisionBoxNormal: new CollisionBox([]),
      collapsedCollisionBox: () => new CollisionBox([]),
    });
    section.adjustLocationAndSize();
    let rect = section._collisionBoxNormal.getRectangle();
    expect(rect.left).toBe(14);
    expect(rect.right).toBe(386);
    expect(rect.bottom).toBe(356);
    edge.renderType = "line";
    section.adjustLocationAndSize();
    rect = section._collisionBoxNormal.getRectangle();
    expect(rect.left).toBe(64);
    expect(rect.right).toBe(276);
    expect(rect.bottom).toBe(176);
  });
});
