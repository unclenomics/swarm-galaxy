/**
 * Pure math, preferences, morph curve, persistence, and trigger helpers for the
 * native Swarm Galaxy Reverse Gravity Lens magnifier (ported from `_t3-tracker/galaxy_ui/magnifier.js`).
 */

export const GE_MAGNIFIER_ZOOM_STORAGE_KEY = "ge.magnifier.zoom";
export const GE_MAGNIFIER_MAX_WIDTH_STORAGE_KEY = "ge.magnifier.maxWidth";

export const MAGNIFIER_HOLD_THRESHOLD_MS = 140;
export const MAGNIFIER_ENGAGE_MS = 250;
export const MAGNIFIER_MORPH_END_MS = 1200;
export const MAGNIFIER_RELEASE_MS = 135;
export const MAGNIFIER_ENGAGED_SPEED_MULT = 0.3;
export const MAGNIFIER_DISENGAGED_SPEED_MULT = 1.0;

export const MAGNIFIER_START_R = 24;
export const MAGNIFIER_MID_R = 108;
export const MAGNIFIER_DEFAULT_ZOOM = 2.0;
export const MAGNIFIER_MIN_ZOOM = 1.25;
export const MAGNIFIER_MAX_ZOOM = 4.0;
export const MAGNIFIER_DEFAULT_MAX_WIDTH = 500;
export const MAGNIFIER_MIN_MAX_WIDTH = 320;
export const MAGNIFIER_MAX_MAX_WIDTH = 760;

export const MAGNIFIER_ZOOM_OPTIONS = [1.5, 2.0, 2.5, 3.0] as const;
export const MAGNIFIER_WIDTH_OPTIONS = [420, 500, 600] as const;

export const MAGNIFIER_L3_BUTTON_INDEX = 10;
export const MAGNIFIER_STICK_DEADZONE = 0.18;
export const MAGNIFIER_STICK_BASE_SPEED_PX_PER_SEC = 720;

export const MAGNIFIER_CONSTANTS = Object.freeze({
  HOLD_THRESHOLD_MS: MAGNIFIER_HOLD_THRESHOLD_MS,
  ENGAGE_MS: MAGNIFIER_ENGAGE_MS,
  MORPH_END_MS: MAGNIFIER_MORPH_END_MS,
  RELEASE_MS: MAGNIFIER_RELEASE_MS,
  ENGAGED_SPEED_MULT: MAGNIFIER_ENGAGED_SPEED_MULT,
  DISENGAGED_SPEED_MULT: MAGNIFIER_DISENGAGED_SPEED_MULT,
  START_R: MAGNIFIER_START_R,
  MID_R: MAGNIFIER_MID_R,
  DEFAULT_ZOOM: MAGNIFIER_DEFAULT_ZOOM,
  DEFAULT_MAX_WIDTH: MAGNIFIER_DEFAULT_MAX_WIDTH,
});

export interface MagnifierPrefs {
  readonly zoom: number;
  readonly maxWidth: number;
}

export interface LensComputeOptions {
  readonly zoom?: number;
  readonly maxWidth?: number;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
}

export type LensPhase = "engage" | "reading" | "release";

export interface LensState {
  readonly elapsedMs: number;
  readonly rx: number;
  readonly ry: number;
  readonly width: number;
  readonly height: number;
  readonly aspect: number;
  readonly zoom: number;
  readonly engageProgress: number;
  readonly morphProgress: number;
  readonly warpScale: number;
  readonly phase: "engage" | "reading";
  readonly opacity: number;
}

export interface LensReleaseState {
  readonly rx: number;
  readonly ry: number;
  readonly width: number;
  readonly height: number;
  readonly aspect: number;
  readonly zoom: number;
  readonly warpScale: number;
  readonly opacity: number;
  readonly done: boolean;
  readonly phase: "release";
}

export interface PointerPoint {
  readonly x: number;
  readonly y: number;
}

export interface ViewportBounds {
  readonly width: number;
  readonly height: number;
}

export type MagnifierSource =
  | "keyboard-f7"
  | "keyboard-f8"
  | "keyboard-alt"
  | "gamepad-l3"
  | "message"
  | "api";

