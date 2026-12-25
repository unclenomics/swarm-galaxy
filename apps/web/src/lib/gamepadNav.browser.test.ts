import { startGamepadNav } from "./gamepadNav";
import { startWorkspaceFocusIn } from "./workspaceFocus";
import { describe, expect, it, vi } from "vite-plus/test";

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
    id: "GE-058 virtual Xbox 360 pad",
    index: 0,
    mapping: "standard",
    timestamp: 0,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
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
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  Object.defineProperty(navigator, "getGamepads", {
    configurable: true,
    value: () => [pad as unknown as Gamepad],
  });
  const stopFocus = startWorkspaceFocusIn(document);
  const stopNav = startGamepadNav();
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    stopNav();
    stopFocus();
    raf.mockRestore();
    cancel.mockRestore();
    clock.mockRestore();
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
  const button = (index: number, down: boolean) => {
    pad.buttons[index] = { pressed: down, touched: down, value: down ? 1 : 0 };
    tick();
  };
  const press = (index: number) => {
    button(index, true);
    button(index, false);
  };
  const area = (name: string, order: number) => {
    const element = document.createElement("section");
    element.dataset.workspaceArea = name;
    element.dataset.workspaceOrder = String(order);
    element.tabIndex = -1;
    element.style.display = "block";
    const control = document.createElement("button");
    control.textContent = name;
    control.style.display = "block";
    element.append(control);
    root.append(element);
    return { element, control };
  };
  const current = () => document.activeElement as HTMLElement;

  return {
    area,
    button,
    current,
    pad,
    press,
    root,
    stop,
    tick,
    [Symbol.dispose]: stop,
  };
}

