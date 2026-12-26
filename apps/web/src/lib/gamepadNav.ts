// Mouse-first Steam Deck controls: right trackpad + left stick move the OS cursor (trackpad press = Left
// Click; hold L3 for the magnifier; D-pad Right/R3 = Right Click in Steam Input). Handles right-stick hover scrolling, L1/R1
// tabs, L2/R2 subtabs, and 10 per-tab hotkeys (/galaxy sg-deck-action bridge or T3 shell actions);
// D-pad focus-ring navigation is intentionally absent.
import type { AnyRouter } from "@tanstack/react-router";

import { openCommandPalette } from "../commandPaletteBus";

export const RIGHT_STICK_DEADZONE = 0.2;
export const SCROLL_SPEED_PX_PER_SEC = 900;
export const TRIGGER_PRESS_THRESHOLD = 0.55;
export const TRIGGER_RELEASE_THRESHOLD = 0.28;
export const DECK_BRIDGE_SOURCE = "t3-shell" as const;

export type DeckHotkey = "du" | "dd" | "dl" | "x" | "y" | "select" | "l4" | "l5" | "r4" | "r5";

export type DeckHotkeyAction = `hotkey:${DeckHotkey}`;

export type DeckButtonAlias = "l1" | "r1" | "l2" | "r2" | "b" | "start" | DeckHotkey;

export type DeckBoardMessage =
  | {
      readonly type: "sg-deck-action";
      readonly action:
        | "tab-prev"
        | "tab-next"
        | "subtab-prev"
        | "subtab-next"
        | "back"
        | "legend-toggle"
        | DeckHotkeyAction;
      readonly button: DeckButtonAlias;
      readonly source: typeof DECK_BRIDGE_SOURCE;
      readonly seq: number;
    }
  | {
      readonly type: "sg-deck-action";
      readonly action: "scroll";
      readonly source: typeof DECK_BRIDGE_SOURCE;
      readonly seq: number;
      readonly dx: number;
      readonly dy: number;
    }
  | {
      readonly type: "sg-deck-action";
      readonly action: "deck-mode";
      readonly source: typeof DECK_BRIDGE_SOURCE;
      readonly seq: number;
      readonly enabled: boolean;
      readonly exclusiveBridge: boolean;
    };

export interface DeckBoardStateMessage {
  readonly type: "sg-deck-state";
  readonly activeTab: string;
  readonly legendVisible: boolean;
  readonly inlineBadges: boolean;
}

export type DeckInputAction =
  | { readonly kind: "tab"; readonly dir: -1 | 1 }
  | { readonly kind: "subtab"; readonly dir: -1 | 1 }
  | { readonly kind: "hotkey"; readonly key: DeckHotkey }
  | { readonly kind: "back" }
  | { readonly kind: "legend-toggle" };

export type DeckShellAction =
  | "toggle-sidebar"
  | "toggle-right-panel"
  | "toggle-terminal"
  | "command-palette"
  | "open-galaxy"
  | "new-thread"
  | "toggle-settings"
  | "navigate-back";

/** Standard-mapping + evdev Gamepad button indices for the 10 per-tab hotkeys. */
export const DECK_GAMEPAD_HOTKEY_BY_BUTTON: Readonly<Record<number, DeckHotkey>> = {
  2: "x",
  3: "y",
  8: "select",
  12: "du",
  13: "dd",
  14: "dl",
  17: "l4",
  18: "l5",
  19: "r4",
  20: "r5",
};

/** Keyboard codes emitted by the Steam Input VDF (L4-R5 grips plus optional OSK-safe F17-F24). */
export const DECK_KEYBOARD_ACTION_BY_CODE: Readonly<Record<string, DeckInputAction>> = {
  F13: { kind: "hotkey", key: "l4" },
  F14: { kind: "hotkey", key: "l5" },
  F15: { kind: "hotkey", key: "r4" },
  F16: { kind: "hotkey", key: "r5" },
  F17: { kind: "tab", dir: -1 },
  F18: { kind: "tab", dir: 1 },
  F19: { kind: "subtab", dir: -1 },
  F20: { kind: "subtab", dir: 1 },
  F21: { kind: "hotkey", key: "du" },
  F22: { kind: "hotkey", key: "dd" },
  F23: { kind: "hotkey", key: "dl" },
  F24: { kind: "hotkey", key: "select" },
};

