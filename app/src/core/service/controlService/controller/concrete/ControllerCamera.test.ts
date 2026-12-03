import { describe, expect, it, vi } from "vitest";
import { Vector } from "@graphif/data-structures";

vi.mock("@/core/service/Settings", () => ({
  Settings: {
    enableWindowsTouchPad: true,
    moveAmplitude: 2,
    moveFriction: 0.1,
    scaleExponent: 0.2,
    scaleCameraByMouseLocation: true,
    mouseWheelMode: "zoom",
    macTrackpadAndMouseWheelDifference: "trackpadIntAndWheelFloat",
    macTrackpadScaleSensitivity: 0.5,
  },
}));
vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (value: unknown) => value }));
vi.mock("@/core/service/feedbackService/SoundService", () => ({ SoundService: {} }));
vi.mock("@/core/stage/stageObject/abstract/StageEntity", () => ({ Entity: class {} }));
vi.mock("@/core/stage/stageObject/entity/Section", () => ({ Section: class {} }));
vi.mock("@/core/service/feedbackService/effectEngine/concrete/MouseTipFeedbackEffect", () => ({
  MouseTipFeedbackEffect: { default: vi.fn() },
}));
vi.mock("@/utils/externalOpen", () => ({ openBrowserOrFileByEntity: vi.fn() }));
const platform = vi.hoisted(() => ({ isMac: false }));
vi.mock("@/utils/platform", () => ({
  get isMac() {
    return platform.isMac;
  },
  isIpad: false,
}));
vi.stubGlobal("WheelEvent", { DOM_DELTA_PIXEL: 0, DOM_DELTA_LINE: 1 });

import { ControllerCameraClass } from "./ControllerCamera";
import type { Project } from "@/core/Project";
import { Camera } from "@/core/stage/Camera";
import { Settings } from "@/core/service/Settings";

function setup(w = 100, h = 100) {
  const center = new Vector(w / 2, h / 2);
  const project = {
    controller: {
      isCameraLocked: false,
      pressingKeySet: new Set<string>(),
      isMouseDown: [false, false, false],
      setCursorName: vi.fn(),
    },
    canvas: { clientToView: (x: number, y: number) => new Vector(x, y) },
    effects: { addEffect: vi.fn() },
    renderer: {
      w,
      h,
      transformView2World: (p: Vector) => p.subtract(center).divide(camera.currentScale).add(camera.location),
      transformWorld2View: (p: Vector) => p.subtract(camera.location).multiply(camera.currentScale).add(center),
    },
  } as unknown as Project;
  const camera = (project.camera = new Camera(project));
  camera.targetScale = 2;
  Object.assign(camera, { hasResetOnOpen: true });
  return { camera, project, control: new ControllerCameraClass(project) };
}
const wheel = (values: Partial<WheelEvent>) =>
  ({
    deltaMode: 0,
    deltaX: 0,
    deltaY: 0,
    clientX: 50,
    clientY: 50,
    timeStamp: 1000,
    ctrlKey: false,
    ...values,
  }) as WheelEvent;

it("toggles between hand and selection modes on consecutive clicks", () => {
  const { control, project } = setup();
  const originalMode = Settings.mouseLeftMode;
  Settings.mouseLeftMode = "selectAndMove";
  try {
    expect(control.toggleMouseDragMode()).toBe(true);
    expect(Settings.mouseLeftMode).toBe("drag");
    expect(control.toggleMouseDragMode()).toBe(true);
    expect(Settings.mouseLeftMode).toBe("selectAndMove");
    project.controller.isCameraLocked = true;
    expect(control.toggleMouseDragMode()).toBe(false);
    expect(Settings.mouseLeftMode).toBe("selectAndMove");
  } finally {
    Settings.mouseLeftMode = originalMode;
  }
});

