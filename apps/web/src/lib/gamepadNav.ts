// Gamepad focus navigation for the web client (Steam Deck tile, GE-058). The pad moves a visible
// ring between workspace areas and controls; the trackpad stays a mouse. Synthetic arrow/Escape
// keys drive the app's own list, palette and dialog handlers first; spatial nearest-control
// navigation is the fallback where no handler consumed the key.
import { openCommandPalette } from "../commandPaletteBus";
import { moveWorkspaceFocus, requestWorkspaceFocus } from "./workspaceFocus";

const DEAD = 0.25;
const STICK_REPEAT_FIRST_MS = 400;
const STICK_REPEAT_MS = 130;
const DPAD_REPEAT_FIRST_MS = 400;
const DPAD_REPEAT_MS = 130;
const SCROLL_SPEED = 900;
const DPAD_KEYS = [12, 13, 14, 15] as const;

const FOCUSABLE =
  'button:not(:disabled), a[href], input:not(:disabled):not([type="hidden"]), ' +
  'textarea:not(:disabled), select:not(:disabled), [contenteditable="true"], ' +
  '[tabindex]:not([tabindex="-1"]), [role="button"], [role="menuitem"], [role="option"], ' +
  "[data-sidebar-row]";
// Same boundaries workspaceFocus.ts keeps F6 inside: an open dialog, menu or listbox owns focus.
const BOUNDARY =
  '[role="dialog"], [role="alertdialog"], dialog[open], [aria-modal="true"], [role="menu"], [role="listbox"]';

const STYLE = `
[data-gamepad-focus] {
  outline: 2px solid var(--contrast-ring, #818cf8);
  outline-offset: 2px;
  border-radius: 4px;
}
#gamepad-legend {
  position: fixed;
  right: 12px;
  bottom: 12px;
  z-index: 2147483647;
  max-width: 340px;
  padding: 10px 12px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--background, #000) 88%, transparent);
  color: var(--foreground, #f5f5f5);
  border: 1px solid color-mix(in srgb, var(--foreground, #f5f5f5) 25%, transparent);
  font: 12px/1.5 system-ui, sans-serif;
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 2px 10px;
  pointer-events: none;
}
#gamepad-legend b { grid-column: 1 / -1; font-size: 13px; }
#gamepad-legend i { font-style: normal; font-weight: 600; white-space: nowrap; }
#gamepad-hint {
  position: fixed;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  z-index: 2147483647;
  padding: 6px 14px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--background, #000) 85%, transparent);
  color: var(--foreground, #f5f5f5);
  border: 1px solid color-mix(in srgb, var(--foreground, #f5f5f5) 25%, transparent);
  font: 12px/1.4 system-ui, sans-serif;
  pointer-events: none;
}
`;

function isVisible(el: HTMLElement): boolean {
  if (!el.isConnected || el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  const style = getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return false;
  return Array.from(el.getClientRects()).some((r) => r.width > 0 && r.height > 0);
}

function isEditable(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === "TEXTAREA") return true;
  if (tag !== "INPUT") return false;
  const type = (el as HTMLInputElement).type;
  return (
    type !== "button" &&
    type !== "checkbox" &&
    type !== "radio" &&
    type !== "range" &&
    type !== "submit"
  );
}

function boundaryOf(el: Element | null): HTMLElement | null {
  if (!el) return null;
  const found = el.closest<HTMLElement>(BOUNDARY);
  return found && isVisible(found) ? found : null;
}

function scrollableOf(el: Element | null): HTMLElement | null {
  let node = el instanceof HTMLElement ? el : null;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = getComputedStyle(node);
    if (
      (style.overflowY === "auto" || style.overflowY === "scroll") &&
      node.scrollHeight > node.clientHeight + 2
    )
      return node;
    node = node.parentElement;
  }
  return null;
}