const POLL_BUTTON_INDICES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14, 17, 18, 19, 20] as const;

export function resolveGamepadButtonAction(buttonIndex: number): DeckInputAction | null {
  switch (buttonIndex) {
    case 1:
      return { kind: "back" };
    case 4:
      return { kind: "tab", dir: -1 };
    case 5:
      return { kind: "tab", dir: 1 };
    case 6:
      return { kind: "subtab", dir: -1 };
    case 7:
      return { kind: "subtab", dir: 1 };
    case 9:
      return { kind: "legend-toggle" };
    default: {
      const key = DECK_GAMEPAD_HOTKEY_BY_BUTTON[buttonIndex];
      return key ? { kind: "hotkey", key } : null;
    }
  }
}

/** Matches F13-F24 by `code` first because Linux XKB maps FK13-FK18 to XF86 keysyms in `key`. */
export function resolveDeckKeyboardAction(event: {
  readonly code?: string;
  readonly key?: string;
  readonly altKey?: boolean;
  readonly shiftKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
}): DeckInputAction | null {
  if (event.code && event.code in DECK_KEYBOARD_ACTION_BY_CODE) {
    return DECK_KEYBOARD_ACTION_BY_CODE[event.code] ?? null;
  }
  if (event.key && event.key in DECK_KEYBOARD_ACTION_BY_CODE) {
    return DECK_KEYBOARD_ACTION_BY_CODE[event.key] ?? null;
  }
  if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey) {
    const code = event.code ?? "";
    const key = (event.key ?? "").toLowerCase();
    if (code === "KeyX" || key === "x") return { kind: "hotkey", key: "x" };
    if (code === "KeyY" || key === "y") return { kind: "hotkey", key: "y" };
  }
  return null;
}

export function applyStickDeadzone(value: number, deadzone = RIGHT_STICK_DEADZONE): number {
  const magnitude = Math.abs(value);
  if (magnitude < deadzone) return 0;
  return Math.sign(value) * ((magnitude - deadzone) / (1 - deadzone));
}

/** Computes right-stick scroll delta from standard axes [2, 3]; left stick [0, 1] is OS mouse. */
export function computeRightStickScrollDelta(
  axes: readonly number[],
  dtSeconds: number,
  speed = SCROLL_SPEED_PX_PER_SEC,
): { readonly dx: number; readonly dy: number } {
  const rx = applyStickDeadzone(axes[2] ?? 0);
  const ry = applyStickDeadzone(axes[3] ?? 0);
  return {
    dx: rx * speed * dtSeconds,
    dy: ry * speed * dtSeconds,
  };
}

/** Analog trigger press detection with hysteresis so L2/R2 never double-fire around threshold. */
export function isTriggerButtonPressed(
  button: { readonly pressed: boolean; readonly value: number } | undefined,
  wasPressed: boolean,
): boolean {
  if (!button) return false;
  if (button.value > 0) {
    return wasPressed
      ? button.value > TRIGGER_RELEASE_THRESHOLD
      : button.value >= TRIGGER_PRESS_THRESHOLD;
  }
  return button.pressed;
}

/** Steam Input exposes its emulated pad as "standard"; prefer it over the raw Deck HID device. */
export function selectPreferredGamepad<
  T extends { readonly connected: boolean; readonly mapping: string },
>(pads: readonly (T | null | undefined)[]): T | null {
  return (
    pads.find((pad): pad is T => Boolean(pad && pad.connected && pad.mapping === "standard")) ??
    pads.find((pad): pad is T => Boolean(pad && pad.connected)) ??
    null
  );
}

export function toGalaxyBoardMessage(action: DeckInputAction, seq: number): DeckBoardMessage {
  switch (action.kind) {
    case "tab":
      return {
        type: "sg-deck-action",
        action: action.dir === -1 ? "tab-prev" : "tab-next",
        button: action.dir === -1 ? "l1" : "r1",
        source: DECK_BRIDGE_SOURCE,
        seq,
      };
    case "subtab":
      return {
        type: "sg-deck-action",
        action: action.dir === -1 ? "subtab-prev" : "subtab-next",
        button: action.dir === -1 ? "l2" : "r2",
        source: DECK_BRIDGE_SOURCE,
        seq,
      };
    case "back":
      return {
        type: "sg-deck-action",
        action: "back",
        button: "b",
        source: DECK_BRIDGE_SOURCE,
        seq,
      };
    case "legend-toggle":
      return {
        type: "sg-deck-action",
        action: "legend-toggle",
        button: "start",
        source: DECK_BRIDGE_SOURCE,
        seq,
      };
    case "hotkey":
      return {
        type: "sg-deck-action",
        action: `hotkey:${action.key}`,
        button: action.key,
        source: DECK_BRIDGE_SOURCE,
        seq,
      };
  }
}

