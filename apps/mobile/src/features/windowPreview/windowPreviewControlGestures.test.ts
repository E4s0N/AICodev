import type { WindowPreviewGeometry, WindowPreviewInputEvent } from "@aicodev/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  createWindowPreviewControlGestures,
  NO_WINDOW_PREVIEW_INPUT_MODIFIERS,
  normalizeWindowPreviewTouch,
  withWindowPreviewInputModifiers,
  WINDOW_PREVIEW_DOUBLE_TAP_MS,
  WINDOW_PREVIEW_HOVER_MOVE_INTERVAL_MS,
  WINDOW_PREVIEW_LONG_PRESS_MS,
  WINDOW_PREVIEW_POINTER_DRAG_HOLD_MS,
  type WindowPreviewLayoutSize,
  type WindowPreviewTouchPoint,
} from "./windowPreviewControlGestures";
import {
  WINDOW_PREVIEW_FIT_VIEW,
  windowPreviewTouchPoint,
  type WindowPreviewLocalView,
} from "./windowPreviewLocalView";

const GEOMETRY: WindowPreviewGeometry = { version: 1, widthPx: 1000, heightPx: 500 };
const touch = (x: number, y: number, id = 0): WindowPreviewTouchPoint => ({ x, y, id });

function makeHarness(
  options: {
    readonly layout?: WindowPreviewLayoutSize;
    readonly geometry?: WindowPreviewGeometry;
    readonly dragMode?: boolean;
    readonly virtualMouse?: boolean;
    readonly viewTransform?: WindowPreviewLocalView;
  } = {},
) {
  let layout = options.layout ?? { width: 1000, height: 500 };
  let geometry = options.geometry ?? GEOMETRY;
  let dragMode = options.dragMode ?? false;
  let viewTransform = options.viewTransform ?? WINDOW_PREVIEW_FIT_VIEW;
  const localViewChanges: WindowPreviewLocalView[] = [];
  let now = 0;
  let timer: { readonly callback: () => void; readonly at: number } | null = null;
  let sendResult = true;
  const events: WindowPreviewInputEvent[] = [];
  const gestures = createWindowPreviewControlGestures({
    getLayout: () => layout,
    ...(options.virtualMouse ? { onCursorChange: () => {} } : {}),
    getGeometry: () => geometry,
    isDragMode: () => dragMode,
    getViewTransform: () => viewTransform,
    onLocalViewChange: (next) => {
      viewTransform = next;
      localViewChanges.push(next);
    },
    send: (event) => {
      if (!sendResult) return false;
      events.push(event);
      return true;
    },
    now: () => now,
    setTimeout: (callback, delayMs) => {
      const scheduled = { callback, at: now + delayMs };
      timer = scheduled;
      return scheduled;
    },
    clearTimeout: (handle) => {
      if (timer === handle) timer = null;
    },
  });
  return {
    gestures,
    events,
    setTime(value: number) {
      now = value;
    },
    advance(ms: number) {
      now += ms;
      if (timer !== null && timer.at <= now) {
        const scheduled = timer;
        timer = null;
        scheduled.callback();
      }
    },
    setDragMode(value: boolean) {
      dragMode = value;
    },
    setLayout(value: WindowPreviewLayoutSize) {
      layout = value;
    },
    setGeometry(value: WindowPreviewGeometry) {
      geometry = value;
    },
    setViewTransform(value: WindowPreviewLocalView) {
      viewTransform = value;
    },
    localViewChanges,
    setSendResult(value: boolean) {
      sendResult = value;
    },
    hasPendingLongPress: () => timer !== null,
  };
}