export interface MagnifierToggleMessage {
  readonly type: "sg-magnifier-toggle";
  readonly open?: boolean;
  readonly x?: number;
  readonly y?: number;
}

export interface MagnifierKeyEventLike {
  readonly key: string;
  readonly repeat?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
  readonly shiftKey?: boolean;
}

export interface MagnifierKeyTriggerState {
  readonly engaged: boolean;
  readonly altDown: boolean;
  readonly altEngaged: boolean;
  readonly isTypingTarget: boolean;
}

export type MagnifierKeyAction =
  | { readonly type: "noop" }
  | { readonly type: "toggle-f8" }
  | { readonly type: "dismiss-escape" }
  | { readonly type: "start-alt-hold" }
  | { readonly type: "cancel-alt" };

export interface GamepadButtonLike {
  readonly pressed?: boolean;
  readonly value?: number;
}

export interface GamepadLike {
  readonly connected?: boolean;
  readonly buttons?: ArrayLike<GamepadButtonLike | null | undefined>;
  readonly axes?: ArrayLike<number>;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function clampMagnifierZoom(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return MAGNIFIER_DEFAULT_ZOOM;
  }
  return clamp(value, MAGNIFIER_MIN_ZOOM, MAGNIFIER_MAX_ZOOM);
}

export function clampMagnifierMaxWidth(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return MAGNIFIER_DEFAULT_MAX_WIDTH;
  }
  return clamp(Math.round(value), MAGNIFIER_MIN_MAX_WIDTH, MAGNIFIER_MAX_MAX_WIDTH);
}

export function getMagnifierZoom(): number {
  const storage = getStorage();
  if (!storage) return MAGNIFIER_DEFAULT_ZOOM;
  try {
    const raw = storage.getItem(GE_MAGNIFIER_ZOOM_STORAGE_KEY);
    if (raw === null || raw.trim().length === 0) return MAGNIFIER_DEFAULT_ZOOM;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampMagnifierZoom(parsed) : MAGNIFIER_DEFAULT_ZOOM;
  } catch {
    return MAGNIFIER_DEFAULT_ZOOM;
  }
}

export function setMagnifierZoom(zoom: number): number {
  const clamped = clampMagnifierZoom(zoom);
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(GE_MAGNIFIER_ZOOM_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage quota or privacy-mode errors.
    }
  }
  return clamped;
}

export function getMagnifierMaxWidth(): number {
  const storage = getStorage();
  if (!storage) return MAGNIFIER_DEFAULT_MAX_WIDTH;
  try {
    const raw = storage.getItem(GE_MAGNIFIER_MAX_WIDTH_STORAGE_KEY);
    if (raw === null || raw.trim().length === 0) return MAGNIFIER_DEFAULT_MAX_WIDTH;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampMagnifierMaxWidth(parsed) : MAGNIFIER_DEFAULT_MAX_WIDTH;
  } catch {
    return MAGNIFIER_DEFAULT_MAX_WIDTH;
  }
}

export function setMagnifierMaxWidth(maxWidth: number): number {
  const clamped = clampMagnifierMaxWidth(maxWidth);
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(GE_MAGNIFIER_MAX_WIDTH_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage quota or privacy-mode errors.
    }
  }
  return clamped;
}

export function getMagnifierPrefs(): MagnifierPrefs {
  return {
    zoom: getMagnifierZoom(),
    maxWidth: getMagnifierMaxWidth(),
  };
}

export function setMagnifierPrefs(partial: Partial<MagnifierPrefs>): MagnifierPrefs {
  const zoom =
    typeof partial.zoom === "number" ? setMagnifierZoom(partial.zoom) : getMagnifierZoom();
  const maxWidth =
    typeof partial.maxWidth === "number"
      ? setMagnifierMaxWidth(partial.maxWidth)
      : getMagnifierMaxWidth();
  return { zoom, maxWidth };
}

