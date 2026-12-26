import { useLocation } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { resolvePostMessageOrigin } from "../../lib/gamepadNav";

import {
  applyDampenedPointerDelta,
  buildWarpMapDataUri,
  classifyMagnifierKeyDown,
  classifyMagnifierKeyUp,
  computeLensState,
  computeReleaseState,
  getCursorSpeedMultiplier,
  getMagnifierPrefs,
  hasConnectedGamepad,
  isGamepadL3Pressed,
  isTrustedMagnifierOrigin,
  isTypingElement,
  MAGNIFIER_CONSTANTS,
  MAGNIFIER_HOLD_THRESHOLD_MS,
  MAGNIFIER_MID_R,
  MAGNIFIER_STICK_BASE_SPEED_PX_PER_SEC,
  MAGNIFIER_STICK_DEADZONE,
  parseMagnifierToggleMessage,
  resetMagnifierPrefs,
  rewriteMirrorCss,
  setMagnifierMaxWidth,
  setMagnifierZoom,
  stepMagnifierMaxWidth,
  stepMagnifierZoom,
  type LensReleaseState,
  type LensState,
  type MagnifierSource,
} from "./galaxyMagnifier";

/**
 * App-wide Reverse Gravity Lens overlay. Same-origin shell UI zooms natively via a Shadow DOM
 * `transform: scale()` mirror; cross-origin iframes cannot be DOM-cloned and smoothly fall back
 * to a transparent `backdrop-filter` refraction halo, focal reticle, and status pill.
 */

interface ScrollPair {
  readonly src: Element;
  readonly dst: Element;
}

interface CanvasPair {
  readonly src: HTMLCanvasElement;
  readonly dst: HTMLCanvasElement;
}

interface MagnifierWindowHandle {
  readonly CONSTANTS: typeof MAGNIFIER_CONSTANTS;
  readonly computeLensState: typeof computeLensState;
  readonly computeReleaseState: typeof computeReleaseState;
  readonly engage: (opts?: {
    readonly x?: number;
    readonly y?: number;
    readonly toggle?: boolean;
    readonly source?: MagnifierSource;
  }) => boolean;
  readonly release: (opts?: { readonly immediate?: boolean }) => boolean;
  readonly toggle: (opts?: {
    readonly x?: number;
    readonly y?: number;
    readonly source?: MagnifierSource;
  }) => boolean;
  readonly setPoint: (x: number, y: number) => void;
  readonly isEngaged: () => boolean;
  readonly isToggleMode: () => boolean;
  readonly isVisible: () => boolean;
  readonly getCursorSpeedMultiplier: () => number;
  readonly getPrefs: typeof getMagnifierPrefs;
  readonly setZoom: typeof setMagnifierZoom;
  readonly setMaxWidth: typeof setMagnifierMaxWidth;
  readonly stepZoom: typeof stepMagnifierZoom;
  readonly stepMaxWidth: typeof stepMagnifierMaxWidth;
  readonly resetPrefs: typeof resetMagnifierPrefs;
}

declare global {
  interface Window {
    GalaxyMagnifier?: MagnifierWindowHandle;
  }
}

const SVG_FILTER_ID = "ge-shell-rgl-warp-filter";
const ROOT_DATA_ATTR = "data-galaxy-magnifier-root";
const DEFS_DATA_ATTR = "data-galaxy-magnifier-svg-defs";

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function isSkippedMirrorNode(el: Element): boolean {
  const tag = el.tagName;
  if (tag === "SCRIPT" || tag === "STYLE" || tag === "LINK" || tag === "NOSCRIPT") return true;
  if (el.hasAttribute(ROOT_DATA_ATTR) || el.hasAttribute(DEFS_DATA_ATTR)) return true;
  if (el.id === "ge-magnifier-root" || el.id === "ge-rgl-svg-defs" || el.id === "pad-pointer") {
    return true;
  }
  if ((el as HTMLElement).hidden) return true;
  try {
    const cs = window.getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return true;
  } catch {
    // Ignore detached element style errors.
  }
  return false;
}

function isCrossOriginIframe(iframe: HTMLIFrameElement): boolean {
  try {
    const doc = iframe.contentDocument;
    if (!doc) return true;
    // Accessing location.href throws SecurityError across origins.
    void doc.location?.href;
    return false;
  } catch {
    return true;
  }
}

function isPointOverCrossOriginIframe(x: number, y: number): boolean {
  if (typeof document === "undefined") return false;
  try {
    if (typeof document.elementsFromPoint === "function") {
      const stack = document.elementsFromPoint(x, y);
      for (const el of stack) {
        if (el.tagName === "IFRAME") {
          return isCrossOriginIframe(el as HTMLIFrameElement);
        }
      }
      return false;
    }
    const frames = document.querySelectorAll("iframe");
    for (const frame of frames) {
      const rect = frame.getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
        return isCrossOriginIframe(frame);
      }
    }
  } catch {
    return false;
  }
  return false;
}

