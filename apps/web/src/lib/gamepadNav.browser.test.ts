import { describe, expect, it, vi } from "vite-plus/test";

import { DECK_BRIDGE_SOURCE, startGamepadNav, type DeckBoardMessage } from "./gamepadNav";

const originalGetGamepads = navigator.getGamepads.bind(navigator);

interface TestPad {
  connected: boolean;
  id: string;
  index: number;
  mapping: GamepadMappingType;
  timestamp: number;
  axes: number[];
  buttons: { pressed: boolean; touched: boolean; value: number }[];
  vibrationActuator: GamepadHapticActuator | null;
}

function makePad(): TestPad {
  return {
    connected: true,
    id: "Steam Deck Virtual Xbox 360 Pad",
    index: 0,
    mapping: "standard",
    timestamp: 0,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 21 }, () => ({ pressed: false, touched: false, value: 0 })),
    vibrationActuator: null,
  };
}

function setup() {
  const pad = makePad();
  const root = document.createElement("div");
  document.body.append(root);
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 1;
  let now = 0;
  const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    const id = nextFrame++;
    frames.set(id, callback);
    return id;
  });
  const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
    frames.delete(id);
  });
  Object.defineProperty(navigator, "getGamepads", {
    configurable: true,
    value: () => [pad as unknown as Gamepad],
  });

  const stopNav = startGamepadNav();
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    stopNav();
    raf.mockRestore();
    cancel.mockRestore();
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: originalGetGamepads,
    });
    root.remove();
  };

  const tick = (delta = 16) => {
    now += delta;
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(now);
  };
  const setButton = (index: number, down: boolean, value = down ? 1 : 0) => {
    pad.buttons[index] = { pressed: down, touched: down, value };
    tick();
  };
  const press = (index: number) => {
    setButton(index, true, 1);
    setButton(index, false, 0);
  };
  const moveCursor = (x: number, y: number) => {
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: y, bubbles: true }));
  };

  return {
    moveCursor,
    pad,
    press,
    root,
    setButton,
    stop,
    tick,
    [Symbol.dispose]: stop,
  };
}

