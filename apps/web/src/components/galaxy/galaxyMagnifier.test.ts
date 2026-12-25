import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  applyDampenedPointerDelta,
  buildWarpMapDataUri,
  clampMagnifierMaxWidth,
  clampMagnifierZoom,
  classifyMagnifierKeyDown,
  classifyMagnifierKeyUp,
  computeLensState,
  computeReleaseState,
  GE_MAGNIFIER_MAX_WIDTH_STORAGE_KEY,
  GE_MAGNIFIER_ZOOM_STORAGE_KEY,
  getCursorSpeedMultiplier,
  getMagnifierMaxWidth,
  getMagnifierPrefs,
  getMagnifierZoom,
  hasConnectedGamepad,
  isGamepadL3Pressed,
  isTrustedMagnifierOrigin,
  isTypingElement,
  MAGNIFIER_DEFAULT_MAX_WIDTH,
  MAGNIFIER_DEFAULT_ZOOM,
  MAGNIFIER_DISENGAGED_SPEED_MULT,
  MAGNIFIER_ENGAGE_MS,
  MAGNIFIER_ENGAGED_SPEED_MULT,
  MAGNIFIER_L3_BUTTON_INDEX,
  MAGNIFIER_MAX_MAX_WIDTH,
  MAGNIFIER_MAX_ZOOM,
  MAGNIFIER_MID_R,
  MAGNIFIER_MIN_MAX_WIDTH,
  MAGNIFIER_MIN_ZOOM,
  MAGNIFIER_MORPH_END_MS,
  MAGNIFIER_RELEASE_MS,
  MAGNIFIER_START_R,
  parseMagnifierToggleMessage,
  resetMagnifierPrefs,
  rewriteMirrorCss,
  setMagnifierMaxWidth,
  setMagnifierPrefs,
  setMagnifierZoom,
  stepMagnifierMaxWidth,
  stepMagnifierZoom,
} from "./galaxyMagnifier";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function installMockWindow(options?: {
  readonly innerWidth?: number;
  readonly innerHeight?: number;
  readonly href?: string;
}) {
  const storage = createMemoryStorage();
  vi.stubGlobal("window", {
    localStorage: storage,
    innerWidth: options?.innerWidth ?? 1280,
    innerHeight: options?.innerHeight ?? 800,
    location: {
      href: options?.href ?? "http://127.0.0.1:5173/galaxy",
    },
  });
  return { storage };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("computeLensState morph geometry (t = 0..1.2s)", () => {
  it("expands rapidly as a circular loupe from 0ms to 250ms with quartic ease-out", () => {
    const opts = { zoom: 2.0, maxWidth: 500, viewportWidth: 1280, viewportHeight: 800 };

    const t0 = computeLensState(0, opts);
    expect(t0.phase).toBe("engage");
    expect(t0.rx).toBe(MAGNIFIER_START_R);
    expect(t0.ry).toBe(MAGNIFIER_START_R);
    expect(t0.aspect).toBe(1);
    expect(t0.engageProgress).toBe(0);
    expect(t0.morphProgress).toBe(0);
    expect(t0.zoom).toBeCloseTo(1.35, 5);
    expect(t0.opacity).toBeCloseTo(0.25, 5);

    const t125 = computeLensState(125, opts);
    expect(t125.phase).toBe("engage");
    // Quartic ease-out at u = 0.5 -> 1 - 0.5^4 = 0.9375 (already > 93% of engage radius)
    expect(t125.engageProgress).toBeCloseTo(0.9375, 5);
    expect(t125.rx).toBeCloseTo(
      MAGNIFIER_START_R + (MAGNIFIER_MID_R - MAGNIFIER_START_R) * 0.9375,
      4,
    );
    expect(t125.rx).toBe(t125.ry);
    expect(t125.aspect).toBe(1);

    const t250 = computeLensState(MAGNIFIER_ENGAGE_MS, opts);
    expect(t250.phase).toBe("engage");
    expect(t250.rx).toBe(MAGNIFIER_MID_R);
    expect(t250.ry).toBe(MAGNIFIER_MID_R);
    expect(t250.width).toBe(MAGNIFIER_MID_R * 2);
    expect(t250.height).toBe(MAGNIFIER_MID_R * 2);
    expect(t250.aspect).toBe(1);
    expect(t250.zoom).toBe(2.0);
    expect(t250.opacity).toBe(1);
  });

  it("morphs smoothly from circular loupe into wide reading oval over 250ms..1200ms", () => {
    const opts = { zoom: 2.0, maxWidth: 500, viewportWidth: 1280, viewportHeight: 800 };

    const tMid = computeLensState(725, opts);
    expect(tMid.phase).toBe("reading");
    expect(tMid.morphProgress).toBeCloseTo(0.5, 5);
    expect(tMid.rx).toBeGreaterThan(MAGNIFIER_MID_R);
    expect(tMid.ry).toBeGreaterThanOrEqual(MAGNIFIER_MID_R);
    expect(tMid.aspect).toBeGreaterThan(1.3);
    expect(tMid.aspect).toBeLessThan(1.8);
    expect(tMid.zoom).toBe(2.0);

    const tEnd = computeLensState(MAGNIFIER_MORPH_END_MS, opts);
    expect(tEnd.phase).toBe("reading");
    expect(tEnd.morphProgress).toBe(1);
    expect(tEnd.rx).toBe(250);
    expect(tEnd.ry).toBe(124);
    expect(tEnd.width).toBe(500);
    expect(tEnd.height).toBe(248);
    expect(tEnd.aspect).toBeCloseTo(250 / 124, 4);
    expect(tEnd.aspect).toBeGreaterThanOrEqual(1.9);
    expect(tEnd.aspect).toBeLessThanOrEqual(2.2);
    expect(tEnd.warpScale).toBe(44);

    // Beyond 1.2s stays clamped at full reading oval dimensions.
    const tLate = computeLensState(5000, opts);
    expect(tLate.rx).toBe(tEnd.rx);
    expect(tLate.ry).toBe(tEnd.ry);
    expect(tLate.morphProgress).toBe(1);
  });

  it("handles negative or non-finite elapsed time and narrow viewports safely", () => {
    const neg = computeLensState(-50, {
      zoom: 2.0,
      maxWidth: 500,
      viewportWidth: 1280,
      viewportHeight: 800,
    });
    expect(neg.elapsedMs).toBe(0);
    expect(neg.rx).toBe(MAGNIFIER_START_R);

    const nan = computeLensState(Number.NaN, {
      zoom: 2.0,
      maxWidth: 500,
      viewportWidth: 1280,
      viewportHeight: 800,
    });
    expect(nan.elapsedMs).toBe(0);

    // Narrow viewport caps rx safely without producing inverted bounds or NaN.
    const narrow = computeLensState(1200, {
      zoom: 2.5,
      maxWidth: 600,
      viewportWidth: 320,
      viewportHeight: 300,
    });
    expect(Number.isFinite(narrow.rx)).toBe(true);
    expect(Number.isFinite(narrow.ry)).toBe(true);
    expect(narrow.rx).toBeLessThanOrEqual(320 * 0.45);
    expect(narrow.ry).toBeLessThanOrEqual(300 * 0.34);
  });

  it("collapses crisply back to 0 over 135ms in computeReleaseState", () => {
    const base = computeLensState(1200, {
      zoom: 2.5,
      maxWidth: 500,
      viewportWidth: 1280,
      viewportHeight: 800,
    });

    const r0 = computeReleaseState(0, base);
    expect(r0.phase).toBe("release");
    expect(r0.done).toBe(false);
    expect(r0.rx).toBeCloseTo(base.rx, 4);
    expect(r0.zoom).toBeCloseTo(base.zoom, 4);

    const rHalf = computeReleaseState(MAGNIFIER_RELEASE_MS / 2, base);
    expect(rHalf.done).toBe(false);
    // Quadratic collapse: (1 - 0.5)^2 = 0.25
    expect(rHalf.rx).toBeCloseTo(base.rx * 0.25, 4);
    expect(rHalf.ry).toBeCloseTo(base.ry * 0.25, 4);

    const rDone = computeReleaseState(MAGNIFIER_RELEASE_MS, base);
    expect(rDone.done).toBe(true);
    expect(rDone.rx).toBe(0);
    expect(rDone.ry).toBe(0);
    expect(rDone.zoom).toBe(1);
    expect(rDone.opacity).toBe(0);
  });
});

describe("clamping, cursor dampening, and localStorage persistence", () => {
  it("clamps zoom and maxWidth values and falls back on non-finite inputs", () => {
    expect(clampMagnifierZoom(0.5)).toBe(MAGNIFIER_MIN_ZOOM);
    expect(clampMagnifierZoom(10)).toBe(MAGNIFIER_MAX_ZOOM);
    expect(clampMagnifierZoom(Number.NaN)).toBe(MAGNIFIER_DEFAULT_ZOOM);
    expect(clampMagnifierZoom(Number.POSITIVE_INFINITY)).toBe(MAGNIFIER_DEFAULT_ZOOM);
    expect(clampMagnifierZoom(2.5)).toBe(2.5);

    expect(clampMagnifierMaxWidth(100)).toBe(MAGNIFIER_MIN_MAX_WIDTH);
    expect(clampMagnifierMaxWidth(1200)).toBe(MAGNIFIER_MAX_MAX_WIDTH);
    expect(clampMagnifierMaxWidth(Number.NaN)).toBe(MAGNIFIER_DEFAULT_MAX_WIDTH);
    expect(clampMagnifierMaxWidth(500.4)).toBe(500);
  });

  it("persists ge.magnifier.zoom and ge.magnifier.maxWidth in localStorage", () => {
    const { storage } = installMockWindow();

    expect(getMagnifierZoom()).toBe(MAGNIFIER_DEFAULT_ZOOM);
    expect(getMagnifierMaxWidth()).toBe(MAGNIFIER_DEFAULT_MAX_WIDTH);

    expect(setMagnifierZoom(2.5)).toBe(2.5);
    expect(storage.getItem(GE_MAGNIFIER_ZOOM_STORAGE_KEY)).toBe("2.5");
    expect(getMagnifierZoom()).toBe(2.5);

    expect(setMagnifierMaxWidth(600)).toBe(600);
    expect(storage.getItem(GE_MAGNIFIER_MAX_WIDTH_STORAGE_KEY)).toBe("600");
    expect(getMagnifierMaxWidth()).toBe(600);

    // Out-of-range values clamp on both write and read.
    expect(setMagnifierZoom(99)).toBe(MAGNIFIER_MAX_ZOOM);
    expect(storage.getItem(GE_MAGNIFIER_ZOOM_STORAGE_KEY)).toBe(String(MAGNIFIER_MAX_ZOOM));

    storage.setItem(GE_MAGNIFIER_ZOOM_STORAGE_KEY, "garbage");
    expect(getMagnifierZoom()).toBe(MAGNIFIER_DEFAULT_ZOOM);

    storage.setItem(GE_MAGNIFIER_MAX_WIDTH_STORAGE_KEY, "150");
    expect(getMagnifierMaxWidth()).toBe(MAGNIFIER_MIN_MAX_WIDTH);

    expect(setMagnifierPrefs({ zoom: 1.5, maxWidth: 420 })).toEqual({ zoom: 1.5, maxWidth: 420 });
    expect(getMagnifierPrefs()).toEqual({ zoom: 1.5, maxWidth: 420 });

    expect(stepMagnifierZoom(1)).toBe(2.0);
    expect(stepMagnifierZoom(-1)).toBe(1.5);
    expect(stepMagnifierZoom(-1)).toBe(1.5);

    expect(stepMagnifierMaxWidth(1)).toBe(500);
    expect(stepMagnifierMaxWidth(1)).toBe(600);
    expect(stepMagnifierMaxWidth(1)).toBe(600);

    expect(resetMagnifierPrefs()).toEqual({
      zoom: MAGNIFIER_DEFAULT_ZOOM,
      maxWidth: MAGNIFIER_DEFAULT_MAX_WIDTH,
    });
  });

  it("applies 0.30x fine cursor dampening while active and 1.0x when disengaged", () => {
    expect(getCursorSpeedMultiplier(true)).toBe(MAGNIFIER_ENGAGED_SPEED_MULT);
    expect(getCursorSpeedMultiplier(false)).toBe(MAGNIFIER_DISENGAGED_SPEED_MULT);

    const dampened = applyDampenedPointerDelta({ x: 100, y: 100 }, 100, -50, true, {
      width: 1280,
      height: 800,
    });
    expect(dampened.x).toBeCloseTo(130, 5);
    expect(dampened.y).toBeCloseTo(85, 5);

    const normal = applyDampenedPointerDelta({ x: 100, y: 100 }, 100, -50, false, {
      width: 1280,
      height: 800,
    });
    expect(normal).toEqual({ x: 200, y: 50 });

    // Clamps to viewport bounds.
    const clamped = applyDampenedPointerDelta({ x: 10, y: 790 }, -200, 200, false, {
      width: 1280,
      height: 800,
    });
    expect(clamped).toEqual({ x: 0, y: 800 });
  });
});

describe("SSR safety", () => {
  it("works cleanly when window and document are undefined", () => {
    vi.stubGlobal("window", undefined);
    vi.stubGlobal("document", undefined);

    expect(getMagnifierZoom()).toBe(MAGNIFIER_DEFAULT_ZOOM);
    expect(setMagnifierZoom(3.0)).toBe(3.0);
    expect(getMagnifierMaxWidth()).toBe(MAGNIFIER_DEFAULT_MAX_WIDTH);
    expect(setMagnifierMaxWidth(600)).toBe(600);
    expect(getMagnifierPrefs()).toEqual({
      zoom: MAGNIFIER_DEFAULT_ZOOM,
      maxWidth: MAGNIFIER_DEFAULT_MAX_WIDTH,
    });

    const st = computeLensState(1200);
    expect(st.rx).toBe(250);
    expect(st.ry).toBe(124);

    const rst = computeReleaseState(67.5, st);
    expect(rst.done).toBe(false);

    const mapUri = buildWarpMapDataUri();
    expect(mapUri.startsWith("data:image/svg+xml")).toBe(true);

    expect(isTrustedMagnifierOrigin("http://127.0.0.1:8787")).toBe(true);
    expect(isTrustedMagnifierOrigin("https://evil.example")).toBe(false);
    expect(hasConnectedGamepad(null)).toBe(false);
  });
});

describe("keyboard, postMessage, and gamepad trigger edge cases", () => {
  it("handles F8 toggle, Escape dismissal, and Alt hold without breaking chords or typing", () => {
    const idle = { engaged: false, altDown: false, altEngaged: false, isTypingTarget: false };

    // F8 toggles cleanly only without repeat or modifiers.
    expect(classifyMagnifierKeyDown({ key: "F8" }, idle)).toEqual({ type: "toggle-f8" });
    expect(classifyMagnifierKeyDown({ key: "F8", repeat: true }, idle)).toEqual({ type: "noop" });
    expect(classifyMagnifierKeyDown({ key: "F8", ctrlKey: true }, idle)).toEqual({ type: "noop" });
    expect(classifyMagnifierKeyDown({ key: "F8", shiftKey: true }, idle)).toEqual({ type: "noop" });

    // Escape dismisses when engaged, no-op when idle.
    expect(classifyMagnifierKeyDown({ key: "Escape" }, idle)).toEqual({ type: "noop" });
    expect(classifyMagnifierKeyDown({ key: "Escape" }, { ...idle, engaged: true })).toEqual({
      type: "dismiss-escape",
    });

    // Alt starts hold only when not typing, not repeating, and no other modifier is down.
    expect(classifyMagnifierKeyDown({ key: "Alt" }, idle)).toEqual({ type: "start-alt-hold" });
    expect(classifyMagnifierKeyDown({ key: "Alt", repeat: true }, idle)).toEqual({ type: "noop" });
    expect(classifyMagnifierKeyDown({ key: "Alt", ctrlKey: true }, idle)).toEqual({ type: "noop" });
    expect(classifyMagnifierKeyDown({ key: "Alt" }, { ...idle, isTypingTarget: true })).toEqual({
      type: "noop",
    });
    expect(classifyMagnifierKeyDown({ key: "Alt" }, { ...idle, engaged: true })).toEqual({
      type: "noop",
    });

    // Any other key while Alt is down or engaged cancels immediately (protects Alt+Tab / Alt+key).
    expect(
      classifyMagnifierKeyDown({ key: "Tab", altKey: true }, { ...idle, altDown: true }),
    ).toEqual({ type: "cancel-alt" });
    expect(
      classifyMagnifierKeyDown(
        { key: "s", altKey: true },
        { ...idle, altEngaged: true, engaged: true },
      ),
    ).toEqual({ type: "cancel-alt" });

    // Alt keyup cancels active or pending Alt hold.
    expect(classifyMagnifierKeyUp({ key: "Alt" }, { ...idle, altDown: true })).toEqual({
      type: "cancel-alt",
    });
    expect(classifyMagnifierKeyUp({ key: "Alt" }, idle)).toEqual({ type: "noop" });
  });

  it("detects typing targets accurately", () => {
    expect(isTypingElement({ tagName: "INPUT" })).toBe(true);
    expect(isTypingElement({ tagName: "textarea" })).toBe(true);
    expect(isTypingElement({ tagName: "SELECT" })).toBe(true);
    expect(isTypingElement({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isTypingElement({ tagName: "DIV", isContentEditable: false })).toBe(false);
    expect(isTypingElement(null)).toBe(false);
  });

  it("validates postMessage origin and sg-magnifier-toggle payloads safely", () => {
    const href = "https://galaxy.internal:8443/galaxy";
    expect(isTrustedMagnifierOrigin("https://galaxy.internal:8443", href)).toBe(true);
    expect(isTrustedMagnifierOrigin("http://127.0.0.1:8787", href)).toBe(true);
    expect(isTrustedMagnifierOrigin("http://localhost:5173", href)).toBe(true);
    expect(isTrustedMagnifierOrigin("http://[::1]:5173", href)).toBe(true);
    expect(isTrustedMagnifierOrigin("t3code://app", href)).toBe(true);

    expect(isTrustedMagnifierOrigin("https://evil.example", href)).toBe(false);
    expect(isTrustedMagnifierOrigin("null", href)).toBe(false);
    expect(isTrustedMagnifierOrigin("", href)).toBe(false);

    expect(parseMagnifierToggleMessage({ type: "sg-magnifier-toggle" })).toEqual({
      type: "sg-magnifier-toggle",
    });
    expect(
      parseMagnifierToggleMessage({ type: "sg-magnifier-toggle", open: true, x: 400, y: 300 }),
    ).toEqual({
      type: "sg-magnifier-toggle",
      open: true,
      x: 400,
      y: 300,
    });
    expect(parseMagnifierToggleMessage({ type: "other-event" })).toBeNull();
    expect(parseMagnifierToggleMessage(null)).toBeNull();
  });

  it("checks gamepad connection and L3 (buttons[10]) state safely", () => {
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    expect(isGamepadL3Pressed({ connected: true, buttons })).toBe(false);

    buttons[MAGNIFIER_L3_BUTTON_INDEX] = { pressed: true, value: 1 };
    expect(isGamepadL3Pressed({ connected: true, buttons })).toBe(true);
    expect(isGamepadL3Pressed({ connected: false, buttons })).toBe(false);

    expect(hasConnectedGamepad([])).toBe(false);
    expect(hasConnectedGamepad([null, undefined])).toBe(false);
    expect(hasConnectedGamepad([null, { connected: true, buttons }])).toBe(true);
  });

  it("rewrites document-level selectors for Shadow DOM mirroring", () => {
    const css = "@font-face { font-family: X; } :root { --a: 1; } html.dark body { color: #fff; }";
    const rewritten = rewriteMirrorCss(css);
    expect(rewritten).not.toContain("@font-face");
    expect(rewritten).toContain(".ge-rgl-mirror-root { --a: 1; }");
    expect(rewritten).toContain(".ge-rgl-mirror-root.dark");
    expect(rewritten).toContain(".ge-rgl-mirror-body { color: #fff; }");
  });
});
