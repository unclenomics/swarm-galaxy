import type { BrowserWindow, Rectangle, Screen } from "electron";
import type { GalaxyPlacement } from "../settings/DesktopAppSettings.ts";
import { GALAXY_DISPLAYS_CHANNEL, WINDOW_FULLSCREEN_STATE_CHANNEL } from "../ipc/channels.ts";

type View = GalaxyPlacement["view"];
type Monitor = { readonly id: number; readonly workArea: Rectangle };
const order: readonly View[] = ["galaxy", "chat", "backlog"];

export function galaxyView(name: string): View | undefined {
  if (name === "sg-workspace-chat" || name.startsWith("sg-workspace-chat-")) return "chat";
  if (name === "sg-workspace-backlog") return "backlog";
  return undefined;
}

// The main renderer also owns the React content portaled into named pop-outs.
export function forwardWindowFullscreen(
  source: BrowserWindow,
  renderer: BrowserWindow,
  frameName?: string,
): void {
  const send = (fullscreen: boolean) => {
    if (!renderer.isDestroyed()) {
      renderer.webContents.send(WINDOW_FULLSCREEN_STATE_CHANNEL, fullscreen, frameName);
    }
  };
  source.on("enter-full-screen", () => send(true));
  source.on("leave-full-screen", () => send(false));
  if (source.isFullScreen()) send(true);
}

export function galaxyScreens(screens: readonly Monitor[]) {
  return screens
    .filter(({ workArea: a }) => a?.width > 0 && a.height > 0)
    .sort((a, b) => a.workArea.x - b.workArea.x || a.workArea.y - b.workArea.y || a.id - b.id)
    .slice(0, 3);
}

// Electron supplies both window bounds and work areas in DIP, including on mixed-DPI desktops.
function key(screens: readonly Monitor[]) {
  return screens
    .map((d) => d.id)
    .sort((a, b) => a - b)
    .join(",");
}

export function rememberGalaxyWindow(
  view: View,
  screens: readonly Monitor[],
  display: Monitor,
  bounds: Rectangle,
  maximized: boolean,
): GalaxyPlacement {
  const a = display.workArea;
  return {
    view,
    displays: key(screens),
    displayId: display.id,
    maximized,
    x: (bounds.x - a.x) / a.width,
    y: (bounds.y - a.y) / a.height,
    width: bounds.width / a.width,
    height: bounds.height / a.height,
  };
}

export function locateGalaxyWindow(
  view: View,
  screens: readonly Monitor[],
  placements: readonly GalaxyPlacement[],
) {
  const saved = placements.find((p) => p.view === view && p.displays === key(screens));
  const preferred = screens.find((d) => d.id === saved?.displayId);
  const index = order.indexOf(view);
  const target = preferred ?? screens[index % screens.length];
  if (!target) return undefined;
  const a = target.workArea;
  // Keep a displaced window's title bar accessible, even with just one screen left.
  const inset = index >= screens.length ? 40 * index : 0;
  const width = Math.min(
    a.width,
    Math.max(400, Math.round(saved ? a.width * saved.width : a.width - 2 * inset)),
  );
  const height = Math.min(
    a.height,
    Math.max(360, Math.round(saved ? a.height * saved.height : a.height - 2 * inset)),
  );
  const x =
    a.x + Math.max(0, Math.min(a.width - width, Math.round(saved ? a.width * saved.x : inset)));
  const y =
    a.y + Math.max(0, Math.min(a.height - height, Math.round(saved ? a.height * saved.y : inset)));
  return { bounds: { x, y, width, height }, maximized: saved?.maximized ?? false };
}

