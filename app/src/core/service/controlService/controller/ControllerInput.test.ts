import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Vector } from "@graphif/data-structures";
import { ControllerInput, type ControllerInputHandlers } from "./ControllerInput";

beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal(
    "PointerEvent",
    class extends Event {
      constructor(type: string, init: object = {}) {
        super(type, { cancelable: true });
        Object.assign(
          this,
          {
            pointerType: "mouse",
            pointerId: 1,
            button: 0,
            buttons: type === "pointerup" ? 0 : 1,
            clientX: 20,
            clientY: 40,
          },
          init,
        );
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const target = new EventTarget();
  const captures = new Set<number>();
  const element = Object.assign(target, {
    setPointerCapture: (id: number) => captures.add(id),
    hasPointerCapture: (id: number) => captures.has(id),
    releasePointerCapture: (id: number) => {
      captures.delete(id);
      target.dispatchEvent(new PointerEvent("lostpointercapture", { pointerId: id }));
    },
  }) as unknown as HTMLCanvasElement;
  const handlers = {
    down: vi.fn(),
    move: vi.fn(),
    up: vi.fn(),
    getClickAction: vi.fn<ControllerInputHandlers["getClickAction"]>(),
    middleClick: vi.fn(() => true),
    doubleClick: vi.fn(),
    wheel: vi.fn(),
    keydown: vi.fn(),
    keyup: vi.fn(),
    touchstart: vi.fn(),
    touchmove: vi.fn(),
    touchend: vi.fn(),
    cancel: vi.fn(),
  };
  const input = new ControllerInput(element, (x, y) => new Vector((x - 10) / 2, (y - 20) / 2), handlers);
  const pointer = (type: string, init: PointerEventInit = {}) => element.dispatchEvent(new PointerEvent(type, init));
  const touch = (type: string, points: number[][], changed = points) =>
    element.dispatchEvent(
      Object.assign(new Event(type, { cancelable: true }), {
        touches: points.map(([clientX, clientY], identifier) => ({ clientX, clientY, identifier })),
        changedTouches: changed.map(([clientX, clientY], identifier) => ({ clientX, clientY, identifier })),
      }),
    );
  return { input, handlers, element, pointer, touch, captures };
}

describe("unified canvas input", () => {
  it.each([
    [0, 1, 2, 2],
    [2, 2, 0, 1],
  ])("keeps the original button %i gesture when another button is pressed", (first, firstMask, second, secondMask) => {
    const { input, pointer, handlers, captures, element } = setup();
    const click = vi.fn();
    handlers.getClickAction.mockReturnValueOnce(click);
    pointer("pointerdown", { button: first, buttons: firstMask });
    pointer("pointermove", { button: second, buttons: 3, clientX: 60 });
    expect(handlers.down).toHaveBeenCalledOnce();
    expect(handlers.move).toHaveBeenCalledOnce();
    expect(handlers.cancel).not.toHaveBeenCalled();
    expect(captures.has(1)).toBe(true);

    pointer("pointermove", { button: first, buttons: secondMask, clientX: 60 });
    expect(handlers.up).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ button: first }));
    pointer("pointerup", { button: second, buttons: 0 });
    expect(handlers.up).toHaveBeenCalledOnce();
    expect(click).not.toHaveBeenCalled();
    expect(handlers.doubleClick).not.toHaveBeenCalled();
    expect(captures.size).toBe(0);

    const menu = new Event("contextmenu", { cancelable: true });
    element.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(false);
    pointer("pointerdown", { button: second, buttons: secondMask });
    pointer("pointerup", { button: second, buttons: 0 });
    expect(handlers.up).toHaveBeenCalledTimes(2);
    input.dispose();
  });

  it("recovers from blur while multiple mouse buttons are held", () => {
    const { input, pointer, handlers, captures } = setup();
    pointer("pointerdown", { button: 0, buttons: 3 });
    expect(handlers.down).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event("blur"));
    expect(captures.size).toBe(0);
    pointer("pointerup", { buttons: 0 });
    pointer("pointerdown", { buttons: 1 });
    pointer("pointerup", { buttons: 0 });
    expect(handlers.up).toHaveBeenCalledOnce();
    input.dispose();
  });

  it("scales pixel pan deltas with the canvas but preserves pinch scale units", () => {
    const { input, element, handlers } = setup();
    const wheel = (ctrlKey: boolean) =>
      Object.assign(new Event("wheel", { cancelable: true }), {
        deltaMode: 0,
        deltaX: 20,
        deltaY: 40,
        clientX: 20,
        clientY: 40,
        ctrlKey,
      });
    const pan = wheel(false);
    element.dispatchEvent(pan);
    expect(pan.defaultPrevented).toBe(true);
    expect(handlers.wheel).toHaveBeenLastCalledWith(expect.objectContaining({ deltaX: 10, deltaY: 20 }));
    element.dispatchEvent(wheel(true));
    expect(handlers.wheel).toHaveBeenLastCalledWith(expect.objectContaining({ deltaX: 20, deltaY: 40 }));
    input.dispose();
  });
  it("ignores a release after cancellation and recovers when the button state is lost", () => {
    const { input, pointer, handlers } = setup();
    pointer("pointerdown");
    pointer("pointermove", { buttons: 0 });
    pointer("pointerup");
    expect(handlers.cancel).toHaveBeenCalledOnce();
    expect(handlers.up).not.toHaveBeenCalled();
    input.dispose();
  });
  it("normalizes mouse coordinates once and retains capture until release", () => {
    const { input, handlers, pointer, captures } = setup();
    pointer("pointerdown");
    expect(captures.has(1)).toBe(true);
    expect(handlers.down).toHaveBeenCalledWith(expect.objectContaining({ clientX: 5, clientY: 10 }));
    pointer("pointermove", { clientX: 1000 });
    pointer("pointerup", { clientX: 1000, buttons: 0 });
    expect(handlers.up).toHaveBeenCalledOnce();
    expect(captures.size).toBe(0);
    expect(handlers.cancel).not.toHaveBeenCalled();
    input.dispose();
  });

  it("prevents native middle-button scrolling and keeps scroll events available after release", () => {
    const { input, element, pointer, handlers, captures } = setup();
    pointer("pointerdown", { button: 1, buttons: 4 });
    const middle = Object.assign(new Event("mousedown", { cancelable: true }), { button: 1 });
    element.dispatchEvent(middle);
    expect(middle.defaultPrevented).toBe(true);
    expect(captures.size).toBe(1);
    pointer("pointerup", { button: 1, buttons: 0 });
    expect(captures.size).toBe(0);
    const wheel = Object.assign(new Event("wheel", { cancelable: true }), { clientX: 20, clientY: 40 });
    element.dispatchEvent(wheel);
    expect(handlers.wheel).toHaveBeenCalledOnce();
    input.dispose();
  });

  it("reports each middle click after release and keeps middle-button drags separate", () => {
    const { input, pointer, handlers } = setup();
    for (let click = 0; click < 2; click++) {
      pointer("pointerdown", { button: 1, buttons: 4 });
      expect(handlers.middleClick).toHaveBeenCalledTimes(click);
      pointer("pointerup", { button: 1, buttons: 0 });
      expect(handlers.middleClick).toHaveBeenCalledTimes(click + 1);
    }
    expect(handlers.middleClick).toHaveBeenCalledAfter(handlers.up);
    expect(handlers.doubleClick).not.toHaveBeenCalled();

    pointer("pointerdown", { button: 1, buttons: 4 });
    pointer("pointermove", { button: -1, buttons: 4, clientX: 80 });
    pointer("pointerup", { button: 1, buttons: 0 });
    expect(handlers.middleClick).toHaveBeenCalledTimes(2);
    input.dispose();
  });

  it.each([
    [0, 1],
    [2, 2],
  ])("runs a click action for button %i only after release and preserves consecutive drags", (button, buttons) => {
    const { input, pointer, handlers } = setup();
    const click = vi.fn();
    handlers.getClickAction.mockReturnValue(click);

    for (let i = 0; i < 2; i++) {
      pointer("pointerdown", { button, buttons });
      expect(handlers.down).toHaveBeenCalledTimes(i);
      pointer("pointermove", { button: -1, buttons, clientX: 60 });
      expect(handlers.down).toHaveBeenLastCalledWith(expect.objectContaining({ button, clientX: 5 }));
      expect(handlers.move).toHaveBeenLastCalledWith(expect.objectContaining({ clientX: 25 }));
      pointer("pointerup", { button, clientX: 20 });
      expect(click).not.toHaveBeenCalled();
      expect(handlers.up).toHaveBeenCalledTimes(i + 1);
    }

    const clickX = button === 2 ? 24 : 28;
    pointer("pointerdown", { button, buttons });
    pointer("pointermove", { button: -1, buttons, clientX: clickX });
    expect(click).not.toHaveBeenCalled();
    expect(handlers.move).toHaveBeenCalledTimes(2);
    pointer("pointerup", { button, clientX: clickX });
    expect(click).toHaveBeenCalledOnce();
    expect(handlers.down).toHaveBeenCalledTimes(2);
    expect(handlers.up).toHaveBeenCalledTimes(2);
    expect(handlers.doubleClick).not.toHaveBeenCalled();
    input.dispose();
  });

  it("uses the same five screen pixels for a right click even when canvas coordinates are scaled", () => {
    const { input, pointer, handlers } = setup();
    const openContextMenu = vi.fn();
    handlers.getClickAction.mockReturnValue(openContextMenu);

    pointer("pointerdown", { button: 2, buttons: 2 });
    pointer("pointermove", { button: -1, buttons: 2, clientX: 25 });
    expect(handlers.down).not.toHaveBeenCalled();
    expect(handlers.move).not.toHaveBeenCalled();
    pointer("pointerup", { button: 2, clientX: 25 });
    expect(openContextMenu).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ clientX: 7.5 }));
    expect(handlers.up).not.toHaveBeenCalled();

    pointer("pointerdown", { button: 2, buttons: 2 });
    pointer("pointermove", { button: -1, buttons: 2, clientX: 26 });
    expect(handlers.down).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ clientX: 5 }));
    expect(handlers.move).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ clientX: 8 }));
    pointer("pointerup", { button: 2, clientX: 20 });
    expect(handlers.up).toHaveBeenCalledOnce();
    expect(openContextMenu).toHaveBeenCalledOnce();
    input.dispose();
  });

  it("does not start a right drag or open a menu on a stationary multi-button press", () => {
    const { input, pointer, handlers } = setup();
    const openContextMenu = vi.fn();
    handlers.getClickAction.mockReturnValue(openContextMenu);
    pointer("pointerdown", { button: 2, buttons: 2 });
    pointer("pointermove", { button: 0, buttons: 3 });
    pointer("pointerup", { button: 2, buttons: 1 });
    expect(handlers.down).not.toHaveBeenCalled();
    expect(handlers.up).not.toHaveBeenCalled();
    expect(openContextMenu).not.toHaveBeenCalled();
    input.dispose();
  });

  it("reports a press immediately and excludes a consumed release from double clicks", () => {
    const { input, pointer, handlers } = setup();
    handlers.up.mockReturnValueOnce(true);
    pointer("pointerdown");
    expect(handlers.down).toHaveBeenCalledOnce();
    pointer("pointermove", { clientX: 22 });
    expect(handlers.move).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ clientX: 6, clientY: 10 }));
    pointer("pointerup", { clientX: 22 });
    expect(handlers.up).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ clientX: 6, clientY: 10 }));

    pointer("pointerdown");
    pointer("pointerup");
    expect(handlers.doubleClick).not.toHaveBeenCalled();
    input.dispose();
  });

  it("keeps a deferred press separate from clicks when release is far away or the press is cancelled", () => {
    const { input, pointer, handlers } = setup();
    const click = vi.fn();
    handlers.getClickAction.mockReturnValue(click);
    pointer("pointerdown");
    pointer("pointerup", { clientX: 60 });
    expect(handlers.down).toHaveBeenCalledOnce();
    expect(handlers.move).toHaveBeenCalledOnce();
    expect(handlers.up).toHaveBeenCalledOnce();
    expect(handlers.move).toHaveBeenCalledAfter(handlers.down);
    expect(handlers.up).toHaveBeenCalledAfter(handlers.move);

    pointer("pointerdown");
    pointer("pointercancel");
    pointer("pointerup");
    expect(click).not.toHaveBeenCalled();
    expect(handlers.up).toHaveBeenCalledOnce();
    input.dispose();
  });

  it("uses only touch events for touch pointers and the actual release location", () => {
    const { input, handlers, pointer, touch } = setup();
    pointer("pointerdown", { pointerType: "touch" });
    touch("touchstart", [[40, 50]]);
    pointer("pointerup", { pointerType: "touch" });
    touch("touchend", [], [[45, 55]]);
    expect(handlers.down).toHaveBeenCalledOnce();
    expect(handlers.up).toHaveBeenCalledOnce();
    expect(handlers.up).toHaveBeenCalledWith(expect.objectContaining({ clientX: 17.5, clientY: 17.5 }));
    input.dispose();
  });

  it("cancels single-finger dragging for pinch and does not resume it with the remaining finger", () => {
    const { input, handlers, touch } = setup();
    touch("touchstart", [[20, 40]]);
    touch("touchstart", [
      [20, 40],
      [60, 40],
    ]);
    touch("touchmove", [
      [30, 40],
      [80, 40],
    ]);
    touch("touchend", [[30, 40]], [[80, 40]]);
    touch("touchmove", [[40, 40]]);
    touch("touchend", [], [[40, 40]]);
    expect(handlers.cancel).toHaveBeenCalledOnce();
    expect(handlers.move).not.toHaveBeenCalled();
    expect(handlers.up).not.toHaveBeenCalled();
    expect(handlers.touchmove).toHaveBeenCalledTimes(2);
    expect(handlers.doubleClick).not.toHaveBeenCalled();
    input.dispose();
  });

  it("recognizes same-button double clicks but not mixed buttons or drags", () => {
    const { input, handlers, pointer } = setup();
    pointer("pointerdown");
    pointer("pointerup");
    pointer("pointerdown", { button: 2 });
    pointer("pointerup", { button: 2 });
    expect(handlers.doubleClick).not.toHaveBeenCalled();
    pointer("pointerdown", { button: 2 });
    pointer("pointerup", { button: 2 });
    expect(handlers.doubleClick).toHaveBeenCalledOnce();
    pointer("pointerdown");
    pointer("pointermove", { clientX: 100 });
    pointer("pointerup");
    pointer("pointerdown");
    pointer("pointerup");
    expect(handlers.doubleClick).toHaveBeenCalledOnce();
    input.dispose();
  });

  it.each(["pointercancel", "lostpointercapture"])("cleans up %s without a click", (type) => {
    const { input, handlers, pointer, captures } = setup();
    pointer("pointerdown");
    pointer(type);
    expect(handlers.cancel).toHaveBeenCalledOnce();
    expect(handlers.doubleClick).not.toHaveBeenCalled();
    expect(captures.size).toBe(0);
    input.dispose();
  });

  it("cancels on focus loss and unbinds all listeners on disposal", () => {
    const { input, handlers, pointer, touch } = setup();
    pointer("pointerdown");
    window.dispatchEvent(new Event("blur"));
    expect(handlers.cancel).toHaveBeenCalledOnce();
    input.dispose();
    const count = handlers.cancel.mock.calls.length;
    pointer("pointerdown");
    touch("touchstart", [[20, 40]]);
    window.dispatchEvent(new Event("blur"));
    expect(handlers.down).toHaveBeenCalledOnce();
    expect(handlers.cancel).toHaveBeenCalledTimes(count);
  });
});
