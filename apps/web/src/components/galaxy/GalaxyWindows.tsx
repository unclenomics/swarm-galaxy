import { useGT } from "gt-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { resolvePostMessageOrigin } from "../../lib/gamepadNav";
import { GalaxyFieldDictation } from "./GalaxyFieldDictation";
import { OwnerWindowContext } from "../../lib/ownerWindow";
import { preparePopoutDocument } from "../../threadPopoutStore";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { PortalContainerContext } from "../ui/portal-container";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { buildGalaxyThemeStyle, useGalaxyTheme } from "./galaxyTheme";

type View = "galaxy" | "chat" | "backlog";
type Secondary = Exclude<View, "galaxy">;
type Pane = {
  readonly window: Window;
  readonly root: HTMLElement;
  readonly popups: HTMLElement;
  readonly dispose: () => void;
};
type Panes = Partial<Record<Secondary, Pane>>;

function showTab(host: Window, tab: "galaxy" | "backlog") {
  const frame = host.document.querySelector<HTMLIFrameElement>("iframe[data-galaxy-board-frame]");
  if (!frame?.contentWindow) return;
  const origin = resolvePostMessageOrigin(frame.src, window.location.href);
  if (origin !== "*") frame.contentWindow.postMessage({ type: "sg-workspace-show", tab }, origin);
}

export function useGalaxyWindows(enabled: boolean) {
  const [count, setCount] = useState(() => (window.desktopBridge?.onGalaxyDisplays ? 0 : 1));
  const [panes, setPanes] = useState<Panes>({});
  const request = useRef<((view: Secondary) => Promise<boolean>) | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- bind the native display subscription and own each about:blank window for the lifetime of the board
  useEffect(() => {
    const bridge = window.desktopBridge;
    if (!enabled || !bridge?.onGalaxyDisplays) return;
    let active = true;
    let previous = 1;
    const current: Panes = {};
    const opening = new Map<Secondary, Promise<boolean>>();
    const open = async (view: Secondary) => {
      const name = `sg-workspace-${view}`;
      await bridge.allowThreadPopout(name);
      if (!active) return false;
      const child = window.open("about:blank", name, "popup");
      if (!child) return false;
      const stop = preparePopoutDocument(child.document, name);
      const root = child.document.body.appendChild(document.createElement("div"));
      const popups = child.document.body.appendChild(document.createElement("div"));
      const dispose = () => {
        if (current[view]?.window !== child) return;
        stop();
        delete current[view];
        if (active) setPanes({ ...current });
      };
      current[view] = { window: child, root, popups, dispose };
      child.addEventListener("pagehide", dispose, { once: true });
      setPanes({ ...current });
      return true;
    };
    const ensure = (view: Secondary) => {
      if (current[view] && !current[view].window.closed) return Promise.resolve(true);
      const previousOpen = opening.get(view);
      if (previousOpen) return previousOpen;
      const result = open(view)
        .catch(() => false)
        .finally(() => opening.delete(view));
      opening.set(view, result);
      return result;
    };
    request.current = ensure;
    const unsubscribe = bridge.onGalaxyDisplays((next) => {
      setCount(next);
      // Keep the same DOM and draft on removal. The desktop moves those windows on screen.
      if (previous < 2 && next >= 2) void ensure("chat");
      if (previous < 3 && next >= 3) void ensure("backlog");
      previous = next;
    });
    return () => {
      active = false;
      request.current = null;
      setPanes({});
      unsubscribe();
      for (const pane of Object.values(current)) {
        pane.dispose();
        pane.window.close();
      }
    };
  }, [enabled]);

  const raise = (view: Secondary) => {
    const pane = panes[view];
    if (!pane || pane.window.closed) return false;
    if (view === "backlog") showTab(pane.window, "backlog");
    void window.desktopBridge?.revealThreadPopout(`sg-workspace-${view}`);
    return true;
  };
  const select = async (view: View, openDock: () => void) => {
    if (view !== "galaxy") {
      if (raise(view)) return;
      if (count >= (view === "chat" ? 2 : 3) && (await request.current?.(view))) return;
    }
    void window.desktopBridge?.revealWindow();
    if (view === "chat") openDock();
    else showTab(window, view);
  };

  return {
    ...panes,
    raise,
    select,
    ready: count !== 0,
    multiple: count > 1 || Boolean(panes.chat || panes.backlog),
  };
}

type SelectView = (view: View) => void;

export function GalaxyWindowBar({ view, select }: { view: View; select: SelectView }) {
  const theme = useGalaxyTheme();
  const gt = useGT();
  const labels = { galaxy: "Galaxy", chat: gt`Chat`, backlog: gt`Backlog` };
  return (
    <WorkspacePageHeader
      electron
      data-galaxy-window={view}
      style={buildGalaxyThemeStyle(theme)}
      // oxlint-disable-next-line shadcn/no-unknown-classes -- Galaxy theme variables follow the board's palette
      className="ge-theme-root gap-1 border-b border-(--line-strong) bg-(--bg-deck) px-2"
    >
      {view !== "galaxy" ? <title>{labels[view]}</title> : null}
      {(["galaxy", "chat", "backlog"] as const).map((item) => (
        <button
          key={item}
          type="button"
          aria-current={item === view ? "page" : undefined}
          className="min-w-0 truncate rounded-xs border border-transparent px-2 py-1 font-(family-name:--ge-font-mono) text-xs font-bold text-(--ink-secondary) hover:bg-(--bg-surface) focus-visible:outline-2 focus-visible:outline-(--accent-65) aria-[current=page]:border-(--accent-50) aria-[current=page]:bg-(--accent-15) aria-[current=page]:text-(--accent-80)"
          onClick={() => select(item)}
        >
          {labels[item]}
        </button>
      ))}
    </WorkspacePageHeader>
  );
}

export function GalaxyWindow({
  pane,
  view,
  select,
  children,
}: {
  pane: Pane;
  view: Secondary;
  select: SelectView;
  children: ReactNode;
}) {
  return createPortal(
    <OwnerWindowContext value={pane.window}>
      <PortalContainerContext value={pane.popups}>
        <SharedTooltipProvider>
          <GalaxyFieldDictation />
          <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background text-foreground">
            <GalaxyWindowBar view={view} select={select} />
            <div className="relative min-h-0 min-w-0 flex-1">{children}</div>
          </div>
        </SharedTooltipProvider>
      </PortalContainerContext>
    </OwnerWindowContext>,
    pane.root,
  );
}