describe("window preview control gestures", () => {
  it("targets the cursor from the letterbox, including the final movement and physical buttons", () => {
    const { gestures, events } = makeHarness({
      virtualMouse: true,
      layout: { width: 500, height: 500 },
    });
    gestures.grant([touch(10, 10)]);
    gestures.move([touch(14, 10)]);
    gestures.release(touch(15, 10), false);
    gestures.click("primary");
    gestures.click("primary");
    gestures.click("secondary");
    gestures.scroll(-2);
    expect(events.slice(-4)).toEqual([
      { kind: "pointer.tap", button: "primary", x: 0.51, y: 0.5 },
      { kind: "pointer.tap", button: "primary", clickCount: 2, x: 0.51, y: 0.5 },
      { kind: "pointer.tap", button: "secondary", x: 0.51, y: 0.5 },
      { kind: "wheel", deltaY: -240, x: 0.51, y: 0.5 },
    ]);
  });
  it("clips a virtual drag to the visible zoomed window and releases on cancellation", () => {
    const { gestures, events } = makeHarness({
      virtualMouse: true,
      dragMode: true,
      viewTransform: { scale: 2, offsetX: 0, offsetY: 0 },
    });
    gestures.grant([touch(900, 300)]);
    gestures.move([touch(0, 0)]);
    gestures.release(null, true);
    gestures.clear();
    expect(events).toEqual([
      { kind: "pointer.down", x: 0.5, y: 0.5 },
      { kind: "pointer.up", x: 0.25, y: 0.25 },
    ]);
  });
  it("rejects a rotated letterbox tap and routes an off-center tap to the desktop", () => {
    const layout = { width: 900, height: 400 };
    const harness = makeHarness({ layout });
    for (const pageY of [20, 250]) {
      const point = { ...windowPreviewTouchPoint({ pageX: 100, pageY }, layout.height), id: 0 };
      harness.gestures.grant([point]);
      harness.gestures.release(point, false);
    }
    expect(harness.events).toEqual([{ kind: "pointer.tap", x: 0.25, y: 0.75, button: "primary" }]);
  });

  it("normalizes taps through the letterboxed content rect and rejects margins", () => {
    const layout = { width: 500, height: 500 };
    expect(normalizeWindowPreviewTouch(250, 250, layout, GEOMETRY)).toEqual({ x: 0.5, y: 0.5 });
    expect(normalizeWindowPreviewTouch(0, 125, layout, GEOMETRY)).toEqual({ x: 0, y: 0 });
    expect(normalizeWindowPreviewTouch(250, 100, layout, GEOMETRY)).toBeNull();
    expect(normalizeWindowPreviewTouch(250, 375, layout, GEOMETRY)).toBeNull();
    expect(normalizeWindowPreviewTouch(500, 250, layout, GEOMETRY)).toBeNull();
    expect(normalizeWindowPreviewTouch(250, 250, { width: 0, height: 500 }, GEOMETRY)).toBeNull();
  });

  it("inverts the local zoom transform before mapping taps to remote coordinates", () => {
    const layout = { width: 500, height: 500 };
    const zoomed: WindowPreviewLocalView = { scale: 2, offsetX: 0, offsetY: 0 };
    expect(normalizeWindowPreviewTouch(0, 100, layout, GEOMETRY, zoomed)).toEqual({
      x: 0.25,
      y: 0.2,
    });
    expect(normalizeWindowPreviewTouch(250, 250, layout, GEOMETRY, zoomed)).toEqual({
      x: 0.5,
      y: 0.5,
    });
    expect(normalizeWindowPreviewTouch(750, 250, layout, GEOMETRY, zoomed)).toBeNull();
    expect(normalizeWindowPreviewTouch(250, 100, layout, GEOMETRY)).toBeNull();

    const harness = makeHarness({ layout, viewTransform: zoomed });
    harness.gestures.grant([touch(0, 100)]);
    harness.gestures.release(touch(0, 100), false);
    expect(harness.events).toEqual([{ kind: "pointer.tap", x: 0.25, y: 0.2, button: "primary" }]);
  });

  it("pinches locally in control mode without emitting wheel steps, then still scrolls", () => {
    const harness = makeHarness({ layout: { width: 500, height: 500 } });
    harness.gestures.grant([touch(150, 250, 0)]);
    harness.gestures.move([touch(150, 250, 0), touch(350, 250, 1)]);
    harness.gestures.move([touch(100, 250, 0), touch(400, 250, 1)]);
    expect(harness.localViewChanges.at(-1)).toEqual({ scale: 1.5, offsetX: 0, offsetY: 0 });
    expect(harness.events).toEqual([]);

    harness.gestures.move([touch(125, 300, 0), touch(425, 300, 1)]);
    expect(harness.localViewChanges.at(-1)).toEqual({ scale: 1.5, offsetX: 25, offsetY: 0 });
    expect(harness.events).toEqual([]);
    harness.gestures.release(touch(425, 300, 1), false);

    harness.gestures.grant([touch(200, 300, 0)]);
    harness.gestures.move([touch(200, 300, 0), touch(300, 300, 1)]);
    harness.gestures.move([touch(200, 278, 0), touch(300, 278, 1)]);
    expect(harness.events).toHaveLength(1);
    expect(harness.events[0]).toMatchObject({ kind: "wheel", deltaY: -120 });
  });

  it("keeps scrolling when two fingers drift apart after clear vertical travel", () => {
    const harness = makeHarness({ layout: { width: 500, height: 500 } });
    harness.gestures.grant([touch(200, 300, 0)]);
    harness.gestures.move([touch(200, 300, 0), touch(300, 300, 1)]);
    harness.gestures.move([touch(150, 280, 0), touch(350, 280, 1)]);
    expect(harness.localViewChanges).toEqual([]);
    expect(harness.events).toEqual([]);

    harness.gestures.move([touch(140, 278, 0), touch(360, 278, 1)]);
    expect(harness.localViewChanges).toEqual([]);
    expect(harness.events).toHaveLength(1);
    expect(harness.events[0]).toMatchObject({ kind: "wheel", deltaY: -120 });
  });

  it("sends one primary tap inside the content rect and drops cancelled or moved taps", () => {
    const harness = makeHarness({ layout: { width: 500, height: 500 } });
    harness.gestures.grant([touch(250, 250)]);
    harness.advance(80);
    harness.gestures.release(touch(250, 250), false);
    expect(harness.events).toEqual([{ kind: "pointer.tap", x: 0.5, y: 0.5, button: "primary" }]);

    harness.events.length = 0;
    harness.gestures.grant([touch(250, 250)]);
    harness.gestures.release(touch(250, 250), true);
    expect(harness.events).toEqual([]);

    harness.gestures.grant([touch(250, 250)]);
    harness.advance(80);
    harness.gestures.release(touch(300, 250), false);
    expect(harness.events).toEqual([]);

    harness.gestures.grant([touch(50, 50)]);
    harness.gestures.release(touch(50, 50), false);
    expect(harness.events).toEqual([]);
  });

  it("upgrades a rapid second primary tap to a double-click tap and resets the pair", () => {
    const harness = makeHarness();
    const point = touch(250, 250);
    harness.gestures.grant([point]);
    harness.advance(60);
    harness.gestures.release(point, false);
    expect(harness.events).toEqual([{ kind: "pointer.tap", x: 0.25, y: 0.5, button: "primary" }]);

    harness.advance(80);
    harness.gestures.grant([point]);
    harness.advance(60);
    harness.gestures.release(point, false);
    expect(harness.events[1]).toEqual({
      kind: "pointer.tap",
      x: 0.25,
      y: 0.5,
      button: "primary",
      clickCount: 2,
    });

    harness.advance(60);
    harness.gestures.grant([point]);
    harness.advance(60);
    harness.gestures.release(point, false);
    expect(harness.events[2]).toEqual({ kind: "pointer.tap", x: 0.25, y: 0.5, button: "primary" });
  });

  it("does not pair a late, distant or cancelled tap with the previous primary tap", () => {
    const harness = makeHarness();
    const point = touch(250, 250);
    harness.gestures.grant([point]);
    harness.advance(60);
    harness.gestures.release(point, false);

    harness.advance(WINDOW_PREVIEW_DOUBLE_TAP_MS + 1);
    harness.gestures.grant([point]);
    harness.advance(60);
    harness.gestures.release(point, false);
    expect(harness.events[1]).toEqual({ kind: "pointer.tap", x: 0.25, y: 0.5, button: "primary" });

    harness.advance(40);
    harness.gestures.grant([touch(300, 250)]);
    harness.advance(60);
    harness.gestures.release(touch(300, 250), false);
    expect(harness.events[2]).toEqual({ kind: "pointer.tap", x: 0.3, y: 0.5, button: "primary" });

    harness.advance(40);
    harness.gestures.grant([point]);
    harness.advance(400);
    harness.advance(1);
    harness.gestures.release(point, true);
    expect(harness.events).toHaveLength(3);
    harness.advance(20);
    harness.gestures.grant([point]);
    harness.advance(60);
    harness.gestures.release(point, false);
    expect(harness.events[3]).toEqual({ kind: "pointer.tap", x: 0.25, y: 0.5, button: "primary" });
  });

  it("turns a stationary long press into a secondary click and cancels it after movement", () => {
    const harness = makeHarness();
    harness.gestures.grant([touch(100, 100)]);
    expect(harness.hasPendingLongPress()).toBe(true);
    harness.advance(WINDOW_PREVIEW_LONG_PRESS_MS - 1);
    expect(harness.events).toEqual([]);
    harness.advance(1);
    expect(harness.events).toEqual([{ kind: "pointer.tap", x: 0.1, y: 0.2, button: "secondary" }]);
    harness.gestures.release(touch(100, 100), false);
    expect(harness.events).toHaveLength(1);

    harness.events.length = 0;
    harness.gestures.grant([touch(100, 100)]);
    harness.advance(100);
    harness.gestures.move([touch(120, 100)]);
    expect(harness.hasPendingLongPress()).toBe(false);
    harness.advance(600);
    harness.gestures.release(touch(120, 100), false);
    expect(harness.events).toEqual([{ kind: "pointer.move", x: 0.12, y: 0.2 }]);
  });

  it("sends throttled buttonless hover moves for a moved single touch outside drag mode", () => {
    const harness = makeHarness();
    harness.gestures.grant([touch(100, 100)]);
    harness.advance(40);
    harness.gestures.move([touch(120, 100)]);
    expect(harness.events).toEqual([{ kind: "pointer.move", x: 0.12, y: 0.2 }]);
    expect(harness.hasPendingLongPress()).toBe(false);

    harness.advance(10);
    harness.gestures.move([touch(500, 250)]);
    expect(harness.events).toHaveLength(1);
    harness.advance(WINDOW_PREVIEW_HOVER_MOVE_INTERVAL_MS - 10);
    harness.gestures.move([touch(500, 250)]);
    harness.gestures.release(touch(500, 250), false);
    expect(harness.events).toEqual([
      { kind: "pointer.move", x: 0.12, y: 0.2 },
      { kind: "pointer.move", x: 0.5, y: 0.5 },
    ]);
  });

  it("holds, throttles, moves and releases a drag in drag mode", () => {
    const harness = makeHarness({ dragMode: true });
    harness.gestures.grant([touch(250, 125)]);
    harness.advance(40);
    harness.gestures.move([touch(500, 250)]);
    harness.advance(10);
    harness.gestures.move([touch(600, 250)]);
    harness.advance(23);
    harness.gestures.move([touch(600, 300)]);
    harness.gestures.release(touch(750, 375), false);
    expect(harness.events).toEqual([
      { kind: "pointer.down", x: 0.25, y: 0.25 },
      { kind: "pointer.move", x: 0.5, y: 0.5 },
      { kind: "pointer.move", x: 0.6, y: 0.6 },
      { kind: "pointer.up", x: 0.75, y: 0.75 },
    ]);
    expect(harness.hasPendingLongPress()).toBe(false);
  });

  it("uses the last normalized drag point when release has no changed touch and releases on clear", () => {
    const harness = makeHarness({ dragMode: true });
    harness.gestures.grant([touch(250, 125)]);
    harness.advance(40);
    harness.gestures.move([touch(500, 250)]);
    harness.gestures.release(null, false);
    expect(harness.events.at(-1)).toEqual({ kind: "pointer.up", x: 0.5, y: 0.5 });

    harness.events.length = 0;
    harness.gestures.grant([touch(100, 100)]);
    harness.gestures.clear();
    expect(harness.events).toEqual([
      { kind: "pointer.down", x: 0.1, y: 0.2 },
      { kind: "pointer.up", x: 0.1, y: 0.2 },
    ]);
  });

  it("does not enter drag state when pointer-down is rejected", () => {
    const harness = makeHarness({ dragMode: true });
    harness.setSendResult(false);
    harness.gestures.grant([touch(250, 125)]);
    harness.setSendResult(true);
    harness.advance(40);
    harness.gestures.move([touch(500, 250)]);
    harness.gestures.release(touch(500, 250), false);
    expect(harness.events).toEqual([]);
  });

  it("presses and drags at the virtual cursor after holding without a separate drag mode", () => {
    const harness = makeHarness({ virtualMouse: true });
    harness.gestures.grant([touch(100, 100)]);
    harness.advance(WINDOW_PREVIEW_POINTER_DRAG_HOLD_MS);
    harness.gestures.move([touch(300, 125)]);
    harness.advance(10);
    harness.gestures.move([touch(350, 150)]);
    harness.advance(23);
    harness.gestures.move([touch(350, 175)]);
    harness.gestures.release(touch(400, 175), false);
    expect(
      harness.events.map((event) => {
        if (!("x" in event)) return event;
        return {
          ...event,
          x: Math.round(event.x * 100) / 100,
          y: Math.round(event.y * 100) / 100,
        };
      }),
    ).toEqual([
      { kind: "pointer.down", x: 0.5, y: 0.5 },
      { kind: "pointer.move", x: 0.7, y: 0.55 },
      { kind: "pointer.move", x: 0.75, y: 0.65 },
      { kind: "pointer.up", x: 0.8, y: 0.65 },
    ]);
    expect(harness.hasPendingLongPress()).toBe(false);
  });

  it("keeps an immediate virtual-mouse slide as hover and a stationary hold as a tap", () => {
    const harness = makeHarness({ virtualMouse: true });
    harness.gestures.grant([touch(100, 100)]);
    harness.advance(40);
    harness.gestures.move([touch(300, 125)]);
    harness.gestures.release(touch(300, 125), false);
    expect(harness.events).toEqual([
      { kind: "pointer.move", x: 0.7, y: 0.55 },
      { kind: "pointer.move", x: 0.7, y: 0.55 },
    ]);

    harness.events.length = 0;
    harness.gestures.grant([touch(100, 100)]);
    harness.advance(WINDOW_PREVIEW_POINTER_DRAG_HOLD_MS + 30);
    harness.gestures.release(touch(100, 100), false);
    expect(harness.events).toEqual([{ kind: "pointer.tap", x: 0.7, y: 0.55, button: "primary" }]);
  });

  it("keeps right-click on a still long press instead of arming a pointer drag", () => {
    const harness = makeHarness({ virtualMouse: true });
    harness.gestures.grant([touch(100, 100)]);
    harness.advance(WINDOW_PREVIEW_LONG_PRESS_MS);
    expect(harness.events).toEqual([{ kind: "pointer.tap", x: 0.5, y: 0.5, button: "secondary" }]);
    harness.gestures.move([touch(300, 125)]);
    harness.gestures.release(touch(300, 125), false);
    expect(harness.events).toEqual([{ kind: "pointer.tap", x: 0.5, y: 0.5, button: "secondary" }]);
  });

  it("releases a held virtual-mouse drag before switching to two-finger scrolling", () => {
    const harness = makeHarness({ virtualMouse: true });
    harness.gestures.grant([touch(300, 300, 0)]);
    harness.advance(WINDOW_PREVIEW_POINTER_DRAG_HOLD_MS);
    harness.gestures.move([touch(300, 280, 0)]);
    harness.gestures.move([touch(300, 280, 0), touch(500, 280, 1)]);
    expect(harness.events).toEqual([
      { kind: "pointer.down", x: 0.5, y: 0.5 },
      { kind: "pointer.move", x: 0.5, y: 0.46 },
      { kind: "pointer.up", x: 0.5, y: 0.46 },
    ]);
    harness.gestures.release(touch(500, 280, 1), false);
  });

  it("converts a two-finger vertical swipe into stepped wheel input without a tap", () => {
    const harness = makeHarness();
    harness.gestures.grant([touch(300, 300, 0)]);
    harness.gestures.move([touch(300, 300, 0), touch(500, 300, 1)]);
    expect(harness.events).toEqual([]);
    harness.gestures.move([touch(300, 278, 0), touch(500, 278, 1)]);
    harness.gestures.move([touch(300, 256, 0), touch(500, 256, 1)]);
    harness.gestures.move([touch(300, 234, 0), touch(500, 234, 1)]);
    expect(harness.events).toEqual([
      { kind: "wheel", x: 0.4, y: 278 / 500, deltaY: -120 },
      { kind: "wheel", x: 0.4, y: 256 / 500, deltaY: -120 },
      { kind: "wheel", x: 0.4, y: 234 / 500, deltaY: -120 },
    ]);
    harness.gestures.move([touch(300, 234, 0), touch(500, 234, 1)]);
    harness.gestures.move([touch(300, 344, 0), touch(500, 344, 1)]);
    expect(harness.events.at(-1)).toMatchObject({ kind: "wheel", deltaY: 600 });
  });

  it("caps wheel steps, ignores long-press after the second finger, and releases drag before scrolling", () => {
    const harness = makeHarness({
      dragMode: true,
      layout: { width: 1000, height: 4000 },
      geometry: { version: 1, widthPx: 1000, heightPx: 4000 },
    });
    harness.gestures.grant([touch(300, 3000, 0)]);
    harness.gestures.move([touch(300, 3000, 0), touch(500, 3000, 1)]);
    harness.gestures.move([touch(300, 1200, 0), touch(500, 1200, 1)]);
    harness.gestures.move([touch(300, 3000, 0), touch(500, 3000, 1)]);
    harness.gestures.move([touch(300, 3000, 0), touch(500, 3000, 1)]);
    expect(harness.events).toEqual([
      { kind: "pointer.down", x: 0.3, y: 0.75 },
      { kind: "pointer.up", x: 0.3, y: 0.75 },
      { kind: "wheel", x: 0.4, y: 0.3, deltaY: -1200 },
      { kind: "wheel", x: 0.4, y: 0.75, deltaY: 1200 },
    ]);
    const wheelEvents = harness.events.filter((event) => event.kind === "wheel");
    expect(wheelEvents.every((event) => Math.abs(event.deltaY) <= 1200)).toBe(true);
    harness.gestures.release(touch(500, 3000), false);
    expect(harness.events.filter((event) => event.kind === "pointer.tap")).toEqual([]);

    const longPressHarness = makeHarness();
    longPressHarness.gestures.grant([touch(300, 300, 0)]);
    longPressHarness.advance(400);
    longPressHarness.gestures.move([touch(300, 300, 0), touch(500, 300, 1)]);
    longPressHarness.advance(500);
    longPressHarness.gestures.release(null, false);
    expect(longPressHarness.hasPendingLongPress()).toBe(false);
    expect(longPressHarness.events).toEqual([]);
  });

  it("adds Shift/Ctrl flags to pointer and wheel events but leaves text and key events untouched", () => {
    const tap: WindowPreviewInputEvent = {
      kind: "pointer.tap",
      x: 0.5,
      y: 0.5,
      button: "primary",
      clickCount: 2,
    };
    const move: WindowPreviewInputEvent = { kind: "pointer.move", x: 0.25, y: 0.75 };
    const wheel: WindowPreviewInputEvent = { kind: "wheel", x: 0.5, y: 0.5, deltaY: 120 };
    const text: WindowPreviewInputEvent = { kind: "text", text: "hi" };
    const key: WindowPreviewInputEvent = { kind: "key", key: "enter" };
    const both = { shiftKey: true, ctrlKey: true };

    expect(withWindowPreviewInputModifiers(tap, NO_WINDOW_PREVIEW_INPUT_MODIFIERS)).toBe(tap);
    expect(withWindowPreviewInputModifiers(tap, both)).toEqual({ ...tap, ...both });
    expect(withWindowPreviewInputModifiers(move, both)).toEqual({ ...move, ...both });
    expect(withWindowPreviewInputModifiers(wheel, { shiftKey: false, ctrlKey: true })).toEqual({
      ...wheel,
      ctrlKey: true,
    });
    expect(withWindowPreviewInputModifiers(text, both)).toBe(text);
    expect(withWindowPreviewInputModifiers(key, both)).toBe(key);
  });
});