export function isDeckBoardStateMessage(data: unknown): data is DeckBoardStateMessage {
  if (!data || typeof data !== "object") return false;
  const record = data as Record<string, unknown>;
  return (
    record.type === "sg-deck-state" &&
    typeof record.activeTab === "string" &&
    typeof record.legendVisible === "boolean" &&
    typeof record.inlineBadges === "boolean"
  );
}

export function resolveNonGalaxyHotkeyAction(key: DeckHotkey): DeckShellAction {
  switch (key) {
    case "select":
    case "l4":
      return "toggle-sidebar";
    case "x":
    case "r4":
      return "toggle-right-panel";
    case "dd":
      return "toggle-terminal";
    case "y":
      return "command-palette";
    case "du":
      return "open-galaxy";
    case "l5":
      return "new-thread";
    case "r5":
      return "toggle-settings";
    case "dl":
      return "navigate-back";
  }
}

export function isSettingsPathname(pathname: string): boolean {
  return pathname === "/settings" || pathname.startsWith("/settings/");
}

export function isGalaxyPathname(pathname: string): boolean {
  return pathname === "/galaxy" || pathname === "/galaxy/";
}

export function nextMajorShellView(pathname: string, dir: -1 | 1, lastChatHref: string): string {
  const chatTarget = lastChatHref.trim().length > 0 ? lastChatHref : "/";
  const views = [chatTarget, "/pull-requests", "/settings/general", "/galaxy"] as const;
  let current = 0;
  if (pathname === "/pull-requests") current = 1;
  else if (isSettingsPathname(pathname)) current = 2;
  else if (isGalaxyPathname(pathname)) current = 3;
  return views[(current + dir + views.length) % views.length]!;
}

export function resolvePostMessageOrigin(iframeSrc: string, currentHref: string): string {
  if (!iframeSrc) return "*";
  try {
    const origin = new URL(iframeSrc, currentHref).origin;
    return origin && origin !== "null" ? origin : "*";
  } catch {
    return "*";
  }
}

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected || el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  const style = getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return false;
  return Array.from(el.getClientRects()).some((rect) => rect.width > 0 && rect.height > 0);
}

function isScrollableOverflow(overflow: string): boolean {
  return overflow === "auto" || overflow === "scroll" || overflow === "overlay";
}

