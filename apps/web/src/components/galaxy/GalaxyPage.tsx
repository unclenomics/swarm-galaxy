import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { MessagesSquareIcon, PanelLeftIcon, RotateCwIcon, SettingsIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isElectron } from "~/env";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import {
  GALAXY_VIEW_NAME,
  refreshGalaxyBoardAddress,
  useGalaxyBoardAddress,
} from "../../state/galaxy";
import { Button } from "../ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset, useOptionalSidebar } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { GalaxyChatDock } from "./GalaxyChatDock";
import {
  applyGalaxyShellOpenMessage,
  environmentSupportsGalaxyBoard,
  isTrustedGalaxyFrameEvent,
  parseGalaxyBoardStatusMessage,
  parseGalaxyShellOpenMessage,
  type GalaxyShellOpenMessage,
} from "./galaxyShell";
import { GalaxyNativeBoard } from "./GalaxyNativeBoard";
import { useGalaxyViewState } from "./galaxyViewState";

/** The board keeps its whole width below this; the chat opens over the side of it on request. */
const COLLAPSE_CHAT_BELOW_PX = 1440;

function BoardUnavailableState({
  origin,
  onRetry,
  onOpenSettings,
}: {
  readonly origin: string | null;
  readonly onRetry: () => void;
  readonly onOpenSettings: () => void;
}) {
  const gt = useGT();
  return (
    <Empty className="size-full" data-galaxy-board-unreachable="">
      <EmptyHeader className="max-w-md">
        <EmptyTitle>{gt`Could not reach the board`}</EmptyTitle>
        <EmptyDescription>
          {origin
            ? gt`The Galaxy board at ${{ origin }} is not responding. Start the board server or set SWARM_GALAXY_BOARD_URL, then retry.`
            : gt`The Galaxy board server is not responding. Start the board server or set SWARM_GALAXY_BOARD_URL, then retry.`}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button size="sm" variant="default" onClick={onRetry}>
            <RotateCwIcon />
            {gt`Retry`}
          </Button>
          <Button size="sm" variant="outline" onClick={onOpenSettings}>
            <SettingsIcon />
            {gt`Settings`}
          </Button>
        </div>
      </EmptyContent>
    </Empty>
  );
}

function BoardFrame({
  environmentId,
  onRetry,
  onOpenSettings,
  onShellOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly onRetry: () => void;
  readonly onOpenSettings: () => void;
  readonly onShellOpen: (message: GalaxyShellOpenMessage) => void;
}) {
  const address = useGalaxyBoardAddress(environmentId);
  // The first address is kept: a later ticket for the same board would only reload it.
  const [source, setSource] = useState<string | null>(null);
  if (source === null && address.status === "ready") setSource(address.url);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [unreachable, setUnreachable] = useState<{
    readonly active: boolean;
    readonly origin: string | null;
  }>({ active: false, origin: null });

  const handleShellOpen = useEffectEvent(onShellOpen);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window postMessage bridge for trusted Galaxy board shell actions and unreachable status
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isTrustedGalaxyFrameEvent(event, iframeRef.current, window.location.href)) return;
      const shellMessage = parseGalaxyShellOpenMessage(event.data);
      if (shellMessage !== null) {
        handleShellOpen(shellMessage);
        return;
      }
      const statusMessage = parseGalaxyBoardStatusMessage(event.data);
      if (statusMessage !== null && statusMessage.status === "unreachable") {
        setUnreachable({ active: true, origin: statusMessage.origin ?? null });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  if (unreachable.active || address.status === "failed") {
    return (
      <BoardUnavailableState
        origin={unreachable.origin}
        onRetry={onRetry}
        onOpenSettings={onOpenSettings}
      />
    );
  }

  if (source !== null) {
    return (
      <iframe
        ref={iframeRef}
        src={source}
        title={GALAXY_VIEW_NAME}
        data-galaxy-board-frame=""
        className="size-full border-0"
        allow="clipboard-write; fullscreen"
        onLoad={() => {
          try {
            const docEl = iframeRef.current?.contentDocument?.documentElement;
            if (docEl?.dataset.galaxyBoardStatus === "unreachable") {
              setUnreachable({
                active: true,
                origin: docEl.dataset.galaxyBoardOrigin ?? null,
              });
            }
          } catch {
            // Cross-origin frame; unreachable fallback still reports via postMessage.
          }
        }}
        onError={() => {
          setUnreachable({ active: true, origin: null });
        }}
        // The board is trusted like the app and needs its own origin; the sandbox only stops
        // one of its links from navigating the whole app away.
        // oxlint-disable-next-line react/iframe-missing-sandbox -- see above
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"
      />
    );
  }

  return (
    <div className="flex size-full items-center justify-center">
      <Spinner />
    </div>
  );
}