export function GalaxyMagnifier() {
  const routePathname = useLocation({ select: (location) => location.pathname });
  const routePathnameRef = useRef(routePathname);
  const syncGamepadPollingRef = useRef<(() => void) | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const warpRef = useRef<HTMLDivElement | null>(null);
  const coreRef = useRef<HTMLDivElement | null>(null);
  const mirrorHostRef = useRef<HTMLDivElement | null>(null);
  const causticRef = useRef<HTMLDivElement | null>(null);
  const reticleRef = useRef<HTMLDivElement | null>(null);
  const badgeRef = useRef<HTMLDivElement | null>(null);
  const warpImgRef = useRef<SVGFEImageElement | null>(null);
  const warpDispRef = useRef<SVGFEDisplacementMapElement | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- imperative 60fps overlay lifecycle, global keyboard/pointer/message/gamepad listeners, and Shadow DOM mirror sync
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const rootNode = rootRef.current;
    const warpNode = warpRef.current;
    const coreNode = coreRef.current;
    const mirrorHostNode = mirrorHostRef.current;
    const causticNode = causticRef.current;
    const reticleNode = reticleRef.current;
    const badgeNode = badgeRef.current;
    const warpImgEl = warpImgRef.current;
    const warpDispEl = warpDispRef.current;

    if (
      !rootNode ||
      !warpNode ||
      !coreNode ||
      !mirrorHostNode ||
      !causticNode ||
      !reticleNode ||
      !badgeNode
    ) {
      return;
    }

    const rootEl: HTMLDivElement = rootNode;
    const warpEl: HTMLDivElement = warpNode;
    const coreEl: HTMLDivElement = coreNode;
    const mirrorHost: HTMLDivElement = mirrorHostNode;
    const causticEl: HTMLDivElement = causticNode;
    const reticleEl: HTMLDivElement = reticleNode;
    const badgeEl: HTMLDivElement = badgeNode;

    // Populate analytical radial displacement map once.
    if (warpImgEl) {
      warpImgEl.setAttribute("href", buildWarpMapDataUri());
    }

    // Shadow DOM mirror setup (isolated so host IDs/styles never collide).
    let shadowRoot: ShadowRoot | null = mirrorHost.shadowRoot;
    if (!shadowRoot && typeof mirrorHost.attachShadow === "function") {
      try {
        shadowRoot = mirrorHost.attachShadow({ mode: "open" });
      } catch {
        shadowRoot = null;
      }
    }
    const mirrorContainer: ShadowRoot | HTMLDivElement = shadowRoot ?? mirrorHost;
    mirrorContainer.innerHTML = "";

    const mirrorRoot = document.createElement("div");
    mirrorRoot.className = "ge-rgl-mirror-root";
    const mirrorWorld = document.createElement("div");
    mirrorWorld.className = "ge-rgl-world";
    const mirrorBody = document.createElement("div");
    mirrorBody.className = "ge-rgl-mirror-body";
    mirrorWorld.appendChild(mirrorBody);
    mirrorRoot.appendChild(mirrorWorld);
    mirrorContainer.appendChild(mirrorRoot);

    let stylesSynced = false;
    let scrollPairs: ScrollPair[] = [];
    let canvasPairs: CanvasPair[] = [];
    let domObserver: MutationObserver | null = null;
    let domDirty = false;
    let lastMirrorBuildMs = 0;

    // Lens runtime state (mutated imperatively for zero per-frame React re-renders).
    let engaged = false;
    let releasing = false;
    let toggleMode = false;
    let engageStartMs = 0;
    let releaseStartMs = 0;
    let releaseFromState: LensState | null = null;
    let currentSource: MagnifierSource | "" = "";
    let lx = Math.round((window.innerWidth || 1280) / 2);
    let ly = Math.round((window.innerHeight || 800) / 2);
    let lastState: LensState | LensReleaseState | null = null;
    let overCrossOriginFrame = false;
    let animRafId = 0;

    // Desktop Alt-hold state.
    let altDown = false;
    let altTimer: ReturnType<typeof setTimeout> | null = null;
    let altEngaged = false;

    // Gamepad L3 polling state (runs ONLY while a gamepad is connected).
    let gamepadRafId = 0;
    let l3DownSinceMs: number | null = null;
    let l3Engaged = false;
    let deckLensHeld = false;
    let deckLensFrame: HTMLIFrameElement | null = null;
    let lastPadFrameMs = 0;

    function syncMirrorStyles(): void {
      if (!shadowRoot || stylesSynced) return;
      stylesSynced = true;
      try {
        const headLinks = document.querySelectorAll('head link[rel="stylesheet"]');
        for (const link of headLinks) {
          const href = link.getAttribute("href");
          if (!href) continue;
          const clonedLink = document.createElement("link");
          clonedLink.rel = "stylesheet";
          clonedLink.href = href;
          shadowRoot.insertBefore(clonedLink, mirrorRoot);
        }
        const headStyles = document.querySelectorAll("head style");
        for (const styleEl of headStyles) {
          const st = document.createElement("style");
          st.textContent = rewriteMirrorCss(styleEl.textContent || "");
          shadowRoot.insertBefore(st, mirrorRoot);
        }
        const override = document.createElement("style");
        override.textContent =
          ":host{display:block;width:100%;height:100%;overflow:hidden;pointer-events:none;user-select:none;}" +
          ".ge-rgl-mirror-root{position:relative;width:100%;height:100%;overflow:hidden;pointer-events:none;background:var(--background,#07090d);}" +
          ".ge-rgl-world{position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform;background:var(--background,#07090d);color:var(--foreground,#fff4d9);}" +
          ".ge-rgl-mirror-body{position:relative;width:100%;height:100%;margin:0;padding:0;}" +
          `[${ROOT_DATA_ATTR}],[${DEFS_DATA_ATTR}],#ge-magnifier-root,#ge-rgl-svg-defs,#pad-pointer{display:none !important;}`;
        shadowRoot.insertBefore(override, mirrorRoot);
      } catch {
        // Ignore in minimal DOM environments.
      }
    }

    function syncThemeVarsToMirror(): void {
      try {
        const docEl = document.documentElement;
        const docStyle = docEl.style;
        for (let i = 0; i < docStyle.length; i += 1) {
          const prop = docStyle[i];
          if (prop && prop.startsWith("--")) {
            mirrorRoot.style.setProperty(prop, docStyle.getPropertyValue(prop));
          }
        }
        mirrorRoot.className = `ge-rgl-mirror-root ${docEl.className || ""}`.trim();
        for (const [k, v] of Object.entries(docEl.dataset)) {
          if (v !== undefined) mirrorRoot.dataset[k] = v;
        }
        mirrorBody.className = `ge-rgl-mirror-body ${document.body.className || ""}`.trim();
      } catch {
        // Ignore theme sync errors.
      }
    }

    function collectPairs(src: Element, dst: Element): void {
      const tag = src.tagName;
      if (tag === "IFRAME") {
        // Replace cloned iframes with an inert transparent box so cloning never reloads frames.
        const placeholder = document.createElement("div");
        const rect = src.getBoundingClientRect();
        placeholder.style.cssText = `width:${rect.width}px;height:${rect.height}px;background:transparent;pointer-events:none;`;
        dst.replaceWith(placeholder);
        return;
      }
      if (tag === "CANVAS") {
        canvasPairs.push({ src: src as HTMLCanvasElement, dst: dst as HTMLCanvasElement });
      } else if (tag === "INPUT" || tag === "TEXTAREA") {
        try {
          const srcInput = src as HTMLInputElement | HTMLTextAreaElement;
          const dstInput = dst as HTMLInputElement | HTMLTextAreaElement;
          dstInput.value = srcInput.value;
          if (
            tag === "INPUT" &&
            ((srcInput as HTMLInputElement).type === "checkbox" ||
              (srcInput as HTMLInputElement).type === "radio")
          ) {
            (dstInput as HTMLInputElement).checked = (srcInput as HTMLInputElement).checked;
          }
        } catch {
          // Ignore input sync errors.
        }
      } else if (tag === "SELECT") {
        try {
          (dst as HTMLSelectElement).selectedIndex = (src as HTMLSelectElement).selectedIndex;
        } catch {
          // Ignore select sync errors.
        }
      }

      if (
        src.scrollHeight > src.clientHeight + 2 ||
        src.scrollWidth > src.clientWidth + 2 ||
        src.scrollTop !== 0 ||
        src.scrollLeft !== 0
      ) {
        scrollPairs.push({ src, dst });
        try {
          dst.scrollTop = src.scrollTop;
          dst.scrollLeft = src.scrollLeft;
        } catch {
          // Ignore scroll sync errors.
        }
      }

      const sc = src.children;
      const dc = dst.children;
      const count = Math.min(sc.length, dc.length);
      for (let i = 0; i < count; i += 1) {
        const sChild = sc[i];
        const dChild = dc[i];
        if (sChild && dChild) {
          collectPairs(sChild, dChild);
        }
      }
    }

    function syncAllScrolls(): void {
      for (const pair of scrollPairs) {
        try {
          if (pair.dst.scrollTop !== pair.src.scrollTop) {
            pair.dst.scrollTop = pair.src.scrollTop;
          }
          if (pair.dst.scrollLeft !== pair.src.scrollLeft) {
            pair.dst.scrollLeft = pair.src.scrollLeft;
          }
        } catch {
          // Ignore scroll sync errors.
        }
      }
    }

    function syncVisibleCanvases(full: boolean): void {
      if (canvasPairs.length === 0) return;
      const rx = lastState ? lastState.rx : MAGNIFIER_MID_R;
      const ry = lastState ? lastState.ry : MAGNIFIER_MID_R;
      const z = lastState ? lastState.zoom : getMagnifierPrefs().zoom;
      const srcLeft = lx - rx / z - 8;
      const srcTop = ly - ry / z - 8;
      const srcRight = lx + rx / z + 8;
      const srcBottom = ly + ry / z + 8;

      for (const pair of canvasPairs) {
        try {
          const { src, dst } = pair;
          if (!src.width || !src.height) continue;
          const rect = src.getBoundingClientRect();
          if (
            !full &&
            (rect.right < srcLeft ||
              rect.left > srcRight ||
              rect.bottom < srcTop ||
              rect.top > srcBottom)
          ) {
            continue;
          }
          if (dst.width !== src.width) dst.width = src.width;
          if (dst.height !== src.height) dst.height = src.height;
          const dctx = dst.getContext("2d");
          if (!dctx) continue;

          if (!full && rect.width > 0 && rect.height > 0) {
            const sxScale = src.width / rect.width;
            const syScale = src.height / rect.height;
            const sx = Math.max(0, Math.floor((srcLeft - rect.left) * sxScale));
            const sy = Math.max(0, Math.floor((srcTop - rect.top) * syScale));
            const ex = Math.min(src.width, Math.ceil((srcRight - rect.left) * sxScale));
            const ey = Math.min(src.height, Math.ceil((srcBottom - rect.top) * syScale));
            const sw = ex - sx;
            const sh = ey - sy;
            if (sw > 0 && sh > 0) {
              dctx.clearRect(sx, sy, sw, sh);
              dctx.drawImage(src, sx, sy, sw, sh, sx, sy, sw, sh);
            }
          } else {
            dctx.clearRect(0, 0, dst.width, dst.height);
            dctx.drawImage(src, 0, 0);
          }
        } catch {
          // Ignore tainted/cross-origin canvas errors.
        }
      }
    }

    function stopDomObserver(): void {
      if (domObserver) {
        try {
          domObserver.disconnect();
        } catch {
          // Ignore disconnect errors.
        }
        domObserver = null;
      }
      domDirty = false;
    }

    function startDomObserver(): void {
      if (domObserver || typeof MutationObserver !== "function") return;
      try {
        domObserver = new MutationObserver((muts) => {
          for (const mut of muts) {
            const target = mut.target as Node | null;
            if (!target) continue;
            if (rootEl.contains(target)) continue;
            domDirty = true;
            return;
          }
        });
        domObserver.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["class", "hidden", "style"],
        });
      } catch {
        domObserver = null;
      }
    }

    function rebuildMirror(): void {
      syncMirrorStyles();
      syncThemeVarsToMirror();

      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      mirrorWorld.style.width = `${vw}px`;
      mirrorWorld.style.height = `${vh}px`;

      scrollPairs = [];
      canvasPairs = [];
      mirrorBody.innerHTML = "";

      const kids = document.body.children;
      for (let i = 0; i < kids.length; i += 1) {
        const child = kids[i];
        if (!child || isSkippedMirrorNode(child)) continue;
        try {
          const cloned = child.cloneNode(true) as Element;
          if (!shadowRoot) cloned.removeAttribute("id");
          mirrorBody.appendChild(cloned);
          collectPairs(child, cloned);
        } catch {
          // Ignore uncloneable nodes.
        }
      }

      syncAllScrolls();
      syncVisibleCanvases(true);
      domDirty = false;
      lastMirrorBuildMs = nowMs();
    }

    function clearMirror(): void {
      scrollPairs = [];
      canvasPairs = [];
      mirrorBody.innerHTML = "";
      stopDomObserver();
    }

    function emitChange(): void {
      try {
        window.dispatchEvent(
          new CustomEvent("galaxy:magnifier", {
            detail: {
              engaged,
              toggleMode,
              speedMultiplier: getCursorSpeedMultiplier(engaged),
              source: currentSource,
            },
          }),
        );
      } catch {
        // Ignore CustomEvent dispatch errors.
      }
    }

    function paintState(st: LensState | LensReleaseState): void {
      lastState = st;
      overCrossOriginFrame = isPointOverCrossOriginIframe(lx, ly);

      const rx = Math.max(0, st.rx);
      const ry = Math.max(0, st.ry);
      const w = rx * 2;
      const h = ry * 2;

      // Outer spatial refraction halo extends ~22% beyond the core.
      const warpW = w * 1.22;
      const warpH = h * 1.22;
      warpEl.style.width = `${warpW.toFixed(1)}px`;
      warpEl.style.height = `${warpH.toFixed(1)}px`;
      warpEl.style.transform = `translate3d(${(lx - warpW * 0.5).toFixed(1)}px,${(ly - warpH * 0.5).toFixed(1)}px,0)`;
      warpEl.style.opacity = st.opacity.toFixed(3);

      if (warpDispEl) {
        warpDispEl.setAttribute("scale", String(Math.round(st.warpScale || 0)));
      }

      coreEl.style.width = `${w.toFixed(1)}px`;
      coreEl.style.height = `${h.toFixed(1)}px`;
      coreEl.style.transform = `translate3d(${(lx - rx).toFixed(1)}px,${(ly - ry).toFixed(1)}px,0)`;

      if (overCrossOriginFrame) {
        // Cross-origin iframe region: keep core completely transparent so the live board stays unobstructed.
        coreEl.style.opacity = "0";
        coreEl.style.background = "transparent";
      } else {
        coreEl.style.opacity = st.opacity.toFixed(3);
        coreEl.style.background = "var(--background, #07090d)";
        const z = st.zoom || 1;
        const tx = rx - lx * z;
        const ty = ry - ly * z;
        mirrorWorld.style.transform = `translate3d(${tx.toFixed(2)}px,${ty.toFixed(2)}px,0) scale(${z.toFixed(4)})`;
      }

      // Edge-only brass-gold / obsidian optical caustic rim.
      const caW = w * 1.08;
      const caH = h * 1.08;
      causticEl.style.width = `${caW.toFixed(1)}px`;
      causticEl.style.height = `${caH.toFixed(1)}px`;
      causticEl.style.transform = `translate3d(${(lx - caW * 0.5).toFixed(1)}px,${(ly - caH * 0.5).toFixed(1)}px,0)`;
      causticEl.style.opacity = st.opacity.toFixed(3);

      // Focal alignment reticle dot.
      reticleEl.style.transform = `translate3d(${(lx - 4).toFixed(1)}px,${(ly - 4).toFixed(1)}px,0)`;
      reticleEl.style.opacity = (st.opacity * (overCrossOriginFrame ? 0.85 : 0.55)).toFixed(3);

      // Compact obsidian/brass status pill positioned cleanly below the lower lens arc.
      const zoomLabel = `${st.zoom.toFixed(1)}×`;
      badgeEl.textContent = overCrossOriginFrame ? `${zoomLabel} · IFRAME` : zoomLabel;
      badgeEl.style.transform = `translate3d(${lx.toFixed(1)}px,${(ly + ry + 10).toFixed(1)}px,0) translateX(-50%)`;
      badgeEl.style.opacity = (st.opacity * (st.phase === "release" ? 0.4 : 0.92)).toFixed(3);
    }

    function scheduleAnimFrame(): void {
      if (animRafId) return;
      animRafId = window.requestAnimationFrame(stepAnimFrame);
    }

    function stepAnimFrame(ts: number): void {
      animRafId = 0;
      const t = Number.isFinite(ts) ? ts : nowMs();

      if (engaged) {
        const st = computeLensState(t - engageStartMs);
        if (!overCrossOriginFrame) {
          if (domDirty && t - lastMirrorBuildMs >= 240) {
            rebuildMirror();
          } else {
            syncVisibleCanvases(false);
          }
        }
        paintState(st);
        scheduleAnimFrame();
        return;
      }

      if (releasing) {
        const rst = computeReleaseState(t - releaseStartMs, releaseFromState);
        paintState(rst);
        if (rst.done) {
          releasing = false;
          releaseFromState = null;
          rootEl.hidden = true;
          document.documentElement.classList.remove("ge-magnifier-on");
          clearMirror();
        } else {
          scheduleAnimFrame();
        }
      }
    }

    function setPoint(x: number, y: number): void {
      if (Number.isFinite(x)) lx = x;
      if (Number.isFinite(y)) ly = y;
      if ((engaged || releasing) && lastState) {
        paintState(lastState);
      }
    }

    function engage(opts?: {
      readonly x?: number;
      readonly y?: number;
      readonly toggle?: boolean;
      readonly source?: MagnifierSource;
    }): boolean {
      if (typeof opts?.x === "number" && Number.isFinite(opts.x)) lx = opts.x;
      if (typeof opts?.y === "number" && Number.isFinite(opts.y)) ly = opts.y;

      const wasEngaged = engaged;
      engaged = true;
      releasing = false;
      releaseFromState = null;
      toggleMode = Boolean(opts?.toggle);
      currentSource = opts?.source ?? "api";

      if (!wasEngaged) {
        engageStartMs = nowMs();
        rootEl.hidden = false;
        document.documentElement.classList.add("ge-magnifier-on");
        rebuildMirror();
        startDomObserver();
        paintState(computeLensState(0));
        scheduleAnimFrame();
        emitChange();
      } else {
        paintState(computeLensState(nowMs() - engageStartMs));
      }
      return true;
    }

    function release(opts?: { readonly immediate?: boolean }): boolean {
      if (!engaged) {
        toggleMode = false;
        return false;
      }
      const t = nowMs();
      releaseFromState = computeLensState(t - engageStartMs);
      engaged = false;
      toggleMode = false;
      releasing = true;
      releaseStartMs = t;
      stopDomObserver();
      emitChange();

      if (opts?.immediate) {
        releasing = false;
        releaseFromState = null;
        rootEl.hidden = true;
        document.documentElement.classList.remove("ge-magnifier-on");
        clearMirror();
      } else {
        scheduleAnimFrame();
      }
      return true;
    }

    function toggle(opts?: {
      readonly x?: number;
      readonly y?: number;
      readonly source?: MagnifierSource;
    }): boolean {
      if (engaged) return release();
      return engage({ ...opts, toggle: true });
    }

    function cancelAltHold(): void {
      altDown = false;
      if (altTimer !== null) {
        clearTimeout(altTimer);
        altTimer = null;
      }
      if (altEngaged) {
        altEngaged = false;
        release();
      }
    }

    const onMouseMove = (e: MouseEvent) => {
      lx = e.clientX;
      ly = e.clientY;
      if ((engaged || releasing) && lastState) {
        paintState(lastState);
      }
    };

    const onScroll = () => {
      if (engaged) syncAllScrolls();
    };

    const onResize = () => {
      if (engaged) {
        mirrorWorld.style.width = `${window.innerWidth || 1280}px`;
        mirrorWorld.style.height = `${window.innerHeight || 800}px`;
      }
    };

    function setDeckLensHeld(held: boolean): void {
      if (deckLensHeld === held) return;
      deckLensHeld = held;
      if (held) {
        deckLensFrame = document.querySelector<HTMLIFrameElement>(
          "iframe[data-galaxy-board-frame]",
        );
      }
      const frame = deckLensFrame;
      if (!held) deckLensFrame = null;
      if (frame?.contentWindow) {
        const origin = resolvePostMessageOrigin(frame.src, window.location.href);
        if (origin !== "*") {
          frame.contentWindow.postMessage({ type: "sg-deck-lens-hold", held }, origin);
          return;
        }
      }
      if (held) {
        engage({ source: "keyboard-f7", x: lx, y: ly });
      } else if (currentSource === "keyboard-f7") {
        release();
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "F7" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();
        if (!e.repeat) setDeckLensHeld(true);
        return;
      }
      const action = classifyMagnifierKeyDown(e, {
        engaged,
        altDown,
        altEngaged,
        isTypingTarget: isTypingElement(document.activeElement),
      });

      switch (action.type) {
        case "toggle-f8":
          e.preventDefault();
          toggle({ source: "keyboard-f8", x: lx, y: ly });
          break;
        case "dismiss-escape":
          cancelAltHold();
          l3Engaged = false;
          l3DownSinceMs = null;
          release();
          break;
        case "start-alt-hold":
          altDown = true;
          if (altTimer !== null) clearTimeout(altTimer);
          altTimer = setTimeout(() => {
            altTimer = null;
            if (!altDown) return;
            altEngaged = true;
            engage({ source: "keyboard-alt", x: lx, y: ly });
          }, MAGNIFIER_HOLD_THRESHOLD_MS);
          break;
        case "cancel-alt":
          cancelAltHold();
          break;
        case "noop":
          break;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "F7" && deckLensHeld) {
        e.preventDefault();
        setDeckLensHeld(false);
        return;
      }
      const action = classifyMagnifierKeyUp(e, {
        engaged,
        altDown,
        altEngaged,
        isTypingTarget: false,
      });
      if (action.type === "cancel-alt") {
        cancelAltHold();
      }
    };

    const onBlur = () => {
      cancelAltHold();
      setDeckLensHeld(false);
      if (l3Engaged) {
        l3Engaged = false;
        l3DownSinceMs = null;
      }
      if (engaged && !toggleMode) {
        release({ immediate: true });
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        cancelAltHold();
        setDeckLensHeld(false);
        l3Engaged = false;
        l3DownSinceMs = null;
        if (engaged) release({ immediate: true });
      }
    };

    const onMessage = (event: MessageEvent) => {
      if (!isTrustedMagnifierOrigin(event.origin, window.location.href)) return;
      const msg = parseMagnifierToggleMessage(event.data);
      if (!msg) return;
      const pointOpts = {
        ...(msg.x !== undefined ? { x: msg.x } : { x: lx }),
        ...(msg.y !== undefined ? { y: msg.y } : { y: ly }),
        source: "message" as const,
      };
      if (msg.open === true) {
        engage({ ...pointOpts, toggle: true });
      } else if (msg.open === false) {
        release();
      } else {
        toggle(pointOpts);
      }
    };

    function isBoardIframeHandlingGamepad(): boolean {
      const currentPathname = routePathnameRef.current || window.location.pathname;
      if (currentPathname !== "/galaxy" && currentPathname !== "/galaxy/") return false;
      return document.querySelector("iframe[data-galaxy-board-frame]") !== null;
    }

    function stopGamepadLoop(): void {
      if (gamepadRafId) {
        window.cancelAnimationFrame(gamepadRafId);
        gamepadRafId = 0;
      }
      l3DownSinceMs = null;
      lastPadFrameMs = 0;
      if (l3Engaged) {
        l3Engaged = false;
        release();
      }
    }

    function pollGamepadFrame(ts: number): void {
      gamepadRafId = 0;
      if (isBoardIframeHandlingGamepad()) {
        stopGamepadLoop();
        return;
      }
      const pads =
        typeof navigator !== "undefined" && typeof navigator.getGamepads === "function"
          ? navigator.getGamepads()
          : null;

      if (!hasConnectedGamepad(pads)) {
        stopGamepadLoop();
        return;
      }

      const t = Number.isFinite(ts) ? ts : nowMs();
      const dtSec =
        lastPadFrameMs > 0 ? Math.min(0.05, Math.max(0, (t - lastPadFrameMs) / 1000)) : 0;
      lastPadFrameMs = t;

      let anyL3 = false;
      let stickX = 0;
      let stickY = 0;
      if (pads) {
        for (let i = 0; i < pads.length; i += 1) {
          const pad = pads[i];
          if (!pad || !pad.connected) continue;
          if (isGamepadL3Pressed(pad)) {
            anyL3 = true;
            const ax = pad.axes[0] ?? 0;
            const ay = pad.axes[1] ?? 0;
            if (Math.hypot(ax, ay) >= MAGNIFIER_STICK_DEADZONE) {
              stickX = ax;
              stickY = ay;
            }
            break;
          }
        }
      }

      if (anyL3) {
        if (l3DownSinceMs === null) {
          l3DownSinceMs = t;
        } else if (!l3Engaged && t - l3DownSinceMs >= MAGNIFIER_HOLD_THRESHOLD_MS) {
          l3Engaged = true;
          engage({ source: "gamepad-l3", x: lx, y: ly });
        }

        if (l3Engaged && dtSec > 0 && (stickX !== 0 || stickY !== 0)) {
          const rawDx = stickX * MAGNIFIER_STICK_BASE_SPEED_PX_PER_SEC * dtSec;
          const rawDy = stickY * MAGNIFIER_STICK_BASE_SPEED_PX_PER_SEC * dtSec;
          const next = applyDampenedPointerDelta({ x: lx, y: ly }, rawDx, rawDy, true, {
            width: window.innerWidth || 1280,
            height: window.innerHeight || 800,
          });
          setPoint(next.x, next.y);
        }
      } else {
        l3DownSinceMs = null;
        if (l3Engaged) {
          l3Engaged = false;
          release();
        }
      }

      gamepadRafId = window.requestAnimationFrame(pollGamepadFrame);
    }

    function maybeStartGamepadLoop(): void {
      if (isBoardIframeHandlingGamepad()) {
        stopGamepadLoop();
        return;
      }
      if (gamepadRafId) return;
      const pads =
        typeof navigator !== "undefined" && typeof navigator.getGamepads === "function"
          ? navigator.getGamepads()
          : null;
      if (hasConnectedGamepad(pads)) {
        lastPadFrameMs = nowMs();
        gamepadRafId = window.requestAnimationFrame(pollGamepadFrame);
      }
    }

    syncGamepadPollingRef.current = maybeStartGamepadLoop;

    const onGamepadConnected = () => {
      maybeStartGamepadLoop();
    };

    const onGamepadDisconnected = () => {
      const pads =
        typeof navigator !== "undefined" && typeof navigator.getGamepads === "function"
          ? navigator.getGamepads()
          : null;
      if (!hasConnectedGamepad(pads)) {
        stopGamepadLoop();
      }
    };

    // Expose lightweight handle for debugging / shell controls.
    const apiHandle: MagnifierWindowHandle = {
      CONSTANTS: MAGNIFIER_CONSTANTS,
      computeLensState,
      computeReleaseState,
      engage,
      release,
      toggle,
      setPoint,
      isEngaged: () => engaged,
      isToggleMode: () => toggleMode,
      isVisible: () => engaged || releasing,
      getCursorSpeedMultiplier: () => getCursorSpeedMultiplier(engaged),
      getPrefs: getMagnifierPrefs,
      setZoom: (zoom) => {
        const next = setMagnifierZoom(zoom);
        if (engaged) paintState(computeLensState(nowMs() - engageStartMs));
        return next;
      },
      setMaxWidth: (maxWidth) => {
        const next = setMagnifierMaxWidth(maxWidth);
        if (engaged) paintState(computeLensState(nowMs() - engageStartMs));
        return next;
      },
      stepZoom: (dir) => {
        const next = stepMagnifierZoom(dir);
        if (engaged) paintState(computeLensState(nowMs() - engageStartMs));
        return next;
      },
      stepMaxWidth: (dir) => {
        const next = stepMagnifierMaxWidth(dir);
        if (engaged) paintState(computeLensState(nowMs() - engageStartMs));
        return next;
      },
      resetPrefs: () => {
        const next = resetMagnifierPrefs();
        if (engaged) paintState(computeLensState(nowMs() - engageStartMs));
        return next;
      },
    };
    window.GalaxyMagnifier = apiHandle;

    window.addEventListener("mousemove", onMouseMove, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("message", onMessage);
    window.addEventListener("gamepadconnected", onGamepadConnected);
    window.addEventListener("gamepaddisconnected", onGamepadDisconnected);
    document.addEventListener("visibilitychange", onVisibilityChange);

    // Check if a gamepad is already connected on mount (starts zero polling if none).
    maybeStartGamepadLoop();

    return () => {
      window.removeEventListener("mousemove", onMouseMove, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("gamepadconnected", onGamepadConnected);
      window.removeEventListener("gamepaddisconnected", onGamepadDisconnected);
      document.removeEventListener("visibilitychange", onVisibilityChange);

      cancelAltHold();
      setDeckLensHeld(false);
      stopGamepadLoop();
      syncGamepadPollingRef.current = null;
      if (animRafId) {
        window.cancelAnimationFrame(animRafId);
        animRafId = 0;
      }
      clearMirror();
      document.documentElement.classList.remove("ge-magnifier-on");
      if (window.GalaxyMagnifier === apiHandle) {
        delete window.GalaxyMagnifier;
      }
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- switches gamepad L3 polling ownership whenever navigation enters or leaves /galaxy
  useEffect(() => {
    routePathnameRef.current = routePathname;
    syncGamepadPollingRef.current?.();
  }, [routePathname]);

  return (
    <>
      <div
        {...{ [DEFS_DATA_ATTR]: "" }}
        aria-hidden="true"
        style={{
          position: "fixed",
          left: 0,
          top: 0,
          width: 0,
          height: 0,
          overflow: "hidden",
          pointerEvents: "none",
        }}
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" aria-hidden="true">
          <defs>
            <filter
              id={SVG_FILTER_ID}
              x="-12%"
              y="-12%"
              width="124%"
              height="124%"
              colorInterpolationFilters="sRGB"
            >
              <feImage
                ref={warpImgRef}
                x="0%"
                y="0%"
                width="100%"
                height="100%"
                preserveAspectRatio="none"
                result="warpMap"
              />
              <feDisplacementMap
                ref={warpDispRef}
                in="SourceGraphic"
                in2="warpMap"
                scale="36"
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </filter>
          </defs>
        </svg>
      </div>

      <div
        ref={rootRef}
        {...{ [ROOT_DATA_ATTR]: "" }}
        aria-hidden="true"
        hidden
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 10058,
          pointerEvents: "none",
          overflow: "hidden",
          contain: "layout style",
        }}
      >
        {/* Outer gravitational refraction halo */}
        <div
          ref={warpRef}
          style={{
            position: "fixed",
            left: 0,
            top: 0,
            borderRadius: "50%",
            pointerEvents: "none",
            willChange: "transform, width, height, opacity",
            backdropFilter: `url(#${SVG_FILTER_ID}) saturate(1.06) contrast(1.03)`,
            WebkitBackdropFilter: `url(#${SVG_FILTER_ID}) saturate(1.06) contrast(1.03)`,
            maskImage:
              "radial-gradient(ellipse closest-side, transparent 0%, transparent 56%, rgba(0, 0, 0, .92) 72%, rgba(0, 0, 0, .62) 86%, transparent 100%)",
            WebkitMaskImage:
              "radial-gradient(ellipse closest-side, transparent 0%, transparent 56%, rgba(0, 0, 0, .92) 72%, rgba(0, 0, 0, .62) 86%, transparent 100%)",
          }}
        />

        {/* Vector-crisp feathered reading core (Shadow DOM mirror for same-origin shell UI) */}
        <div
          ref={coreRef}
          style={{
            position: "fixed",
            left: 0,
            top: 0,
            borderRadius: "50%",
            overflow: "hidden",
            pointerEvents: "none",
            willChange: "transform, width, height, opacity",
            background: "var(--background, #07090d)",
            maskImage:
              "radial-gradient(ellipse closest-side, #000 0%, #000 75%, rgba(0, 0, 0, .9) 85%, rgba(0, 0, 0, .38) 93%, transparent 100%)",
            WebkitMaskImage:
              "radial-gradient(ellipse closest-side, #000 0%, #000 75%, rgba(0, 0, 0, .9) 85%, rgba(0, 0, 0, .38) 93%, transparent 100%)",
          }}
        >
          <div
            ref={mirrorHostRef}
            style={{ width: "100%", height: "100%", pointerEvents: "none" }}
          />
        </div>

        {/* Edge-only obsidian & subtle brass-gold gravitational dispersion caustic (zero solid ring) */}
        <div
          ref={causticRef}
          style={{
            position: "fixed",
            left: 0,
            top: 0,
            borderRadius: "50%",
            pointerEvents: "none",
            willChange: "transform, width, height, opacity",
            backdropFilter: `url(#${SVG_FILTER_ID})`,
            WebkitBackdropFilter: `url(#${SVG_FILTER_ID})`,
            background:
              "radial-gradient(ellipse closest-side, transparent 0%, transparent 74%, rgba(63, 184, 224, 0.09) 84%, rgba(255, 181, 46, 0.14) 92%, rgba(7, 9, 13, 0.28) 97%, transparent 100%)",
            maskImage:
              "radial-gradient(ellipse closest-side, transparent 0%, transparent 72%, rgba(0, 0, 0, .82) 85%, transparent 100%)",
            WebkitMaskImage:
              "radial-gradient(ellipse closest-side, transparent 0%, transparent 72%, rgba(0, 0, 0, .82) 85%, transparent 100%)",
          }}
        />

        {/* Subtle brass-gold focal-point dot for fine 0.30x reading alignment */}
        <div
          ref={reticleRef}
          style={{
            position: "fixed",
            left: 0,
            top: 0,
            width: 8,
            height: 8,
            borderRadius: "50%",
            pointerEvents: "none",
            willChange: "transform, opacity",
            background:
              "radial-gradient(circle, rgba(255, 181, 46, 0.78) 0%, rgba(255, 181, 46, 0) 72%)",
          }}
        />

        {/* Compact obsidian / brass-gold zoom & cross-origin status readout */}
        <div
          ref={badgeRef}
          style={{
            position: "fixed",
            left: 0,
            top: 0,
            pointerEvents: "none",
            willChange: "transform, opacity",
            padding: "2px 7px",
            borderRadius: 999,
            fontSize: 10,
            lineHeight: "14px",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            letterSpacing: "0.04em",
            color: "#f5d487",
            background: "rgba(7, 9, 13, 0.86)",
            border: "1px solid rgba(255, 181, 46, 0.32)",
            boxShadow: "0 2px 10px rgba(0, 0, 0, 0.45)",
            whiteSpace: "nowrap",
          }}
        />
      </div>
    </>
  );
}