describe("gamepad mouse-first controls (browser)", () => {
  it("never creates focus rings or legends and never moves focus on D-pad, left stick, or A/B", () => {
    using fixture = setup();
    const first = document.createElement("button");
    const second = document.createElement("button");
    first.textContent = "First";
    second.textContent = "Second";
    const clicked = vi.fn();
    first.addEventListener("click", clicked);
    second.addEventListener("click", clicked);
    fixture.root.append(first, second);
    first.focus();

    fixture.pad.axes[0] = 1;
    fixture.pad.axes[1] = 1;
    fixture.tick();
    fixture.press(0);
    fixture.press(1);
    fixture.press(9);
    fixture.press(12);
    fixture.press(13);
    fixture.press(14);
    fixture.press(15);

    expect(document.activeElement).toBe(first);
    expect(clicked).not.toHaveBeenCalled();
    expect(document.querySelector("[data-gamepad-focus]")).toBeNull();
    expect(document.querySelector("#gamepad-legend")).toBeNull();
    expect(document.querySelector("#gamepad-hint")).toBeNull();
  });

  it("scrolls the scrollable container hovered under the cursor with the right stick, with focused fallback", () => {
    using fixture = setup();
    const focusedPane = document.createElement("div");
    focusedPane.style.cssText =
      "position:fixed; left:0; top:0; width:120px; height:80px; overflow:auto";
    focusedPane.tabIndex = 0;
    focusedPane.append(Object.assign(document.createElement("div"), { style: "height:600px" }));

    const hoveredPane = document.createElement("div");
    hoveredPane.style.cssText =
      "position:fixed; left:150px; top:0; width:120px; height:80px; overflow:auto";
    hoveredPane.append(
      Object.assign(document.createElement("div"), { style: "width:600px; height:600px" }),
    );
    fixture.root.append(focusedPane, hoveredPane);
    focusedPane.focus();

    fixture.pad.axes[3] = 1;
    for (let i = 0; i < 6; i++) fixture.tick();
    expect(focusedPane.scrollTop).toBeGreaterThan(0);
    expect(hoveredPane.scrollTop).toBe(0);

    const focusedBefore = focusedPane.scrollTop;
    fixture.moveCursor(200, 40);
    fixture.pad.axes[2] = 1;
    fixture.pad.axes[3] = 1;
    for (let i = 0; i < 6; i++) fixture.tick();
    expect(hoveredPane.scrollTop).toBeGreaterThan(0);
    expect(hoveredPane.scrollLeft).toBeGreaterThan(0);
    expect(focusedPane.scrollTop).toBe(focusedBefore);
  });

  it("forwards exclusiveBridge, L1/R1, L2/R2, all 10 hotkeys, B/Start, and scroll to the Galaxy iframe", async () => {
    using fixture = setup();
    const iframe = document.createElement("iframe");
    iframe.dataset.galaxyBoardFrame = "";
    iframe.style.cssText = "position:fixed; left:0; top:0; width:300px; height:200px; border:0";
    fixture.root.append(iframe);
    const frameWin = iframe.contentWindow!;
    const received: DeckBoardMessage[] = [];
    frameWin.addEventListener("message", (event) => {
      if (event.data && typeof event.data === "object" && event.data.type === "sg-deck-action") {
        received.push(event.data as DeckBoardMessage);
      }
    });

    fixture.tick();

    fixture.press(4); // L1 -> tab-prev
    fixture.press(5); // R1 -> tab-next
    fixture.setButton(6, true, 0.8); // L2 -> subtab-prev
    fixture.setButton(6, false, 0);
    fixture.setButton(7, true, 0.8); // R2 -> subtab-next
    fixture.setButton(7, false, 0);

    fixture.press(12);
    fixture.press(13);
    fixture.press(14);
    fixture.press(2);
    fixture.press(3);
    fixture.press(8);
    fixture.press(1);
    fixture.press(9);

    // Rear grips: L4/L5 on top window, R4/R5 from inside the same-origin Galaxy iframe.
    window.dispatchEvent(
      new KeyboardEvent("keydown", { code: "F13", key: "XF86Tools", bubbles: true }),
    );
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "F14", key: "F14", bubbles: true }));
    frameWin.dispatchEvent(
      new KeyboardEvent("keydown", { code: "F15", key: "F15", bubbles: true }),
    );
    frameWin.dispatchEvent(
      new KeyboardEvent("keydown", { code: "F16", key: "F16", bubbles: true }),
    );

    fixture.moveCursor(100, 100);
    fixture.pad.axes[2] = 0.5;
    fixture.pad.axes[3] = 1;
    fixture.tick(32);

    await vi.waitFor(() => expect(received.length).toBeGreaterThanOrEqual(18));

    expect(received[0]).toEqual({
      type: "sg-deck-action",
      action: "deck-mode",
      source: DECK_BRIDGE_SOURCE,
      seq: 1,
      enabled: true,
      exclusiveBridge: true,
    });
    expect(received.slice(1, 17).map((msg) => msg.action)).toEqual([
      "tab-prev",
      "tab-next",
      "subtab-prev",
      "subtab-next",
      "hotkey:du",
      "hotkey:dd",
      "hotkey:dl",
      "hotkey:x",
      "hotkey:y",
      "hotkey:select",
      "back",
      "legend-toggle",
      "hotkey:l4",
      "hotkey:l5",
      "hotkey:r4",
      "hotkey:r5",
    ]);
    // Monotonic sequence numbers across every message.
    for (let i = 1; i < received.length; i++) {
      expect(received[i]!.seq).toBeGreaterThan(received[i - 1]!.seq);
    }
    const scrollMsg = received[17];
    expect(scrollMsg?.action).toBe("scroll");
    if (scrollMsg?.action === "scroll") {
      expect(scrollMsg.dx).toBeGreaterThan(0);
      expect(scrollMsg.dy).toBeGreaterThan(0);
    }
  });

  it("scrolls a sibling T3 panel instead of posting to the Galaxy iframe when the cursor hovers the sibling", () => {
    using fixture = setup();
    const iframe = document.createElement("iframe");
    iframe.dataset.galaxyBoardFrame = "";
    iframe.style.cssText = "position:fixed; left:0; top:0; width:200px; height:200px; border:0";
    const dock = document.createElement("div");
    dock.style.cssText =
      "position:fixed; left:210px; top:0; width:120px; height:100px; overflow:auto";
    dock.append(Object.assign(document.createElement("div"), { style: "height:600px" }));
    fixture.root.append(iframe, dock);

    const posted = vi.fn();
    iframe.contentWindow!.addEventListener("message", posted);

    fixture.moveCursor(250, 50);
    fixture.pad.axes[3] = 1;
    for (let i = 0; i < 6; i++) fixture.tick();

    expect(dock.scrollTop).toBeGreaterThan(0);
    expect(posted).not.toHaveBeenCalled();
  });

  it("cycles subtabs with L2/R2 and toggles shell panels with hotkeys on non-Galaxy views", () => {
    using fixture = setup();
    const sidebarToggle = document.createElement("button");
    sidebarToggle.dataset.smallScreenPanelToggle = "sidebar";
    sidebarToggle.textContent = "Sidebar";
    const rightPanelToggle = document.createElement("button");
    rightPanelToggle.dataset.smallScreenPanelToggle = "rightPanel";
    rightPanelToggle.textContent = "Right";
    const terminalToggle = document.createElement("button");
    terminalToggle.dataset.smallScreenPanelToggle = "terminal";
    terminalToggle.textContent = "Terminal";

    const sidebarClicks = vi.fn();
    const rightPanelClicks = vi.fn();
    const terminalClicks = vi.fn();
    sidebarToggle.addEventListener("click", sidebarClicks);
    rightPanelToggle.addEventListener("click", rightPanelClicks);
    terminalToggle.addEventListener("click", terminalClicks);

    const tabList = document.createElement("div");
    tabList.dataset.rightPanelTabList = "";
    tabList.setAttribute("role", "tablist");
    const tabA = document.createElement("button");
    tabA.setAttribute("role", "tab");
    tabA.setAttribute("aria-selected", "true");
    tabA.textContent = "Diff";
    const tabB = document.createElement("button");
    tabB.setAttribute("role", "tab");
    tabB.setAttribute("aria-selected", "false");
    tabB.textContent = "Files";
    tabA.addEventListener("click", () => {
      tabA.setAttribute("aria-selected", "true");
      tabB.setAttribute("aria-selected", "false");
    });
    tabB.addEventListener("click", () => {
      tabA.setAttribute("aria-selected", "false");
      tabB.setAttribute("aria-selected", "true");
    });
    tabList.append(tabA, tabB);
    fixture.root.append(sidebarToggle, rightPanelToggle, terminalToggle, tabList);

    fixture.press(8); // Select -> toggle sidebar
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "F13", key: "F13", bubbles: true })); // L4 -> toggle sidebar
    fixture.press(2); // X -> toggle right panel
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "F15", key: "F15", bubbles: true })); // R4 -> toggle right panel
    fixture.press(13); // D-down -> toggle terminal

    expect(sidebarClicks).toHaveBeenCalledTimes(2);
    expect(rightPanelClicks).toHaveBeenCalledTimes(2);
    expect(terminalClicks).toHaveBeenCalledTimes(1);

    fixture.setButton(7, true, 0.9); // R2 -> next subtab
    fixture.setButton(7, false, 0);
    expect(tabB.getAttribute("aria-selected")).toBe("true");

    fixture.setButton(6, true, 0.9); // L2 -> prev subtab
    fixture.setButton(6, false, 0);
    expect(tabA.getAttribute("aria-selected")).toBe("true");
  });

  it("prefers the standard-mapping pad over a non-standard raw pad enumerated first", () => {
    using fixture = setup();
    const sidebarToggle = document.createElement("button");
    sidebarToggle.dataset.sidebar = "trigger";
    sidebarToggle.textContent = "Sidebar";
    const clicks = vi.fn();
    sidebarToggle.addEventListener("click", clicks);
    fixture.root.append(sidebarToggle);

    const raw = makePad();
    raw.id = "Valve Software Steam Controller (Vendor: 28de Product: 1205)";
    raw.mapping = "";
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => [raw as unknown as Gamepad, fixture.pad as unknown as Gamepad],
    });

    raw.buttons[8] = { pressed: true, touched: true, value: 1 };
    fixture.tick();
    raw.buttons[8] = { pressed: false, touched: false, value: 0 };
    fixture.tick();
    expect(clicks).not.toHaveBeenCalled();

    fixture.press(8);
    expect(clicks).toHaveBeenCalledOnce();
  });
});