describe("gamepad navigation", () => {
  it("starts on controller input, moves focus, switches panes and activates with A", () => {
    using fixture = setup();
    const sidebar = fixture.area("sidebar", 0);
    const conversation = fixture.area("conversation", 1);
    const composer = fixture.area("composer", 2);
    const panel = fixture.area("panel", 3);
    const clicked = vi.fn();
    sidebar.control.addEventListener("click", clicked);
    conversation.control.addEventListener("click", clicked);

    fixture.press(9); // Start: controller mode and the button map.
    expect(fixture.current()).toBe(sidebar.control);
    expect(sidebar.control.hasAttribute("data-gamepad-focus")).toBe(true);
    expect(document.querySelector("#gamepad-legend")?.hasAttribute("hidden")).toBe(false);

    fixture.press(5); // RB
    expect(fixture.current()).toBe(conversation.element);
    fixture.press(4); // LB
    expect(fixture.current()).toBe(sidebar.control);
    fixture.press(15); // D-pad right falls back to the next pane when no arrow handler moved focus.
    expect(fixture.current()).toBe(conversation.element);
    fixture.press(13); // D-pad down enters the pane's first control.
    expect(fixture.current()).toBe(conversation.control);

    fixture.press(0); // A
    expect(clicked).toHaveBeenCalledOnce();
    expect(composer.element.isConnected).toBe(true);
    expect(panel.element.isConnected).toBe(true);
  });

  it("keeps D-pad navigation inside a dialog and sends B to the dialog first", () => {
    using fixture = setup();
    fixture.area("panel", 0);
    fixture.root.insertAdjacentHTML(
      "beforeend",
      '<div role="dialog" aria-modal="true" tabindex="-1"><button id="dialog-top" style="display:block">Top</button><button id="dialog-bottom" style="display:block">Bottom</button><button id="dialog-close" style="display:block">Close</button></div>',
    );
    const dialog = fixture.root.querySelector<HTMLElement>('[role="dialog"]')!;
    const top = fixture.root.querySelector<HTMLElement>("#dialog-top")!;
    const bottom = fixture.root.querySelector<HTMLElement>("#dialog-bottom")!;
    const close = fixture.root.querySelector<HTMLElement>("#dialog-close")!;
    const escaped = vi.fn();
    const closeClicked = vi.fn();
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        escaped();
        event.preventDefault();
      }
    });
    close.addEventListener("click", closeClicked);
    top.focus();

    fixture.press(9);
    expect(fixture.current()).toBe(top);
    fixture.press(13);
    expect(fixture.current()).toBe(bottom);
    fixture.press(13);
    expect(fixture.current()).toBe(close);
    fixture.press(1); // B: the dialog gets Escape, not a workspace pane move.
    expect(escaped).toHaveBeenCalledOnce();
    expect(fixture.current()).toBe(close);
    fixture.press(0);
    expect(closeClicked).toHaveBeenCalledOnce();
  });

  it("uses X for the composer and Select for the thread list", async () => {
    using fixture = setup();
    const sidebar = fixture.area("sidebar", 0);
    const composer = fixture.area("composer", 2);
    fixture.area("panel", 3);
    fixture.press(9);

    fixture.press(2); // X: reply.
    await vi.waitFor(() => expect(fixture.current()).toBe(composer.control));
    fixture.press(8); // Select: thread list.
    await vi.waitFor(() => expect(fixture.current()).toBe(sidebar.control));
  });

  it("reopens a collapsed sidebar when Select is pressed", async () => {
    using fixture = setup();
    const sidebarShell = document.createElement("div");
    sidebarShell.dataset.slot = "sidebar";
    sidebarShell.dataset.state = "collapsed";
    const sidebar = fixture.area("sidebar", 0);
    sidebarShell.append(sidebar.element);
    const trigger = document.createElement("button");
    trigger.dataset.sidebar = "trigger";
    trigger.textContent = "Toggle sidebar";
    trigger.style.display = "block";
    trigger.addEventListener("click", () => {
      sidebarShell.dataset.state = "expanded";
    });
    const composer = fixture.area("composer", 2);
    fixture.root.append(sidebarShell, trigger);

    fixture.press(9);
    fixture.press(2);
    await vi.waitFor(() => expect(fixture.current()).toBe(composer.control));

    fixture.press(8); // Select: reopens collapsed sidebar and moves focus to it.
    await vi.waitFor(() => expect(sidebarShell.dataset.state).toBe("expanded"));
    await vi.waitFor(() => expect(fixture.current()).toBe(sidebar.control));
  });

  it("scrolls the conversation with the right stick", () => {
    using fixture = setup();
    const conversation = fixture.area("conversation", 0);
    const timeline = document.createElement("div");
    timeline.tabIndex = -1;
    timeline.dataset.workspaceFocusDefault = "";
    timeline.style.cssText = "display:block; height:60px; overflow-y:auto";
    timeline.append(Object.assign(document.createElement("div"), { style: "height:500px" }));
    conversation.element.append(timeline);
    fixture.area("composer", 1);

    fixture.press(9);
    expect(fixture.current()).toBe(timeline);
    fixture.pad.axes[3] = 1;
    for (let i = 0; i < 20; i++) fixture.tick();
    expect(timeline.scrollTop).toBeGreaterThan(0);
  });

  it("repeats a held D-pad direction within the focused pane and stops when released", () => {
    using fixture = setup();
    const sidebar = fixture.area("sidebar", 0);
    const middle = document.createElement("button");
    const bottom = document.createElement("button");
    middle.textContent = "middle";
    bottom.textContent = "bottom";
    middle.style.display = "block";
    bottom.style.display = "block";
    sidebar.element.append(middle, bottom);
    fixture.area("composer", 2);
    fixture.press(9);
    expect(fixture.current()).toBe(sidebar.control);

    fixture.button(13, true);
    for (let i = 0; i < 10; i++) fixture.tick(100);
    expect(fixture.current()).toBe(bottom);

    fixture.button(13, false);
    const heldAt = fixture.current();
    for (let i = 0; i < 10; i++) fixture.tick(100);
    expect(fixture.current()).toBe(heldAt);
  });

  it("prefers the standard-mapping pad over a non-standard pad enumerated first", () => {
    using fixture = setup();
    const sidebar = fixture.area("sidebar", 0);
    fixture.area("composer", 2);
    const raw = makePad();
    raw.id = "Valve Software Steam Controller (Vendor: 28de Product: 1205)";
    raw.mapping = "";
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => [raw as unknown as Gamepad, fixture.pad as unknown as Gamepad],
    });
    raw.buttons[9] = { pressed: true, touched: true, value: 1 };
    fixture.tick();
    raw.buttons[9] = { pressed: false, touched: false, value: 0 };
    fixture.tick();
    expect(document.querySelector("#gamepad-hint")).toBeNull();
    fixture.press(9); // Start on the standard pad in slot 1.
    expect(fixture.current()).toBe(sidebar.control);
    expect(sidebar.control.hasAttribute("data-gamepad-focus")).toBe(true);
  });
  it("removes the controller UI and scheduled frames when stopped", () => {
    using fixture = setup();
    fixture.area("sidebar", 0);
    fixture.press(9);
    expect(document.querySelector("#gamepad-legend")).not.toBeNull();
    expect(document.querySelector("#gamepad-hint")).not.toBeNull();

    fixture.stop();
    expect(document.querySelector("#gamepad-legend")).toBeNull();
    expect(document.querySelector("#gamepad-hint")).toBeNull();
    expect(document.querySelector("[data-gamepad-focus]")).toBeNull();
  });
});
