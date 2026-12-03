import { describe, expect, it, vi } from "vitest";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import type { Project } from "@/core/Project";

vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (value: unknown) => value }));
vi.mock("@/core/service/Settings", () => ({
  Settings: {
    moveAmplitude: 2,
    moveFriction: 0.1,
    scaleExponent: 0.11,
    scaleCameraByMouseLocation: true,
    cameraResetViewPaddingRate: 1,
    cameraResetMaxScale: 5,
  },
}));
vi.mock("../service/feedbackService/SoundService", () => ({
  SoundService: { play: { viewAdjustSoundFile: vi.fn() } },
}));
vi.mock("@/core/stage/stageObject/abstract/StageEntity", () => ({ Entity: class {} }));
vi.mock("@/core/stage/stageObject/entity/Section", () => ({ Section: class {} }));
import { Camera } from "./Camera";
import { ConnectableEntity } from "./stageObject/abstract/ConnectableEntity";
import { Section } from "./stageObject/entity/Section";

describe("fit view", () => {
  it.each([1, 0.5])("keeps 15 px on all sides at UI scale %s and restores the previous view", (uiScale) => {
    const w = 1000;
    const h = 600;
    const center = new Vector(400, -200);
    const size = new Vector(w - 30 / uiScale, h - 30 / uiScale).multiply(2);
    const camera = new Camera({
      renderer: { w, h },
      canvas: { viewToClientScale: () => new Vector(uiScale, uiScale) },
      stageManager: { getCenter: () => center, getSize: () => size, getSelectedEntities: () => [] },
    } as unknown as Project);
    const original = new Vector(123, 456);
    camera.location = original.clone();
    camera.currentScale = 2;
    camera.targetScale = 3;

    camera.toggleFitView();
    expect(camera.location).toEqual(center);
    expect(((w - size.x * camera.currentScale) / 2) * uiScale).toBeCloseTo(15);
    expect(((h - size.y * camera.currentScale) / 2) * uiScale).toBeCloseTo(15);

    camera.toggleFitView();
    expect(camera.location).toEqual(original);
    expect(camera.currentScale).toBe(2);
    expect(camera.targetScale).toBe(2);
    camera.toggleFitView();
    expect(camera.location).toEqual(center);
    expect(camera.currentScale).toBe(0.5);
  });

  it("fits a new selection after moving the view and records the latest position", () => {
    const bounds = new Rectangle(new Vector(60, 90), new Vector(200, 100));
    const selected = vi.fn(() => [{ collisionBox: { getRectangle: () => bounds } }]);
    const camera = new Camera({
      renderer: { w: 800, h: 400 },
      canvas: { viewToClientScale: () => new Vector(1, 1) },
      stageManager: {
        getSelectedEntities: selected,
        getCenter: () => Vector.getZero(),
        getSize: () => new Vector(2000, 1000),
      },
    } as unknown as Project);
    camera.toggleFitView();
    expect(camera.location).toEqual(bounds.center);
    expect(camera.currentScale).toBe(4);

    camera.panByViewDelta(new Vector(60, 80));
    const moved = camera.location.clone();
    const nextBounds = new Rectangle(new Vector(-100, 30), new Vector(400, 100));
    selected.mockReturnValue([{ collisionBox: { getRectangle: () => nextBounds } }]);
    camera.toggleFitView();
    expect(camera.location).toEqual(nextBounds.center);
    expect(camera.currentScale).toBe(2);
    camera.toggleFitView();
    expect(camera.location).toEqual(Vector.getZero());
    camera.toggleFitView();
    expect(camera.location).toEqual(nextBounds.center);
    camera.restoreCameraState();
    expect(camera.location).toEqual(moved);
    expect(camera.currentScale).toBe(4);
  });

  it.each([false, true])("fits a newly selected range from a fitted view (same bounds: %s)", (sameBounds) => {
    const firstBounds = new Rectangle(new Vector(60, 90), new Vector(200, 100));
    const secondBounds = sameBounds ? firstBounds : new Rectangle(new Vector(-240, 70), new Vector(300, 160));
    const selected = vi.fn(() => [
      { uuid: "first", selectionOrder: 1, collisionBox: { getRectangle: () => firstBounds } },
    ]);
    const center = new Vector(400, 200);
    const camera = new Camera({
      renderer: { w: 800, h: 400 },
      canvas: { viewToClientScale: () => new Vector(1, 1) },
      stageManager: {
        getSelectedEntities: selected,
        getCenter: () => center,
        getSize: () => new Vector(1540, 740),
      },
    } as unknown as Project);
    camera.toggleFitView();
    expect(camera.location).toEqual(firstBounds.center);

    selected.mockReturnValue([
      { uuid: "second", selectionOrder: 2, collisionBox: { getRectangle: () => secondBounds } },
    ]);
    camera.toggleFitView();
    expect(camera.location).toEqual(secondBounds.center);
    camera.toggleFitView();
    expect(camera.location).toEqual(center);
    expect(camera.currentScale).toBe(0.5);
    camera.toggleFitView();
    expect(camera.location).toEqual(secondBounds.center);
  });

  it("cycles between the selection's immediate graph neighbors and its nearest common section", () => {
    const outer = section("outer", new Rectangle(new Vector(-50, -100), new Vector(600, 350)));
    const left = section("left", new Rectangle(new Vector(0, -30), new Vector(220, 180)), outer);
    const right = section("right", new Rectangle(new Vector(250, -30), new Vector(150, 180)), outer);
    const parent = node("parent", 10, left);
    const selected = node("selected", 80, left);
    const child = node("child", 150, left);
    const other = node("other", 300, right);
    const grandchild = node("grandchild", 345, right);
    const children = new Map([
      [selected, [child]],
      [child, [grandchild]],
    ]);
    const stageCenter = vi.fn(() => new Vector(1000, 1000));
    const getSelectedEntities = vi.fn(() => [selected]);
    const camera = makeCamera(getSelectedEntities, stageCenter, {
      nodeParentArray: (entity: ConnectableEntity) => (entity === selected ? [parent] : []),
      nodeChildrenArray: (entity: ConnectableEntity) => children.get(entity) ?? [],
    });
    const originalLocation = new Vector(42, 42);
    camera.location = originalLocation;
    const localCenter = new Vector(90, 15);

    camera.toggleFitView();
    expect(camera.location).toEqual(localCenter);
    camera.toggleFitView();
    expect(camera.location).toEqual(left.rectangle.center);
    camera.toggleFitView();
    expect(camera.location).toEqual(localCenter);
    camera.restoreCameraState();
    expect(camera.location).toEqual(originalLocation);

    getSelectedEntities.mockReturnValue([selected, other]);
    camera.toggleFitView();
    expect(camera.location).toEqual(new Vector(165, 15));
    camera.toggleFitView();
    expect(camera.location).toEqual(outer.rectangle.center);
    expect(stageCenter).not.toHaveBeenCalled();
  });

  it("cycles from a selected section to its parent and keeps a root section in focus", () => {
    const root = section("root", new Rectangle(new Vector(0, 0), new Vector(600, 300)));
    const child = section("child", new Rectangle(new Vector(30, 30), new Vector(100, 80)), root);
    const getSelectedEntities = vi.fn(() => [child]);
    const stageCenter = vi.fn(() => new Vector(1000, 1000));
    const camera = makeCamera(getSelectedEntities, stageCenter);

    camera.toggleFitView();
    expect(camera.location).toEqual(child.rectangle.center);
    camera.toggleFitView();
    expect(camera.location).toEqual(root.rectangle.center);
    camera.toggleFitView();
    expect(camera.location).toEqual(child.rectangle.center);

    getSelectedEntities.mockReturnValue([root]);
    camera.toggleFitView();
    camera.toggleFitView();
    expect(camera.location).toEqual(root.rectangle.center);
    expect(stageCenter).not.toHaveBeenCalled();
  });
});