export function resetMagnifierPrefs(): MagnifierPrefs {
  return {
    zoom: setMagnifierZoom(MAGNIFIER_DEFAULT_ZOOM),
    maxWidth: setMagnifierMaxWidth(MAGNIFIER_DEFAULT_MAX_WIDTH),
  };
}

export function stepMagnifierZoom(dir: -1 | 1): number {
  const cur = getMagnifierZoom();
  let idx = MAGNIFIER_ZOOM_OPTIONS.findIndex((z) => Math.abs(z - cur) < 0.05);
  if (idx < 0) idx = 1;
  const next =
    MAGNIFIER_ZOOM_OPTIONS[clamp(idx + (dir > 0 ? 1 : -1), 0, MAGNIFIER_ZOOM_OPTIONS.length - 1)]!;
  return setMagnifierZoom(next);
}

export function stepMagnifierMaxWidth(dir: -1 | 1): number {
  const cur = getMagnifierMaxWidth();
  let idx = MAGNIFIER_WIDTH_OPTIONS.findIndex((w) => Math.abs(w - cur) < 10);
  if (idx < 0) idx = 1;
  const next =
    MAGNIFIER_WIDTH_OPTIONS[
      clamp(idx + (dir > 0 ? 1 : -1), 0, MAGNIFIER_WIDTH_OPTIONS.length - 1)
    ]!;
  return setMagnifierMaxWidth(next);
}

/**
 * Pure, deterministic Reverse Gravity Lens animation curve & morph math:
 * - 0 -> 250ms: circular loupe (`r = 24 -> 108`, `aspect = 1.0`) with steep quartic ease-out.
 * - 250 -> 1200ms: smoothstep handoff into wide horizontal reading oval (`aspect ~1.9-2.2`).
 */
export function computeLensState(elapsedMs: number, opts?: LensComputeOptions): LensState {
  const t = Math.max(
    0,
    typeof elapsedMs === "number" && Number.isFinite(elapsedMs) ? elapsedMs : 0,
  );
  const targetZoom = clampMagnifierZoom(opts?.zoom ?? getMagnifierZoom());
  const rawMaxW = clampMagnifierMaxWidth(opts?.maxWidth ?? getMagnifierMaxWidth());

  const fallbackVw =
    typeof window !== "undefined" && typeof window.innerWidth === "number" && window.innerWidth > 0
      ? window.innerWidth
      : 1280;
  const fallbackVh =
    typeof window !== "undefined" &&
    typeof window.innerHeight === "number" &&
    window.innerHeight > 0
      ? window.innerHeight
      : 800;

  const vw =
    typeof opts?.viewportWidth === "number" &&
    Number.isFinite(opts.viewportWidth) &&
    opts.viewportWidth > 0
      ? opts.viewportWidth
      : fallbackVw;
  const vh =
    typeof opts?.viewportHeight === "number" &&
    Number.isFinite(opts.viewportHeight) &&
    opts.viewportHeight > 0
      ? opts.viewportHeight
      : fallbackVh;

  const maxRxUpper = Math.max(MAGNIFIER_START_R, Math.min(360, vw * 0.45));
  const maxRxLower = Math.min(160, maxRxUpper);
  const maxRx = clamp(rawMaxW * 0.5, maxRxLower, maxRxUpper);

  const maxRyUpper = Math.max(MAGNIFIER_START_R, Math.min(200, vh * 0.34));
  const maxRyLower = Math.min(MAGNIFIER_MID_R, maxRyUpper);
  let maxRy = clamp(
    Math.max(MAGNIFIER_MID_R + 12, Math.round(maxRx / 2.02)),
    maxRyLower,
    maxRyUpper,
  );
  if (maxRy > 0 && maxRx / maxRy < 1.9) {
    maxRy = Math.max(maxRyLower, Math.round(maxRx / 1.96));
  }

  let rx: number;
  let ry: number;
  let engageP: number;
  let morphP: number;
  let phase: "engage" | "reading";
  let zoom: number;
  let warpScale: number;

  if (t <= MAGNIFIER_ENGAGE_MS) {
    const u = clamp(t / MAGNIFIER_ENGAGE_MS, 0, 1);
    const ease = 1 - Math.pow(1 - u, 4);
    const r = MAGNIFIER_START_R + (MAGNIFIER_MID_R - MAGNIFIER_START_R) * ease;
    rx = r;
    ry = r;
    engageP = ease;
    morphP = 0;
    phase = "engage";
    zoom = 1 + (targetZoom - 1) * (0.35 + 0.65 * ease);
    warpScale = 14 + 24 * ease;
  } else {
    const v = clamp(
      (t - MAGNIFIER_ENGAGE_MS) / (MAGNIFIER_MORPH_END_MS - MAGNIFIER_ENGAGE_MS),
      0,
      1,
    );
    const m = v * v * (3 - 2 * v);
    rx = MAGNIFIER_MID_R + (maxRx - MAGNIFIER_MID_R) * m;
    ry = MAGNIFIER_MID_R + (maxRy - MAGNIFIER_MID_R) * m;
    engageP = 1;
    morphP = m;
    phase = "reading";
    zoom = targetZoom;
    warpScale = 38 + 6 * m;
  }

  return {
    elapsedMs: t,
    rx,
    ry,
    width: rx * 2,
    height: ry * 2,
    aspect: ry > 0 ? rx / ry : 1,
    zoom,
    engageProgress: engageP,
    morphProgress: morphP,
    warpScale,
    phase,
    opacity: clamp(0.25 + 0.75 * engageP, 0, 1),
  };
}