describe("trackpad camera handoff", () => {
  it.each([
    [1e-6, 0.01],
    [1e6, 1e6],
  ])("applies gesture zoom at %s as %s and keeps its anchor", (scale, expected) => {
    const { camera, project } = setup();
    camera.applyGesture(new Vector(50, 50), new Vector(60, 60), scale);
    expect(camera.currentScale).toBe(expected);
    expect(project.renderer.transformWorld2View(Vector.getZero()).x).toBeCloseTo(60);
    const location = camera.location.clone();
    for (let i = 0; i < 10; i++) camera.tick();
    expect(camera.currentScale).toBe(expected);
    expect(camera.location).toEqual(location);
  });
  it("stops wheel zoom out at 1%, reverses immediately, and allows zoom in past 300%", () => {
    const { camera, control } = setup();
    camera.currentScale = camera.targetScale = 0.0101;
    control.mousewheel(wheel({ deltaY: 100 }));
    expect(camera.targetScale).toBe(0.01);
    control.mousewheel(wheel({ deltaY: 100 }));
    expect(camera.targetScale).toBe(0.01);
    control.mousewheel(wheel({ deltaY: -100 }));
    expect(camera.targetScale).toBeCloseTo(0.01 * Math.exp(0.14), 8);

    camera.currentScale = camera.targetScale = 2.9;
    control.mousewheel(wheel({ deltaY: -100 }));
    expect(camera.targetScale).toBeCloseTo(2.9 * Math.exp(0.14));
  });
  it("keeps subpixel scroll input from restarting zoom or moving the zoom anchor", () => {
    const { camera, control } = setup();
    camera.targetScale = 1;
    control.mousewheel(wheel({ deltaY: -100 }));
    const target = camera.targetScale;
    const anchor = camera.targetLocationByScale;
    camera.currentScale = target;
    const location = camera.location.clone();

    for (let i = 1; i <= 12; i++) {
      control.mousewheel(wheel({ deltaY: -1, clientX: 55, timeStamp: 1000 + i * 80 }));
      camera.tick();
      expect(camera.currentScale).toBe(target);
      expect(camera.targetScale).toBe(target);
      expect(camera.targetLocationByScale).toBe(anchor);
    }
    expect(camera.location).toEqual(location);
    control.mousewheel(wheel({ deltaY: -1, clientX: 55, timeStamp: 2040 }));
    expect(camera.targetScale).toBeCloseTo(target * Math.exp(13 * 0.0014), 10);
    expect(camera.targetLocationByScale.x).toBeCloseTo(5 / target, 12);
  });
  it("smooths macOS pixel wheel zoom over a few frames, then stays still through a mixed tail", () => {
    platform.isMac = true;
    let now = 1000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    try {
      const { camera, control, project } = setup(800, 600);
      const pointer = new Vector(300, 225);
      const anchor = project.renderer.transformView2World(pointer);
      camera.targetScale = 1;
      control.mousewheel(wheel({ deltaY: -4.635, clientX: pointer.x, clientY: pointer.y }));
      const firstTarget = camera.targetScale;
      expect(firstTarget).toBeCloseTo(Math.exp(4.635 * 0.0014), 12);
      expect(camera.currentScale).toBe(1);
      now = 1016;
      camera.tick();
      expect(camera.currentScale).toBeGreaterThan(1);
      expect(camera.currentScale).toBeLessThan(firstTarget);

      now = 1032;
      const previousScale = camera.currentScale;
      control.mousewheel(wheel({ deltaY: -4.635, clientX: pointer.x, clientY: pointer.y, timeStamp: now }));
      const target = camera.targetScale;
      expect(target).toBeCloseTo(firstTarget * Math.exp(4.635 * 0.0014), 12);
      camera.tick();
      expect(camera.currentScale).toBeGreaterThan(previousScale + (target - previousScale) * Settings.scaleExponent);
      expect(camera.currentScale).toBeLessThan(target);
      expect(project.renderer.transformWorld2View(anchor).distance(pointer)).toBeLessThan(1e-8);
      for (const frameTime of [1048, 1064]) {
        const previousScale = camera.currentScale;
        now = frameTime;
        camera.tick();
        expect(camera.currentScale).toBeGreaterThan(previousScale);
        expect(camera.currentScale).toBeLessThan(target);
      }

      now = 1104;
      camera.tick();
      expect(camera.currentScale).toBe(target);
      expect(project.renderer.transformWorld2View(anchor).distance(pointer)).toBeLessThan(1e-8);
      const location = camera.location.clone();

      for (let i = 1; i <= 12; i++) {
        now = 1104 + i * 80;
        control.mousewheel(
          wheel({ deltaY: i === 4 ? -1 : -0.01, clientX: pointer.x, clientY: pointer.y, timeStamp: now }),
        );
        camera.tick();
        expect(camera.targetScale).toBe(target);
        expect(camera.currentScale).toBe(target);
        expect(camera.location).toEqual(location);
      }
      now = 2400;
      control.mousewheel(wheel({ deltaY: -4.635, clientX: pointer.x, clientY: pointer.y, timeStamp: now }));
      expect(camera.targetScale).toBeCloseTo(target * Math.exp(4.635 * 0.0014), 12);
    } finally {
      clock.mockRestore();
      platform.isMac = false;
    }
  });
  it("still eases discrete macOS mouse wheel zoom", () => {
    platform.isMac = true;
    try {
      const { camera, control } = setup();
      camera.targetScale = 1;
      control.mousewheel(wheel({ deltaY: -3, deltaMode: WheelEvent.DOM_DELTA_LINE }));
      expect(camera.targetScale).toBeCloseTo(Math.exp(0.14));
      expect(camera.currentScale).toBe(1);
      camera.tick();
      expect(camera.currentScale).toBeGreaterThan(1);
      expect(camera.currentScale).toBeLessThan(camera.targetScale);
    } finally {
      platform.isMac = false;
    }
  });
  it("filters the tail of a macOS pinch represented by fractional wheel deltas", () => {
    platform.isMac = true;
    let now = 1000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    try {
      const { camera, control } = setup();
      camera.targetScale = camera.currentScale;
      control.mousewheel(wheel({ deltaY: -1.5 }));
      const target = 1.08 ** 1.5;
      expect(camera.targetScale).toBeCloseTo(target);
      now = 1072;
      camera.tick();
      expect(camera.currentScale).toBe(camera.targetScale);
      for (let i = 1; i <= 12; i++) {
        now = 1000 + i * 80;
        control.mousewheel(wheel({ deltaY: -0.01, timeStamp: now }));
        camera.tick();
        expect(camera.currentScale).toBe(camera.targetScale);
        expect(camera.targetScale).toBeCloseTo(target, 12);
      }
    } finally {
      clock.mockRestore();
      platform.isMac = false;
    }
  });
  it("direct panning clears velocity, queued movement and old zoom targets", () => {
    const { camera, control } = setup();
    camera.speed = new Vector(5, 3);
    camera.accelerateCommander = new Vector(1, 1);
    camera.isStartZoomIn = true;
    camera.bombMove(new Vector(1000, 1000));
    control.mousewheel(wheel({ deltaX: 20, deltaY: 12 }));
    for (let i = 0; i < 240; i++) camera.tick();
    expect(camera.location).toEqual(new Vector(5, 3));
    expect(camera.currentScale).toBe(1);
  });
  it("mouse drag survives a zoom between pointer moves without snapping to the old world anchor", () => {
    const { camera, control, project } = setup();
    project.controller.isMouseDown[1] = true;
    control.mousedown({ button: 1, clientX: 50, clientY: 50 } as MouseEvent);
    control.mousemove({ clientX: 60, clientY: 50 } as MouseEvent);
    expect(camera.location.x).toBe(-10);
    control.mousewheel(wheel({ ctrlKey: true, deltaY: -10, clientX: 60, timeStamp: 1000 }));
    const location = camera.location.x;
    control.mousemove({ clientX: 60, clientY: 50 } as MouseEvent);
    expect(camera.location.x).toBe(location);
    control.mouseup({ button: 1 } as MouseEvent);
    expect(control.isUsingMouseGrabMove).toBe(false);
  });
  it.each([0, 1])("pans a blank canvas for button %i in the hand tool and stops on release", (button) => {
    const { camera, control, project } = setup();
    const originalMode = Settings.mouseLeftMode;
    const originalRight = Settings.mouseRightDragBackground;
    Settings.mouseLeftMode = "drag";
    Settings.mouseRightDragBackground = "moveCamera";
    try {
      project.controller.isMouseDown[button] = true;
      control.mousedown({ button, clientX: 50, clientY: 50 } as MouseEvent);
      control.mousemove({ clientX: 65, clientY: 50 } as MouseEvent);
      expect(camera.location.x).toBe(-15);
      control.mouseup({ button } as MouseEvent);
      control.mousemove({ clientX: 80, clientY: 50 } as MouseEvent);
      expect(camera.location.x).toBe(-15);
    } finally {
      Settings.mouseLeftMode = originalMode;
      Settings.mouseRightDragBackground = originalRight;
    }
  });
  it("combines pinch and pan and stays completely still for 240 ticks after release", () => {
    const { camera, control, project } = setup();
    control.mousewheel(wheel({ ctrlKey: true, deltaY: 0 }));
    const anchor = new Vector(0, 0);
    control.mousewheel(wheel({ ctrlKey: true, deltaY: -10, clientX: 70, clientY: 60, timeStamp: 1016 }));
    expect(project.renderer.transformWorld2View(anchor).x).toBeCloseTo(70);
    expect(project.renderer.transformWorld2View(anchor).y).toBeCloseTo(60);
    control.mousewheel(wheel({ ctrlKey: true, deltaY: 0, clientX: 80, clientY: 65, timeStamp: 1032 }));
    const location = camera.location.clone(),
      scale = camera.currentScale;
    for (let i = 0; i < 240; i++) camera.tick();
    expect(camera.location).toEqual(location);
    expect(camera.currentScale).toBe(scale);
    expect(camera.speed.isZero()).toBe(true);
  });
  it("handles touch-screen pinch with the same anchor and leaves no release acceleration", () => {
    const { camera, control, project } = setup();
    const touches = (points: number[][]) =>
      ({
        touches: points.map(([clientX, clientY]) => ({ clientX, clientY })),
        preventDefault: vi.fn(),
      }) as unknown as TouchEvent;
    control.touchstart(
      touches([
        [30, 50],
        [70, 50],
      ]),
    );
    control.touchmove(
      touches([
        [20, 60],
        [100, 60],
      ]),
    );
    expect(camera.currentScale).toBe(2);
    expect(project.renderer.transformWorld2View(new Vector(0, 0))).toEqual(new Vector(60, 60));
    control.touchend(touches([]));
    const location = camera.location.clone();
    for (let i = 0; i < 240; i++) camera.tick();
    expect(camera.location).toEqual(location);
  });
  it("does not inherit touchpad classification for a discrete mouse event", () => {
    const { control } = setup();
    control.mousewheel(wheel({ deltaX: 20, deltaY: 12 }));
    const mousewheelFunction = vi.fn();
    Object.assign(control, { mousewheelFunction });
    control.mousewheel(wheel({ deltaMode: 1, deltaY: 3, timeStamp: 1016 }));
    expect(mousewheelFunction).toHaveBeenCalledOnce();
  });
  it("keeps physical Ctrl + mouse wheel on the configured mouse path", () => {
    const { project, control } = setup();
    project.controller.pressingKeySet.add("control");
    const mousewheelFunction = vi.fn();
    Object.assign(control, { mousewheelFunction });
    control.mousewheel(wheel({ ctrlKey: true, deltaY: 120 }));
    expect(mousewheelFunction).toHaveBeenCalledOnce();
  });
  it("handles large initial pinch deltas directly without a residual zoom target", () => {
    const { camera, control } = setup();
    control.mousewheel(wheel({ ctrlKey: true, deltaY: 90 }));
    expect(camera.currentScale).toBeCloseTo(Math.exp(-0.9));
    expect(camera.targetScale).toBe(camera.currentScale);
  });
  it("classifies a macOS mouse wheel independently of a recent explicit pinch", () => {
    platform.isMac = true;
    try {
      const { camera, control } = setup(800, 600);
      control.mousewheel(wheel({ ctrlKey: true, deltaY: -10, clientX: 400, clientY: 300 }));
      const pinchScale = camera.currentScale;
      const location = camera.location.clone();

      control.mousewheel(wheel({ deltaY: -4.635, clientX: 400, clientY: 300, timeStamp: 1100 }));
      expect(camera.targetScale).toBeCloseTo(pinchScale * Math.exp(4.635 * 0.0014), 12);
      expect(camera.location).toEqual(location);
    } finally {
      platform.isMac = false;
    }
  });
  it("pan cancels an outstanding wheel zoom and uses reduced sensitivity", () => {
    const { camera, control } = setup();
    control.mousewheel(wheel({ deltaX: 20, deltaY: 12 }));
    expect(camera.targetScale).toBe(1);
    expect(camera.location).toEqual(new Vector(5, 3));
  });
  it("corrects a mouse classification when diagonal touchpad movement arrives", () => {
    const { camera, control } = setup();
    Object.assign(control, { wheelGesture: "mouse", lastWheelEventTime: 990 });
    control.mousewheel(wheel({ deltaX: 10, deltaY: 100 }));
    expect(camera.location).toEqual(new Vector(2.5, 25));
    expect(camera.targetScale).toBe(camera.currentScale);
  });
});