function section(uuid: string, rectangle: Rectangle, parentSection: Section | null = null): Section {
  return Object.assign(Object.create(Section.prototype), {
    uuid,
    rectangle,
    parentSection,
    collisionBox: { getRectangle: () => rectangle },
  });
}

function node(uuid: string, x: number, parentSection: Section): ConnectableEntity {
  return Object.assign(Object.create(ConnectableEntity.prototype), {
    uuid,
    parentSection,
    collisionBox: { getRectangle: () => new Rectangle(new Vector(x, 0), new Vector(20, 30)) },
  });
}

function makeCamera(
  getSelectedEntities: Project["stageManager"]["getSelectedEntities"],
  getCenter: () => Vector,
  graphMethods?: Pick<Project["graphMethods"], "nodeParentArray" | "nodeChildrenArray">,
) {
  return new Camera({
    renderer: { w: 800, h: 400 },
    canvas: { viewToClientScale: () => Vector.same(1) },
    stageManager: { getCenter, getSize: () => new Vector(1540, 740), getSelectedEntities },
    sectionMethods: {
      isEntityInSection(entity: ConnectableEntity, section: Section) {
        for (let parent = entity.parentSection; parent; parent = parent.parentSection) {
          if (parent === section) return true;
        }
        return false;
      },
    },
    graphMethods,
  } as unknown as Project);
}