/**
 * Crisp quadratic ease-in collapse back to 0 over `MAGNIFIER_RELEASE_MS` (135ms).
 */
export function computeReleaseState(
  releaseElapsedMs: number,
  fromState?: LensState | null,
): LensReleaseState {
  const base = fromState ?? computeLensState(MAGNIFIER_ENGAGE_MS);
  const safeElapsed =
    typeof releaseElapsedMs === "number" && Number.isFinite(releaseElapsedMs)
      ? releaseElapsedMs
      : 0;
  const p = clamp(safeElapsed / MAGNIFIER_RELEASE_MS, 0, 1);
  const k = Math.pow(1 - p, 2);

  return {
    rx: base.rx * k,
    ry: base.ry * k,
    width: base.rx * 2 * k,
    height: base.ry * 2 * k,
    aspect: base.aspect,
    zoom: 1 + (base.zoom - 1) * k,
    warpScale: base.warpScale * k,
    opacity: clamp(1 - p * 1.15, 0, 1),
    done: p >= 1,
    phase: "release",
  };
}

/** Returns `0.30x` fine pointer dampening while engaged and `1.0x` immediately on release. */
export function getCursorSpeedMultiplier(engaged: boolean): number {
  return engaged ? MAGNIFIER_ENGAGED_SPEED_MULT : MAGNIFIER_DISENGAGED_SPEED_MULT;
}

/** Applies `0.30x` fine dampening when engaged and clamps to viewport bounds when provided. */
export function applyDampenedPointerDelta(
  current: PointerPoint,
  rawDeltaX: number,
  rawDeltaY: number,
  engaged: boolean,
  bounds?: ViewportBounds,
): PointerPoint {
  const mult = getCursorSpeedMultiplier(engaged);
  const dx = Number.isFinite(rawDeltaX) ? rawDeltaX * mult : 0;
  const dy = Number.isFinite(rawDeltaY) ? rawDeltaY * mult : 0;
  let nextX = (Number.isFinite(current.x) ? current.x : 0) + dx;
  let nextY = (Number.isFinite(current.y) ? current.y : 0) + dy;

  if (bounds) {
    if (Number.isFinite(bounds.width) && bounds.width > 0) {
      nextX = clamp(nextX, 0, bounds.width);
    }
    if (Number.isFinite(bounds.height) && bounds.height > 0) {
      nextY = clamp(nextY, 0, bounds.height);
    }
  }

  return { x: nextX, y: nextY };
}

/** True when the active element is a text input, select, or contentEditable surface. */
export function isTypingElement(el: unknown): boolean {
  if (!el || typeof el !== "object") return false;
  const candidate = el as { readonly tagName?: unknown; readonly isContentEditable?: unknown };
  const tag = typeof candidate.tagName === "string" ? candidate.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (candidate.isContentEditable === true) return true;
  return false;
}