function findScrollableForAxis(el: Element | null, axis: "x" | "y"): HTMLElement | null {
  let node = el instanceof HTMLElement ? el : null;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = getComputedStyle(node);
    if (
      axis === "y" &&
      isScrollableOverflow(style.overflowY) &&
      node.scrollHeight > node.clientHeight + 1
    ) {
      return node;
    }
    if (
      axis === "x" &&
      isScrollableOverflow(style.overflowX) &&
      node.scrollWidth > node.clientWidth + 1
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function findGalaxyBoardFrame(doc: Document): HTMLIFrameElement | null {
  const frame =
    doc.querySelector<HTMLIFrameElement>("iframe[data-galaxy-board-frame]") ??
    doc.querySelector<HTMLIFrameElement>('iframe[title="Galaxy"]');
  return frame && isElementVisible(frame) ? frame : null;
}

function postToGalaxyBoard(iframe: HTMLIFrameElement, message: DeckBoardMessage): boolean {
  const targetWindow = iframe.contentWindow;
  if (!targetWindow) return false;
  const targetOrigin = resolvePostMessageOrigin(iframe.src, window.location.href);
  targetWindow.postMessage(message, targetOrigin);
  return true;
}

function cycleControls(
  controls: readonly HTMLElement[],
  isActive: (el: HTMLElement) => boolean,
  dir: -1 | 1,
): boolean {
  const visible = controls.filter(
    (el) => isElementVisible(el) && !el.matches(":disabled, [aria-disabled='true']"),
  );
  if (visible.length <= 1) return false;
  const activeIndex = visible.findIndex(isActive);
  const nextIndex =
    activeIndex === -1
      ? dir === 1
        ? 0
        : visible.length - 1
      : (activeIndex + dir + visible.length) % visible.length;
  visible[nextIndex]?.click();
  return true;
}

function clickFirstVisible(selectors: readonly string[]): boolean {
  for (const selector of selectors) {
    const candidates = document.querySelectorAll<HTMLElement>(selector);
    for (const candidate of candidates) {
      if (isElementVisible(candidate) && !candidate.matches(":disabled, [aria-disabled='true']")) {
        candidate.click();
        return true;
      }
    }
  }
  return false;
}

export interface StartGamepadNavOptions {
  readonly router?: AnyRouter;
  readonly onBoardState?: (state: DeckBoardStateMessage) => void;
}

/** Starts mouse-first Steam Deck controller support for this window. Returns the stop function. */
export function startGamepadNav(options: StartGamepadNavOptions = {}): () => void {
  const router = options.router;
  const hasGamepadApi = typeof navigator !== "undefined" && "getGamepads" in navigator;

  let disposed = false;
  let raf = 0;
  let lastTs = 0;
  let nextSeq = 1;
  const prevPressed = new Map<number, boolean>();

  let hasCursor = false;
  let cursorX = 0;
  let cursorY = 0;
  let pointerOverGalaxyFrame = false;
  let bridgeActivatedForFrame: HTMLIFrameElement | null = null;

  const takeSeq = (): number => nextSeq++;

  const currentPathname = (): string => {
    if (router) return router.state.location.pathname;
    if (window.location.hash.startsWith("#/")) {
      return window.location.hash.slice(1).split("?")[0] ?? "/";
    }
    return window.location.pathname;
  };

  let lastChatHref = "/";
  const recordChatHref = () => {
    if (!router) return;
    const { pathname, href } = router.state.location;
    if (
      !isGalaxyPathname(pathname) &&
      !isSettingsPathname(pathname) &&
      pathname !== "/pull-requests" &&
      pathname !== "/usage"
    ) {
      lastChatHref = href;
    }
  };
  recordChatHref();
  const stopRouterSub = router ? router.subscribe("onResolved", recordChatHref) : undefined;

  const isGalaxyActive = (): boolean =>
    isGalaxyPathname(currentPathname()) || findGalaxyBoardFrame(document) !== null;

  const ensureExclusiveBridge = (iframe: HTMLIFrameElement) => {
    if (bridgeActivatedForFrame === iframe) return;
    bridgeActivatedForFrame = iframe;
    postToGalaxyBoard(iframe, {
      type: "sg-deck-action",
      action: "deck-mode",
      source: DECK_BRIDGE_SOURCE,
      seq: takeSeq(),
      enabled: true,
      exclusiveBridge: true,
    });
  };

  const navigateToHref = (href: string) => {
    if (!router) return;
    void router.navigate({ href });
  };

  const cycleSubtabs = (dir: -1 | 1): boolean => {
    if (isSettingsPathname(currentPathname())) {
      return cycleControls(
        Array.from(document.querySelectorAll<HTMLElement>("[data-settings-section]")),
        (el) => el.getAttribute("aria-current") === "page",
        dir,
      );
    }
    const rightPanelTabs = Array.from(
      document.querySelectorAll<HTMLElement>('[data-right-panel-tab-list] [role="tab"]'),
    );
    if (cycleControls(rightPanelTabs, (el) => el.getAttribute("aria-selected") === "true", dir)) {
      return true;
    }
    const tablists = Array.from(document.querySelectorAll<HTMLElement>('[role="tablist"]')).filter(
      isElementVisible,
    );
    for (const tablist of tablists) {
      const tabs = Array.from(tablist.querySelectorAll<HTMLElement>('[role="tab"]'));
      if (cycleControls(tabs, (el) => el.getAttribute("aria-selected") === "true", dir)) {
        return true;
      }
    }
    return false;
  };

  const runNonGalaxyShellAction = (action: DeckShellAction) => {
    switch (action) {
      case "toggle-sidebar":
        clickFirstVisible([
          '[data-small-screen-panel-toggle="sidebar"]',
          '[data-sidebar="trigger"]',
        ]);
        break;
      case "toggle-right-panel":
        clickFirstVisible([
          '[data-small-screen-panel-toggle="rightPanel"]',
          "[data-right-panel-toggle]",
        ]);
        break;
      case "toggle-terminal":
        clickFirstVisible([
          '[data-small-screen-panel-toggle="terminal"]',
          "[data-terminal-toggle]",
        ]);
        break;
      case "command-palette":
        openCommandPalette({});
        break;
      case "open-galaxy":
        navigateToHref("/galaxy");
        break;
      case "new-thread":
        openCommandPalette({ open: "new-thread-in" });
        break;
      case "toggle-settings":
        navigateToHref(isSettingsPathname(currentPathname()) ? lastChatHref : "/settings/general");
        break;
      case "navigate-back":
        if (isSettingsPathname(currentPathname()) && router) {
          navigateToHref(lastChatHref);
        } else {
          window.history.back();
        }
        break;
    }
  };

  const dispatchAction = (action: DeckInputAction) => {
    const galaxyFrame = findGalaxyBoardFrame(document);
    if (galaxyFrame && isGalaxyActive()) {
      ensureExclusiveBridge(galaxyFrame);
      postToGalaxyBoard(galaxyFrame, toGalaxyBoardMessage(action, takeSeq()));
      return;
    }
    if (action.kind === "tab") {
      if (router) {
        navigateToHref(nextMajorShellView(currentPathname(), action.dir, lastChatHref));
      } else {
        cycleSubtabs(action.dir);
      }
      return;
    }
    if (action.kind === "subtab") {
      cycleSubtabs(action.dir);
      return;
    }
    if (action.kind === "back" || action.kind === "legend-toggle") {
      return;
    }
    runNonGalaxyShellAction(resolveNonGalaxyHotkeyAction(action.key));
  };

  const scrollByRightStick = (dx: number, dy: number) => {
    const galaxyFrame = findGalaxyBoardFrame(document);
    const hovered =
      hasCursor && typeof document.elementFromPoint === "function"
        ? document.elementFromPoint(cursorX, cursorY)
        : null;
    const hoveringGalaxy =
      galaxyFrame !== null &&
      (pointerOverGalaxyFrame ||
        hovered === galaxyFrame ||
        (!hasCursor &&
          isGalaxyActive() &&
          findScrollableForAxis(document.activeElement, "y") === null &&
          findScrollableForAxis(document.activeElement, "x") === null));
    if (hoveringGalaxy && galaxyFrame) {
      ensureExclusiveBridge(galaxyFrame);
      postToGalaxyBoard(galaxyFrame, {
        type: "sg-deck-action",
        action: "scroll",
        source: DECK_BRIDGE_SOURCE,
        seq: takeSeq(),
        dx,
        dy,
      });
      return;
    }

    const fallback =
      document.querySelector<HTMLElement>(".messages-timeline-scroll") ??
      (document.scrollingElement instanceof HTMLElement ? document.scrollingElement : null);

    if (dy !== 0) {
      const verticalTarget =
        findScrollableForAxis(hovered, "y") ??
        findScrollableForAxis(document.activeElement, "y") ??
        fallback;
      if (verticalTarget) verticalTarget.scrollTop += dy;
    }
    if (dx !== 0) {
      const horizontalTarget =
        findScrollableForAxis(hovered, "x") ??
        findScrollableForAxis(document.activeElement, "x") ??
        fallback;
      if (horizontalTarget) horizontalTarget.scrollLeft += dx;
    }
  };

  const onDeckKeyDown = (event: KeyboardEvent) => {
    if (event.repeat || event.isComposing) return;
    const action = resolveDeckKeyboardAction(event);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    dispatchAction(action);
  };

  const onWindowPointerMove = (event: MouseEvent) => {
    hasCursor = true;
    cursorX = event.clientX;
    cursorY = event.clientY;
    pointerOverGalaxyFrame = false;
  };

  const onWindowMessage = (event: MessageEvent) => {
    if (!options.onBoardState) return;
    const galaxyFrame = findGalaxyBoardFrame(document);
    if (galaxyFrame && event.source !== galaxyFrame.contentWindow) return;
    if (isDeckBoardStateMessage(event.data)) {
      options.onBoardState(event.data);
    }
  };

  // Same-origin Galaxy iframe listener bridge: captures rear grips (F13-F16) when focus is
  // inside the iframe and tracks pointer hover inside the board without cross-origin errors.
  let attachedFrame: HTMLIFrameElement | null = null;
  let detachFrameListeners: (() => void) | null = null;

  const syncGalaxyFrameListeners = () => {
    const frame = findGalaxyBoardFrame(document);
    if (frame === attachedFrame) return;
    detachFrameListeners?.();
    detachFrameListeners = null;
    attachedFrame = frame;
    bridgeActivatedForFrame = null;
    if (!frame) {
      pointerOverGalaxyFrame = false;
      return;
    }
    const attachToContentWindow = () => {
      bridgeActivatedForFrame = null;
      try {
        const frameWin = frame.contentWindow;
        if (!frameWin) return;
        const onFrameMove = (event: MouseEvent) => {
          const rect = frame.getBoundingClientRect();
          hasCursor = true;
          cursorX = rect.left + event.clientX;
          cursorY = rect.top + event.clientY;
          pointerOverGalaxyFrame = true;
        };
        const onFrameKeyDown = (event: KeyboardEvent) => onDeckKeyDown(event);
        frameWin.addEventListener("mousemove", onFrameMove, true);
        frameWin.addEventListener("pointermove", onFrameMove, true);
        frameWin.addEventListener("keydown", onFrameKeyDown, true);
        const prevDetach = detachFrameListeners;
        detachFrameListeners = () => {
          prevDetach?.();
          try {
            frameWin.removeEventListener("mousemove", onFrameMove, true);
            frameWin.removeEventListener("pointermove", onFrameMove, true);
            frameWin.removeEventListener("keydown", onFrameKeyDown, true);
          } catch {
            // Frame navigated or became inaccessible during teardown.
          }
        };
      } catch {
        // Cross-origin iframe: postMessage still works; pointer position falls back to elementFromPoint.
      }
    };
    const onLoad = () => attachToContentWindow();
    frame.addEventListener("load", onLoad);
    detachFrameListeners = () => frame.removeEventListener("load", onLoad);
    attachToContentWindow();
  };

  const frame = (ts: number) => {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    if (document.hidden) {
      lastTs = ts;
      return;
    }
    syncGalaxyFrameListeners();
    if (!hasGamepadApi) {
      lastTs = ts;
      return;
    }
    let pads: (Gamepad | null)[] = [];
    try {
      pads = Array.from(navigator.getGamepads());
    } catch {
      pads = [];
    }
    const pad = selectPreferredGamepad(pads);
    if (!pad) {
      lastTs = ts;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (ts - (lastTs || ts)) / 1000));
    lastTs = ts;

    const { dx, dy } = computeRightStickScrollDelta(pad.axes, dt);
    if (dx !== 0 || dy !== 0) {
      scrollByRightStick(dx, dy);
    }

    for (const index of POLL_BUTTON_INDICES) {
      const button = pad.buttons[index];
      const wasPressed = prevPressed.get(index) ?? false;
      const isPressed =
        index === 6 || index === 7
          ? isTriggerButtonPressed(button, wasPressed)
          : Boolean(button?.pressed);
      if (isPressed && !wasPressed) {
        const action = resolveGamepadButtonAction(index);
        if (action) dispatchAction(action);
      }
      prevPressed.set(index, isPressed);
    }
  };

  const onPadChange = () => {
    prevPressed.clear();
  };

  window.addEventListener("mousemove", onWindowPointerMove, true);
  window.addEventListener("pointermove", onWindowPointerMove, true);
  window.addEventListener("keydown", onDeckKeyDown, true);
  window.addEventListener("message", onWindowMessage);
  window.addEventListener("gamepadconnected", onPadChange);
  window.addEventListener("gamepaddisconnected", onPadChange);
  syncGalaxyFrameListeners();
  raf = requestAnimationFrame(frame);

  return () => {
    disposed = true;
    cancelAnimationFrame(raf);
    stopRouterSub?.();
    detachFrameListeners?.();
    window.removeEventListener("mousemove", onWindowPointerMove, true);
    window.removeEventListener("pointermove", onWindowPointerMove, true);
    window.removeEventListener("keydown", onDeckKeyDown, true);
    window.removeEventListener("message", onWindowMessage);
    window.removeEventListener("gamepadconnected", onPadChange);
    window.removeEventListener("gamepaddisconnected", onPadChange);
  };
}