describe("camera after direct gestures", () => {
  it("stops sustained keyboard zoom out at 1% and allows zoom in past 300%", () => {
    const renderer = { transformWorld2View: () => Vector.getZero() };
    const camera = new Camera({ renderer } as unknown as Project);
    camera.currentScale = camera.targetScale = 2.99;
    camera.isStartZoomIn = true;
    camera.tick();
    expect(camera.targetScale).toBeGreaterThan(3);

    camera.currentScale = camera.targetScale = 0.0101;
    camera.isStartZoomIn = false;
    camera.isStartZoomOut = true;
    camera.tick();
    expect(camera.targetScale).toBe(0.01);
  });

  it("fits the project even when the canvas mounts after the first ten frames", () => {
    const renderer = { w: 0, h: 0, transformWorld2View: () => Vector.getZero() };
    const center = new Vector(4000, -3000);
    const getCenter = vi.fn(() => center.clone());
    const camera = new Camera({
      renderer,
      stageManager: { getCenter, getSize: () => new Vector(2000, 1000) },
    } as unknown as Project);
    for (let i = 0; i < 30; i++) camera.tick();
    expect(getCenter).not.toHaveBeenCalled();
    renderer.w = 1000;
    renderer.h = 500;
    camera.tick();
    expect(camera.location).toEqual(center);
    expect(camera.currentScale).toBe(0.5);
    for (let i = 0; i < 30; i++) camera.tick();
    expect(getCenter).toHaveBeenCalledOnce();
  });
  it("keeps the exact scale and location over idle frames", () => {
    const renderer = { transformWorld2View: vi.fn(() => new Vector(50, 50)) };
    const camera = new Camera({ renderer } as unknown as Project);
    Object.assign(camera, { hasResetOnOpen: true });
    camera.location = new Vector(689.852530163047, -790.7953028402999);
    camera.currentScale = camera.targetScale = 0.07422735362687596;
    const location = camera.location.clone();
    for (let i = 0; i < 240; i++) camera.tick();
    expect(camera.currentScale).toBe(0.07422735362687596);
    expect(camera.targetScale).toBe(camera.currentScale);
    expect(camera.location).toEqual(location);
  });
});

it.each([
  [1, 1.15],
  [1, 0.87],
  [0.01, 0.0115],
  [8, 9.2],
])("settles zoom from %s to %s without shifting its pointer anchor or overshooting", (initial, target) => {
  const size = new Vector(1000, 600);
  const center = size.divide(2);
  const renderer = {
    w: size.x,
    h: size.y,
    transformWorld2View: (point: Vector) =>
      point.subtract(camera.location).multiply(camera.currentScale).add(center).add(camera.shakeLocation),
    transformView2World: (point: Vector) =>
      point.subtract(camera.shakeLocation).subtract(center).divide(camera.currentScale).add(camera.location),
  };
  const camera = new Camera({ renderer } as unknown as Project);
  Object.assign(camera, { hasResetOnOpen: true });
  camera.shakeLocation.x = 12;
  camera.shakeLocation.y = -9;
  camera.currentScale = camera.targetScale = initial;
  camera.tick();

  const pointer = new Vector(50, 150);
  camera.targetLocationByScale = renderer.transformView2World(pointer);
  camera.targetScale = target;
  camera.tick();
  expect(camera.currentScale).toBeCloseTo(initial + (target - initial) * 0.11, 12);

  for (let frame = 1; frame < 35; frame++) {
    const previousDistance = Math.abs(target - camera.currentScale);
    camera.tick();
    expect(Math.abs(target - camera.currentScale)).toBeLessThanOrEqual(previousDistance);
    expect((target - camera.currentScale) * Math.sign(target - initial)).toBeGreaterThanOrEqual(0);
    const anchor = renderer.transformWorld2View(camera.targetLocationByScale);
    expect(anchor.distance(pointer)).toBeLessThan(1e-8);
  }
  expect(camera.currentScale).toBe(target);
  const settledLocation = camera.location.clone();
  for (let frame = 0; frame < 60; frame++) camera.tick();
  expect(camera.location).toEqual(settledLocation);
  expect(camera.currentScale).toBe(target);
});