/** Pure keydown classifier: F8 toggle, Escape dismiss, Alt hold (cancels on chords/typing). */
export function classifyMagnifierKeyDown(
  event: MagnifierKeyEventLike,
  state: MagnifierKeyTriggerState,
): MagnifierKeyAction {
  if (
    event.key === "F8" &&
    !event.repeat &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey
  ) {
    return { type: "toggle-f8" };
  }

  if (event.key === "Escape") {
    if (state.engaged) return { type: "dismiss-escape" };
    if (state.altDown || state.altEngaged) return { type: "cancel-alt" };
    return { type: "noop" };
  }

  if (event.key === "Alt") {
    if (event.repeat || event.ctrlKey || event.metaKey || event.shiftKey) {
      return { type: "noop" };
    }
    if (state.isTypingTarget || state.engaged) {
      return { type: "noop" };
    }
    return { type: "start-alt-hold" };
  }

  if (state.altDown || state.altEngaged) {
    return { type: "cancel-alt" };
  }

  return { type: "noop" };
}

/** Pure keyboard keyup trigger classifier for releasing an active or pending `Alt` hold. */
export function classifyMagnifierKeyUp(
  event: MagnifierKeyEventLike,
  state: MagnifierKeyTriggerState,
): MagnifierKeyAction {
  if (event.key === "Alt" && (state.altDown || state.altEngaged)) {
    return { type: "cancel-alt" };
  }
  return { type: "noop" };
}

/**
 * Verifies a `postMessage` origin is either same-origin, loopback (`127.0.0.1`, `localhost`,
 * `[::1]`), or the desktop `t3code:` scheme.
 */
export function isTrustedMagnifierOrigin(origin: string, currentHref?: string): boolean {
  if (typeof origin !== "string") return false;
  const trimmed = origin.trim();
  if (trimmed.length === 0 || trimmed === "null") return false;

  if (trimmed.startsWith("t3code:")) {
    return true;
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(trimmed);
  } catch {
    return false;
  }

  const resolvedHref =
    typeof currentHref === "string" && currentHref.length > 0
      ? currentHref
      : typeof window !== "undefined" && typeof window.location?.href === "string"
        ? window.location.href
        : null;

  if (resolvedHref) {
    try {
      const currentOrigin = new URL(resolvedHref).origin;
      if (currentOrigin !== "null" && parsedOrigin.origin === currentOrigin) {
        return true;
      }
    } catch {
      // Fall through to loopback check.
    }
  }

  if (parsedOrigin.protocol === "http:" || parsedOrigin.protocol === "https:") {
    const host = parsedOrigin.hostname.toLowerCase();
    if (host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1") {
      return true;
    }
  }

  return false;
}

/** Parses an inbound `sg-magnifier-toggle` postMessage payload safely. */
export function parseMagnifierToggleMessage(data: unknown): MagnifierToggleMessage | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (record.type !== "sg-magnifier-toggle") return null;

  const open = typeof record.open === "boolean" ? record.open : undefined;
  const x = typeof record.x === "number" && Number.isFinite(record.x) ? record.x : undefined;
  const y = typeof record.y === "number" && Number.isFinite(record.y) ? record.y : undefined;

  return {
    type: "sg-magnifier-toggle",
    ...(open !== undefined ? { open } : {}),
    ...(x !== undefined ? { x } : {}),
    ...(y !== undefined ? { y } : {}),
  };
}

/** True when a connected gamepad's L3 button (`buttons[10]`) is pressed. */
export function isGamepadL3Pressed(gamepad: GamepadLike | null | undefined): boolean {
  if (!gamepad || gamepad.connected === false) return false;
  const btn = gamepad.buttons?.[MAGNIFIER_L3_BUTTON_INDEX];
  if (!btn) return false;
  return btn.pressed === true || (typeof btn.value === "number" && btn.value > 0.5);
}