export function watchGalaxyWindows(
  main: BrowserWindow,
  screen: Screen,
  initial: readonly GalaxyPlacement[],
  save: (placements: readonly GalaxyPlacement[]) => void,
  schedule: (ms: number, task: () => void) => () => void,
) {
  const windows = new Map<View, BrowserWindow>();
  let placements = initial;
  function readScreens() {
    try {
      return galaxyScreens(screen.getAllDisplays());
    } catch {
      return [];
    }
  }
  let screens = readScreens();
  const notify = () => {
    if (!main.isDestroyed())
      main.webContents.send(GALAXY_DISPLAYS_CHANNEL, Math.max(1, screens.length));
  };
  main.webContents.on("dom-ready", notify);

  let changed: (() => void) | undefined;
  const pending = new Map<View, () => void>();
  const deferred = new Set<View>();
  function cancel(view: View) {
    pending.get(view)?.();
    pending.delete(view);
  }
  function place(view: View, win: BrowserWindow) {
    cancel(view);
    if (win.isDestroyed()) return;
    if (win.isMinimized() || win.isFullScreen()) {
      deferred.add(view);
      return;
    }
    deferred.delete(view);
    const target = locateGalaxyWindow(view, screens, placements);
    if (!target) return;
    if (win.isMaximized()) win.unmaximize();
    win.setBounds(target.bounds);
    if (target.maximized) win.maximize();
    cancel(view);
  }
  function remember(view: View, win: BrowserWindow) {
    cancel(view);
    if (
      changed ||
      deferred.has(view) ||
      win.isDestroyed() ||
      win.isMinimized() ||
      win.isFullScreen()
    )
      return;
    const bounds = win.getBounds();
    const display = screen.getDisplayMatching(bounds);
    if (!screens.some((d) => d.id === display.id)) return;
    const normal = win.isMaximized() ? win.getNormalBounds() : bounds;
    const saved = rememberGalaxyWindow(view, screens, display, normal, win.isMaximized());
    const rest = placements.filter((p) => p.view !== view || p.displays !== saved.displays);
    placements = [saved, ...rest.slice(0, 23)];
    save(placements);
  }
  function register(view: View, win: BrowserWindow) {
    windows.set(view, win);
    place(view, win);
    const moved = () => {
      cancel(view);
      if (!changed)
        pending.set(
          view,
          schedule(350, () => {
            pending.delete(view);
            remember(view, win);
          }),
        );
    };
    const restored = () => {
      if (deferred.has(view)) setImmediate(() => place(view, win));
    };
    win.on("move", moved);
    win.on("resize", moved);
    win.on("maximize", moved);
    win.on("unmaximize", moved);
    win.on("restore", restored);
    win.on("leave-full-screen", restored);
    win.on("close", () => {
      if (pending.has(view)) remember(view, win);
    });
    win.once("closed", () => {
      if (windows.get(view) !== win) return;
      cancel(view);
      deferred.delete(view);
      windows.delete(view);
    });
  }
  const displaysChanged = () => {
    // A Windows rotation or unplug can move the windows before the final metrics arrive.
    for (const view of windows.keys()) cancel(view);
    changed?.();
    changed = schedule(150, () => {
      changed = undefined;
      const next = readScreens();
      if (next.length === 0) return;
      const previousCount = screens.length;
      screens = next;
      for (const [view, win] of windows) place(view, win);
      if (previousCount !== screens.length) notify();
    });
  };
  screen.on("display-added", displaysChanged);
  screen.on("display-removed", displaysChanged);
  screen.on("display-metrics-changed", displaysChanged);
  main.on("close", () => {
    // The main window destroys its pop-outs without sending them a close event.
    for (const [view, win] of windows) {
      if (pending.has(view)) remember(view, win);
    }
  });
  main.once("closed", () => {
    changed?.();
    for (const view of pending.keys()) cancel(view);
    screen.off("display-added", displaysChanged);
    screen.off("display-removed", displaysChanged);
    screen.off("display-metrics-changed", displaysChanged);
  });
  return (frameName: string, child: BrowserWindow) => {
    const view = galaxyView(frameName);
    if (!view) return;
    if (!windows.has("galaxy")) register("galaxy", main);
    register(view, child);
  };
}
