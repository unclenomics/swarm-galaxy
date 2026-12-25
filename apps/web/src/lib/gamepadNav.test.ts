import { describe, expect, it } from "vite-plus/test";

import {
  applyStickDeadzone,
  computeRightStickScrollDelta,
  DECK_BRIDGE_SOURCE,
  isDeckBoardStateMessage,
  isTriggerButtonPressed,
  nextMajorShellView,
  resolveDeckKeyboardAction,
  resolveGamepadButtonAction,
  resolveNonGalaxyHotkeyAction,
  resolvePostMessageOrigin,
  selectPreferredGamepad,
  toGalaxyBoardMessage,
  type DeckHotkey,
} from "./gamepadNav";

describe("gamepadNav mouse-first controls (unit)", () => {
  it("maps L1/R1 to major tabs, L2/R2 to subtabs, B/Start, and 10 hotkeys without D-pad focus nav", () => {
    expect(resolveGamepadButtonAction(4)).toEqual({ kind: "tab", dir: -1 });
    expect(resolveGamepadButtonAction(5)).toEqual({ kind: "tab", dir: 1 });
    expect(resolveGamepadButtonAction(6)).toEqual({ kind: "subtab", dir: -1 });
    expect(resolveGamepadButtonAction(7)).toEqual({ kind: "subtab", dir: 1 });
    expect(resolveGamepadButtonAction(1)).toEqual({ kind: "back" });
    expect(resolveGamepadButtonAction(9)).toEqual({ kind: "legend-toggle" });

    expect(resolveGamepadButtonAction(12)).toEqual({ kind: "hotkey", key: "du" });
    expect(resolveGamepadButtonAction(13)).toEqual({ kind: "hotkey", key: "dd" });
    expect(resolveGamepadButtonAction(14)).toEqual({ kind: "hotkey", key: "dl" });
    expect(resolveGamepadButtonAction(2)).toEqual({ kind: "hotkey", key: "x" });
    expect(resolveGamepadButtonAction(3)).toEqual({ kind: "hotkey", key: "y" });
    expect(resolveGamepadButtonAction(8)).toEqual({ kind: "hotkey", key: "select" });
    expect(resolveGamepadButtonAction(17)).toEqual({ kind: "hotkey", key: "l4" });
    expect(resolveGamepadButtonAction(18)).toEqual({ kind: "hotkey", key: "l5" });
    expect(resolveGamepadButtonAction(19)).toEqual({ kind: "hotkey", key: "r4" });
    expect(resolveGamepadButtonAction(20)).toEqual({ kind: "hotkey", key: "r5" });

    // A, L3, R3, and D-pad Right (OS Right Click) are never hijacked for focus nav.
    expect(resolveGamepadButtonAction(0)).toBeNull();
    expect(resolveGamepadButtonAction(10)).toBeNull();
    expect(resolveGamepadButtonAction(11)).toBeNull();
    expect(resolveGamepadButtonAction(15)).toBeNull();
  });

  it("maps Steam Input keyboard bindings (F13-F24 and Alt+Shift+X/Y) even when XKB remaps event.key", () => {
    expect(resolveDeckKeyboardAction({ code: "F13", key: "XF86Tools" })).toEqual({
      kind: "hotkey",
      key: "l4",
    });
    expect(resolveDeckKeyboardAction({ code: "F14", key: "Unidentified" })).toEqual({
      kind: "hotkey",
      key: "l5",
    });
    expect(resolveDeckKeyboardAction({ code: "F15", key: "LaunchApplication1" })).toEqual({
      kind: "hotkey",
      key: "r4",
    });
    expect(resolveDeckKeyboardAction({ code: "F16", key: "F16" })).toEqual({
      kind: "hotkey",
      key: "r5",
    });
    expect(resolveDeckKeyboardAction({ code: "F17" })).toEqual({ kind: "tab", dir: -1 });
    expect(resolveDeckKeyboardAction({ code: "F18" })).toEqual({ kind: "tab", dir: 1 });
    expect(resolveDeckKeyboardAction({ code: "F19" })).toEqual({ kind: "subtab", dir: -1 });
    expect(resolveDeckKeyboardAction({ code: "F20" })).toEqual({ kind: "subtab", dir: 1 });
    expect(resolveDeckKeyboardAction({ code: "F21" })).toEqual({ kind: "hotkey", key: "du" });
    expect(resolveDeckKeyboardAction({ code: "F22" })).toEqual({ kind: "hotkey", key: "dd" });
    expect(resolveDeckKeyboardAction({ code: "F23" })).toEqual({ kind: "hotkey", key: "dl" });
    expect(resolveDeckKeyboardAction({ code: "F24" })).toEqual({ kind: "hotkey", key: "select" });
    expect(
      resolveDeckKeyboardAction({ code: "KeyX", key: "X", altKey: true, shiftKey: true }),
    ).toEqual({ kind: "hotkey", key: "x" });
    expect(
      resolveDeckKeyboardAction({ code: "KeyY", key: "Y", altKey: true, shiftKey: true }),
    ).toEqual({ kind: "hotkey", key: "y" });
    expect(resolveDeckKeyboardAction({ code: "F12", key: "F12" })).toBeNull();
    expect(resolveDeckKeyboardAction({ code: "KeyX", key: "x" })).toBeNull();
  });

  it("scrolls strictly from right-stick axes [2, 3] and ignores left-stick axes [0, 1]", () => {
    expect(applyStickDeadzone(0.1)).toBe(0);
    expect(applyStickDeadzone(-0.19)).toBe(0);
    expect(applyStickDeadzone(1)).toBeCloseTo(1);
    expect(applyStickDeadzone(-1)).toBeCloseTo(-1);

    expect(computeRightStickScrollDelta([1, -1, 0, 0], 0.05)).toEqual({ dx: 0, dy: 0 });

    const delta = computeRightStickScrollDelta([0.9, 0.9, 0.6, -1], 0.05, 1000);
    expect(delta.dx).toBeCloseTo(25);
    expect(delta.dy).toBeCloseTo(-50);
  });

  it("applies hysteresis (0.55 press / 0.28 release) to analog L2/R2 triggers and supports digital mocks", () => {
    expect(isTriggerButtonPressed({ pressed: true, value: 0.4 }, false)).toBe(false);
    expect(isTriggerButtonPressed({ pressed: true, value: 0.56 }, false)).toBe(true);
    expect(isTriggerButtonPressed({ pressed: true, value: 0.35 }, true)).toBe(true);
    expect(isTriggerButtonPressed({ pressed: true, value: 0.25 }, true)).toBe(false);
    expect(isTriggerButtonPressed({ pressed: true, value: 0 }, false)).toBe(true);
    expect(isTriggerButtonPressed(undefined, false)).toBe(false);
  });

  it("prefers a standard-mapping pad over a non-standard raw controller enumerated first", () => {
    const raw = { connected: true, mapping: "", id: "raw" };
    const standard = { connected: true, mapping: "standard", id: "xinput" };
    const disconnected = { connected: false, mapping: "standard", id: "off" };

    expect(selectPreferredGamepad([disconnected, raw, standard])).toBe(standard);
    expect(selectPreferredGamepad([disconnected, raw])).toBe(raw);
    expect(selectPreferredGamepad([disconnected, null])).toBeNull();
  });

  it("formats exact sg-deck-action postMessage payloads matching the Galaxy board contract", () => {
    expect(toGalaxyBoardMessage({ kind: "tab", dir: -1 }, 1)).toEqual({
      type: "sg-deck-action",
      action: "tab-prev",
      button: "l1",
      source: DECK_BRIDGE_SOURCE,
      seq: 1,
    });
    expect(toGalaxyBoardMessage({ kind: "tab", dir: 1 }, 2)).toEqual({
      type: "sg-deck-action",
      action: "tab-next",
      button: "r1",
      source: DECK_BRIDGE_SOURCE,
      seq: 2,
    });
    expect(toGalaxyBoardMessage({ kind: "subtab", dir: -1 }, 3)).toEqual({
      type: "sg-deck-action",
      action: "subtab-prev",
      button: "l2",
      source: DECK_BRIDGE_SOURCE,
      seq: 3,
    });
    expect(toGalaxyBoardMessage({ kind: "subtab", dir: 1 }, 4)).toEqual({
      type: "sg-deck-action",
      action: "subtab-next",
      button: "r2",
      source: DECK_BRIDGE_SOURCE,
      seq: 4,
    });
    expect(toGalaxyBoardMessage({ kind: "back" }, 5)).toEqual({
      type: "sg-deck-action",
      action: "back",
      button: "b",
      source: DECK_BRIDGE_SOURCE,
      seq: 5,
    });
    expect(toGalaxyBoardMessage({ kind: "legend-toggle" }, 6)).toEqual({
      type: "sg-deck-action",
      action: "legend-toggle",
      button: "start",
      source: DECK_BRIDGE_SOURCE,
      seq: 6,
    });

    const keys: readonly DeckHotkey[] = [
      "du",
      "dd",
      "dl",
      "x",
      "y",
      "select",
      "l4",
      "l5",
      "r4",
      "r5",
    ];
    for (const [idx, key] of keys.entries()) {
      expect(toGalaxyBoardMessage({ kind: "hotkey", key }, 10 + idx)).toEqual({
        type: "sg-deck-action",
        action: `hotkey:${key}`,
        button: key,
        source: DECK_BRIDGE_SOURCE,
        seq: 10 + idx,
      });
    }
  });

  it("validates outbound sg-deck-state payloads from the Galaxy board iframe", () => {
    expect(
      isDeckBoardStateMessage({
        type: "sg-deck-state",
        activeTab: "review",
        legendVisible: true,
        inlineBadges: true,
      }),
    ).toBe(true);
    expect(isDeckBoardStateMessage({ type: "sg-deck-state", activeTab: "review" })).toBe(false);
    expect(isDeckBoardStateMessage(null)).toBe(false);
  });

  it("maps every non-Galaxy hotkey to a mouse-first T3 shell action", () => {
    expect(resolveNonGalaxyHotkeyAction("select")).toBe("toggle-sidebar");
    expect(resolveNonGalaxyHotkeyAction("l4")).toBe("toggle-sidebar");
    expect(resolveNonGalaxyHotkeyAction("x")).toBe("toggle-right-panel");
    expect(resolveNonGalaxyHotkeyAction("r4")).toBe("toggle-right-panel");
    expect(resolveNonGalaxyHotkeyAction("dd")).toBe("toggle-terminal");
    expect(resolveNonGalaxyHotkeyAction("y")).toBe("command-palette");
    expect(resolveNonGalaxyHotkeyAction("du")).toBe("open-galaxy");
    expect(resolveNonGalaxyHotkeyAction("l5")).toBe("new-thread");
    expect(resolveNonGalaxyHotkeyAction("r5")).toBe("toggle-settings");
    expect(resolveNonGalaxyHotkeyAction("dl")).toBe("navigate-back");
  });

  it("cycles major non-Galaxy shell views while preserving the last chat href", () => {
    const threadHref = "/env-1/thread-42";
    expect(nextMajorShellView("/env-1/thread-42", 1, threadHref)).toBe("/pull-requests");
    expect(nextMajorShellView("/pull-requests", 1, threadHref)).toBe("/settings/general");
    expect(nextMajorShellView("/settings/appearance", 1, threadHref)).toBe("/galaxy");
    expect(nextMajorShellView("/galaxy", 1, threadHref)).toBe(threadHref);
    expect(nextMajorShellView("/env-1/thread-42", -1, threadHref)).toBe("/galaxy");
    expect(nextMajorShellView("/pull-requests", -1, threadHref)).toBe(threadHref);
  });

  it("resolves target origins safely for Galaxy board postMessage", () => {
    expect(resolvePostMessageOrigin("/galaxy-board/tok/", "http://127.0.0.1:3774/galaxy")).toBe(
      "http://127.0.0.1:3774",
    );
    expect(resolvePostMessageOrigin("https://board.example/view", "http://127.0.0.1:3774/")).toBe(
      "https://board.example",
    );
    expect(resolvePostMessageOrigin("", "http://127.0.0.1:3774/galaxy")).toBe("*");
    expect(resolvePostMessageOrigin("about:blank", "http://127.0.0.1:3774/galaxy")).toBe("*");
  });
});