/** True when at least one gamepad in `navigator.getGamepads()` is connected. */
export function hasConnectedGamepad(
  gamepads: ArrayLike<GamepadLike | null | undefined> | null | undefined,
): boolean {
  if (!gamepads || typeof gamepads.length !== "number") return false;
  for (let i = 0; i < gamepads.length; i += 1) {
    const pad = gamepads[i];
    if (pad && pad.connected !== false) return true;
  }
  return false;
}

/**
 * Rewrites document-level CSS selectors (`:root`, `html`, `body`) so host styles
 * apply cleanly inside the Shadow DOM mirror container.
 */
export function rewriteMirrorCss(cssText: string): string {
  let out = String(cssText || "").replace(/@font-face\s*\{[^}]*\}/g, "");
  out = out.replace(/:root\b/g, ".ge-rgl-mirror-root");
  out = out.replace(/(^|[},;\n\s>+~])html(?=[.[#:\s,{>])/gm, "$1.ge-rgl-mirror-root");
  out = out.replace(/(^|[},;\n\s>+~])body(?=[.[#:\s,{>])/gm, "$1.ge-rgl-mirror-body");
  return out;
}

/**
 * Generates an analytical 256x256 radial SVG `<feDisplacementMap>` field on canvas
 * (smooth, zero banding) with a pure inline SVG fallback for SSR / headless environments.
 */
export function buildWarpMapDataUri(): string {
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    try {
      const c = document.createElement("canvas");
      c.width = 256;
      c.height = 256;
      const ctx = c.getContext?.("2d");
      if (ctx && typeof ctx.createImageData === "function") {
        const img = ctx.createImageData(256, 256);
        const d = img.data;
        const innerR = 0.6;
        for (let y = 0; y < 256; y += 1) {
          const v = (y / 255) * 2 - 1;
          for (let x = 0; x < 256; x += 1) {
            const u = (x / 255) * 2 - 1;
            const r = Math.hypot(u, v);
            let rChan = 128;
            let gChan = 128;
            if (r > innerR && r < 1.0) {
              const t = (r - innerR) / (1.0 - innerR);
              const bell = Math.sin(Math.PI * t) * Math.pow(1 - t * 0.28, 1.15);
              const ux = u / r;
              const uy = v / r;
              rChan = clamp(Math.round(128 + ux * bell * 126), 0, 255);
              gChan = clamp(Math.round(128 + uy * bell * 126), 0, 255);
            }
            const idx = (y * 256 + x) * 4;
            d[idx] = rChan;
            d[idx + 1] = gChan;
            d[idx + 2] = 128;
            d[idx + 3] = 255;
          }
        }
        ctx.putImageData(img, 0, 0);
        if (typeof c.toDataURL === "function") {
          const uri = c.toDataURL("image/png");
          if (uri && uri.startsWith("data:image/png")) return uri;
        }
      }
    } catch {
      // Fall through to inline SVG displacement map.
    }
  }

  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">' +
    "<defs>" +
    '<linearGradient id="gx" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#208080"/><stop offset="50%" stop-color="#808080"/><stop offset="100%" stop-color="#e08080"/></linearGradient>' +
    '<linearGradient id="gy" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#802080"/><stop offset="50%" stop-color="#808080"/><stop offset="100%" stop-color="#80e080"/></linearGradient>' +
    '<radialGradient id="ring" cx="50%" cy="50%" r="50%">' +
    '<stop offset="0%" stop-color="#808080" stop-opacity="1"/>' +
    '<stop offset="60%" stop-color="#808080" stop-opacity="1"/>' +
    '<stop offset="78%" stop-color="#808080" stop-opacity="0"/>' +
    '<stop offset="94%" stop-color="#808080" stop-opacity="0.7"/>' +
    '<stop offset="100%" stop-color="#808080" stop-opacity="1"/>' +
    "</radialGradient>" +
    "</defs>" +
    '<rect width="256" height="256" fill="url(#gx)"/>' +
    '<rect width="256" height="256" fill="url(#gy)" style="mix-blend-mode:overlay"/>' +
    '<rect width="256" height="256" fill="url(#ring)"/>' +
    "</svg>";
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