/** Starts controller navigation for this page. Returns the stop function. */
export function startGamepadNav(): () => void {
  if (typeof navigator === "undefined" || !("getGamepads" in navigator)) return () => {};

  const style = document.createElement("style");
  style.textContent = STYLE;
  document.head.appendChild(style);

  let active = false;
  let ringEl: HTMLElement | null = null;
  let legendEl: HTMLElement | null = null;
  let hintEl: HTMLElement | null = null;
  let hintTimer = 0;
  let prevBtns: boolean[] = [];
  let lastTs = 0;
  let raf = 0;
  let disposed = false;
  const heldSince = new Map<number, number>();
  const nextRepeat = new Map<number, number>();

  const setRing = (el: HTMLElement | null) => {
    if (ringEl === el) return;
    ringEl?.removeAttribute("data-gamepad-focus");
    ringEl = el;
    if (el && active) el.setAttribute("data-gamepad-focus", "");
  };

  const focusEl = (el: HTMLElement) => {
    el.focus({ preventScroll: true });
    setRing(el);
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const showHint = () => {
    if (hintEl) return;
    hintEl = document.createElement("div");
    hintEl.id = "gamepad-hint";
    hintEl.textContent = "Controller navigation on. Press Start for the button map";
    document.body.appendChild(hintEl);
    hintTimer = window.setTimeout(() => {
      hintEl?.remove();
      hintEl = null;
    }, 5000);
  };

  const ensureLegend = () => {
    if (legendEl) return;
    legendEl = document.createElement("div");
    legendEl.id = "gamepad-legend";
    legendEl.hidden = true;
    legendEl.setAttribute("role", "note");
    legendEl.innerHTML =
      "<b>Controller</b>" +
      "<i>Left stick / D-pad</i><span>move focus</span>" +
      "<i>Right stick</i><span>scroll</span>" +
      "<i>A</i><span>open / activate</span>" +
      "<i>B</i><span>back / close</span>" +
      "<i>LB / RB</i><span>switch pane</span>" +
      "<i>X</i><span>reply (composer)</span>" +
      "<i>Y</i><span>command palette</span>" +
      "<i>Select</i><span>thread list</span>" +
      "<i>Start</i><span>this map</span>" +
      "<i>Steam+X</i><span>keyboard for typing</span>" +
      "<i>Trackpad</i><span>stays a mouse</span>";
    document.body.appendChild(legendEl);
  };

  const ringActiveElement = () => {
    const current = document.activeElement;
    setRing(current instanceof HTMLElement && current !== document.body ? current : null);
  };

  const setActive = (on: boolean) => {
    if (on === active) return;
    active = on;
    if (on) {
      showHint();
      const current = document.activeElement;
      if (current instanceof HTMLElement && current !== document.body && isVisible(current)) {
        setRing(current);
      } else {
        moveWorkspaceFocus(1);
        ringActiveElement();
      }
    } else {
      setRing(null);
      if (legendEl) legendEl.hidden = true;
    }
  };

  const key = (target: Element | null, k: string): KeyboardEvent => {
    const init = { key: k, code: k, bubbles: true, cancelable: true };
    const ev = new KeyboardEvent("keydown", init);
    const on = target ?? document.activeElement ?? document.body;
    on.dispatchEvent(ev);
    on.dispatchEvent(new KeyboardEvent("keyup", init));
    return ev;
  };

  const candidates = (): HTMLElement[] => {
    const current = document.activeElement;
    const scope =
      boundaryOf(current) ??
      (current instanceof HTMLElement
        ? current.closest<HTMLElement>("[data-workspace-area]")
        : null) ??
      document.body;
    return Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => (el.tabIndex >= 0 || el.isContentEditable) && isVisible(el),
    );
  };

  const spatial = (dirX: number, dirY: number) => {
    const list = candidates();
    if (list.length === 0) return;
    const current = document.activeElement;
    const cur = current instanceof HTMLElement && list.includes(current) ? current : null;
    if (!cur) {
      focusEl(list[0]!);
      return;
    }
    const cr = cur.getBoundingClientRect();
    const cx = cr.left + cr.width / 2;
    const cy = cr.top + cr.height / 2;
    let best: HTMLElement | null = null;
    let bestScore = Infinity;
    for (const el of list) {
      if (el === cur) continue;
      const r = el.getBoundingClientRect();
      const dx = r.left + r.width / 2 - cx;
      const dy = r.top + r.height / 2 - cy;
      if (dirX > 0 && dx <= 4) continue;
      if (dirX < 0 && dx >= -4) continue;
      if (dirY > 0 && dy <= 4) continue;
      if (dirY < 0 && dy >= -4) continue;
      const main = dirX !== 0 ? Math.abs(dx) : Math.abs(dy);
      const cross = dirX !== 0 ? Math.abs(dy) : Math.abs(dx);
      const score = main + cross * 3 + Math.hypot(dx, dy) * 0.05;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    if (best) focusEl(best);
  };

  // Arrow keys first: the sidebar search, command palette, menus and listboxes already navigate
  // themselves. Only when no handler consumed the key and focus did not move, step spatially.
  const arrow = (dirX: number, dirY: number) => {
    const current = document.activeElement;
    const k = dirY < 0 ? "ArrowUp" : dirY > 0 ? "ArrowDown" : dirX < 0 ? "ArrowLeft" : "ArrowRight";
    const ev = key(current, k);
    if (ev.defaultPrevented || document.activeElement !== current) return;
    spatial(dirX, dirY);
  };

  const vertical = (dir: number) => arrow(0, dir);

  const horizontal = (dir: number) => {
    const current = document.activeElement;
    if (isEditable(current)) return; // caret keys belong to the field
    if (boundaryOf(current) || current instanceof HTMLSelectElement) {
      arrow(dir, 0);
      return;
    }
    if (!moveWorkspaceFocus(dir === 1 ? 1 : -1)) arrow(dir, 0);
  };

  const activate = () => {
    const current = document.activeElement;
    if (!(current instanceof HTMLElement) || current === document.body) {
      moveWorkspaceFocus(1);
      ringActiveElement();
      return;
    }
    if (isEditable(current)) {
      current.focus();
      return; // typing happens through the Steam keyboard
    }
    setRing(current);
    current.click();
  };

  const back = () => {
    const current = document.activeElement;
    if (boundaryOf(current)) {
      key(current, "Escape");
      return;
    }
    if (current instanceof HTMLElement && isEditable(current)) {
      current.blur();
      return;
    }
    key(current, "Escape");
  };

  const onButton = (i: number, down: boolean) => {
    if (!down) {
      heldSince.delete(i);
      nextRepeat.delete(i);
      return;
    }
    setActive(true);
    switch (i) {
      case 0:
        activate();
        break; // A
      case 1:
        back();
        break; // B
      case 2:
        requestWorkspaceFocus({ area: "composer" });
        break; // X: reply
      case 3:
        openCommandPalette({});
        break; // Y
      case 4:
        moveWorkspaceFocus(-1);
        break; // LB
      case 5:
        moveWorkspaceFocus(1);
        break; // RB
      case 8: {
        // Reopen a collapsed sidebar before requesting focus so Select works on <=1280x800 defaults.
        const collapsedSidebar = document.querySelector<HTMLElement>(
          '[data-slot="sidebar"][data-state="collapsed"]',
        );
        if (collapsedSidebar) {
          document.querySelector<HTMLElement>('[data-sidebar="trigger"]')?.click();
        }
        requestWorkspaceFocus({ area: "sidebar" });
        break; // Select: thread list
      }
      case 9: // Start: button map
        ensureLegend();
        if (legendEl) legendEl.hidden = !legendEl.hidden;
        break;
      case 12:
        vertical(-1);
        break;
      case 13:
        vertical(1);
        break;
      case 14:
        horizontal(-1);
        break;
      case 15:
        horizontal(1);
        break;
      default:
        break;
    }
  };

  const pressDirection = (i: number, firstMs: number, repeatMs: number) => {
    const now = performance.now();
    if (!heldSince.has(i)) {
      heldSince.set(i, now);
      nextRepeat.set(i, now + firstMs);
      onButton(i, true);
      return;
    }
    if (now >= (nextRepeat.get(i) ?? 0)) {
      nextRepeat.set(i, now + repeatMs);
      onButton(i, true);
    }
  };

  const releaseDirection = (i: number) => {
    heldSince.delete(i);
    nextRepeat.delete(i);
  };

  const dz = (v: number) => {
    const a = Math.abs(v);
    return a < DEAD ? 0 : Math.sign(v) * ((a - DEAD) / (1 - DEAD));
  };

  const scrollByStick = (ry: number, dt: number) => {
    const current = document.activeElement;
    const scroller =
      scrollableOf(current) ??
      document.querySelector<HTMLElement>(".messages-timeline-scroll") ??
      document.scrollingElement;
    if (scroller) scroller.scrollTop += ry * SCROLL_SPEED * dt;
  };

  const frame = (ts: number) => {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    if (document.hidden) {
      lastTs = ts;
      return;
    }
    let pads: (Gamepad | null)[] = [];
    try {
      pads = Array.from(navigator.getGamepads());
    } catch {
      pads = [];
    }
    // Steam Input exposes its emulated pad with the standard mapping. The Deck's raw
    // controller can also enumerate (non-standard, grabbed by Steam); it must not win.
    const pad =
      pads.find((p) => p && p.connected && p.mapping === "standard") ??
      pads.find((p) => p && p.connected) ??
      null;
    if (!pad) {
      lastTs = ts;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (ts - (lastTs || ts)) / 1000));
    lastTs = ts;

    const lx = dz(pad.axes[0] ?? 0);
    const ly = dz(pad.axes[1] ?? 0);
    const ry = dz(pad.axes[3] ?? 0);
    const anyInput = lx !== 0 || ly !== 0 || ry !== 0 || pad.buttons.some((b) => b.pressed);
    if (anyInput) setActive(true);
    if (!active) return;

    // Left stick steps focus like the D-pad, with hold-to-repeat.
    const stickDir =
      Math.abs(ly) >= Math.abs(lx)
        ? ly < -0.5
          ? 12
          : ly > 0.5
            ? 13
            : 0
        : lx < -0.5
          ? 14
          : lx > 0.5
            ? 15
            : 0;
    for (const i of DPAD_KEYS) {
      if (i === stickDir) continue;
      // A physical D-pad button keeps its own hold; only the stick's claim is dropped.
      if (!pad.buttons[i]?.pressed) releaseDirection(i);
    }
    if (stickDir !== 0) pressDirection(stickDir, STICK_REPEAT_FIRST_MS, STICK_REPEAT_MS);
    if (Math.abs(ry) > 0.05) scrollByStick(ry, dt);

    pad.buttons.forEach((b, idx) => {
      const was = prevBtns[idx] ?? false;
      if (b.pressed && !was) {
        if (idx >= 12 && idx <= 15) pressDirection(idx, DPAD_REPEAT_FIRST_MS, DPAD_REPEAT_MS);
        else onButton(idx, true);
      } else if (!b.pressed && was) {
        onButton(idx, false);
      } else if (b.pressed && was && idx >= 12 && idx <= 15) {
        pressDirection(idx, DPAD_REPEAT_FIRST_MS, DPAD_REPEAT_MS);
      }
    });
    prevBtns = pad.buttons.map((b) => b.pressed);
  };

  // The ring follows focus the app moves itself (arrow handlers, dialog traps, route changes).
  const onFocusIn = (e: FocusEvent) => {
    if (!active) return;
    const target = e.target;
    if (target instanceof HTMLElement && target !== document.body) setRing(target);
  };
  // A real mouse (the trackpad) takes over again; synthetic pad events never trip this.
  const onMouseMove = (e: MouseEvent) => {
    if (e.isTrusted) setActive(false);
  };
  const onPadChange = () => {
    prevBtns = [];
    heldSince.clear();
    nextRepeat.clear();
  };

  document.addEventListener("focusin", onFocusIn);
  window.addEventListener("mousemove", onMouseMove, true);
  window.addEventListener("gamepadconnected", onPadChange);
  window.addEventListener("gamepaddisconnected", onPadChange);
  raf = requestAnimationFrame(frame);

  return () => {
    disposed = true;
    cancelAnimationFrame(raf);
    clearTimeout(hintTimer);
    document.removeEventListener("focusin", onFocusIn);
    window.removeEventListener("mousemove", onMouseMove, true);
    window.removeEventListener("gamepadconnected", onPadChange);
    window.removeEventListener("gamepaddisconnected", onPadChange);
    setRing(null);
    style.remove();
    legendEl?.remove();
    hintEl?.remove();
  };
}