export function GalaxyPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const sidebar = useOptionalSidebar();
  const [view, updateView] = useGalaxyViewState();
  const { environments } = useEnvironments();
  const connectedIds = useConnectedEnvironmentIds();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connected = environments.filter((environment) =>
    connectedIds.includes(environment.environmentId),
  );
  const withBoard = connected.filter(environmentSupportsGalaxyBoard);
  const environment =
    withBoard.find((entry) => entry.environmentId === view.environmentId) ??
    withBoard.find((entry) => entry.environmentId === primaryEnvironmentId) ??
    withBoard[0] ??
    null;
  const stillLoading = connected.some((entry) => entry.serverConfig === null);
  const narrow = useMediaQuery({ max: COLLAPSE_CHAT_BELOW_PX });
  const chatOpen = view.chatOpen ?? !narrow;
  const sidebarOpen = sidebar ? (sidebar.isMobile ? sidebar.openMobile : sidebar.open) : false;
  const [reloads, setReloads] = useState(0);
  const reload = () => {
    if (environment === null) return;
    if (environment.serverConfig?.environment.capabilities.galaxyNativeBoard !== true) {
      refreshGalaxyBoardAddress(environment.environmentId);
    }
    setReloads((count) => count + 1);
  };
  const openSettings = () => {
    void navigate({ to: "/settings" });
  };
  const handleShellOpen = (message: GalaxyShellOpenMessage) => {
    applyGalaxyShellOpenMessage(message, {
      chatOpen,
      setChatOpen: (open) => updateView({ chatOpen: open }),
      sidebar,
      openSettings,
    });
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("galaxy", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`Galaxy breadcrumb`} className="flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">{GALAXY_VIEW_NAME}</h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {environment !== null && withBoard.length > 1 ? (
            <Select
              value={environment.environmentId}
              onValueChange={(value) => {
                if (value !== null) updateView({ environmentId: value });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-auto max-w-72"
                aria-label={gt({ context: "a T3 Code server to pick" })`Environment`}
              >
                <SelectValue>{environment.label}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {withBoard.map((entry) => (
                  <SelectItem key={entry.environmentId} value={entry.environmentId}>
                    {entry.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`Reload board`}
                disabled={environment === null}
                onClick={reload}
              >
                <RotateCwIcon />
              </Button>
            }
            label={gt`Reload board`}
            side="bottom"
          />
          {sidebar ? (
            <Button
              size="sm"
              variant={sidebarOpen ? "secondary" : "outline"}
              aria-pressed={sidebarOpen}
              data-galaxy-shell-toggle="threads"
              onClick={sidebar.toggleSidebar}
            >
              <PanelLeftIcon />
              <span className="max-sm:sr-only">{gt`Threads`}</span>
            </Button>
          ) : null}
          <Button
            size="sm"
            variant={chatOpen ? "secondary" : "outline"}
            aria-pressed={chatOpen}
            data-galaxy-shell-toggle="chat"
            onClick={() => updateView({ chatOpen: !chatOpen })}
          >
            <MessagesSquareIcon />
            <span className="max-sm:sr-only">
              {gt({ context: "button that shows or hides the chat sidebar" })`Chat`}
            </span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            data-galaxy-shell-toggle="settings"
            onClick={openSettings}
          >
            <SettingsIcon />
            <span className="max-sm:sr-only">{gt`Settings`}</span>
          </Button>
        </WorkspacePageHeader>
        <div className="relative flex min-h-0 flex-1">
          <div className="min-h-0 min-w-0 flex-1">
            {environment === null ? (
              stillLoading ? (
                <div className="flex size-full items-center justify-center">
                  <Spinner />
                </div>
              ) : (
                <Empty className="size-full">
                  <EmptyHeader>
                    <EmptyTitle>
                      {connected.length === 0
                        ? gt`No environment connected`
                        : gt`No connected environment has a Galaxy board`}
                    </EmptyTitle>
                  </EmptyHeader>
                </Empty>
              )
            ) : environment.serverConfig?.environment.capabilities.galaxyNativeBoard ? (
              <GalaxyNativeBoard
                key={environment.environmentId}
                environmentId={environment.environmentId}
                reloads={reloads}
              />
            ) : (
              <BoardFrame
                key={`${environment.environmentId}:${reloads}`}
                environmentId={environment.environmentId}
                onRetry={reload}
                onOpenSettings={openSettings}
                onShellOpen={handleShellOpen}
              />
            )}
          </div>
          {chatOpen ? (
            <GalaxyChatDock overlay={narrow} onClose={() => updateView({ chatOpen: false })} />
          ) : null}
        </div>
      </div>
    </SidebarInset>
  );
}
