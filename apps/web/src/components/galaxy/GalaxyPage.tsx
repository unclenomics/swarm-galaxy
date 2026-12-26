import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { MessagesSquareIcon, PlusIcon, RotateCwIcon, SettingsIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { resolvePostMessageOrigin } from "../../lib/gamepadNav";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { GALAXY_VIEW_NAME, useGalaxyBoardAddress } from "../../state/galaxy";
import { Button } from "../ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { GalaxyBoardDictation } from "./GalaxyBoardDictation";
import { GalaxyChatDock } from "./GalaxyChatDock";
import { GalaxyFpsCounter } from "./GalaxyFpsCounter";
import { GalaxyWindow, GalaxyWindowBar, useGalaxyWindows } from "./GalaxyWindows";
import {
  applyGalaxyShellOpenMessage,
  isTrustedGalaxyFrameEvent,
  parseGalaxyBoardStatusMessage,
  parseGalaxyShellOpenMessage,
  type GalaxyShellOpenMessage,
} from "./galaxyShell";
import { createAutoReadTracker, getTtsEnabled, speakText, type AutoReadTracker } from "./galaxyTts";
import { useGalaxyViewState } from "./galaxyViewState";

/** The board keeps its whole width below this; the chat opens over the side of it on request. */
const COLLAPSE_CHAT_BELOW_PX = 1440;
/**
 * Wait briefly for `GalaxyChatView`'s projected `latestAssistantText` to stabilize while tokens
 * stream in so auto-read does not stutter on every chunk.
 */
const AUTO_READ_DEBOUNCE_MS = 500;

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

function postThemeRequestToFrame(iframe: HTMLIFrameElement | null): void {
  if (!iframe?.contentWindow) return;
  try {
    const targetOrigin = resolvePostMessageOrigin(iframe.src, window.location.href);
    iframe.contentWindow.postMessage({ type: "sg-theme-request" }, targetOrigin);
  } catch {
    // Ignore postMessage failures while the frame is unloading or cross-origin restricted.
  }
}

function postShellVisibilityToFrame(iframe: HTMLIFrameElement | null, hidden: boolean): void {
  if (!iframe?.contentWindow) return;
  try {
    const targetOrigin = resolvePostMessageOrigin(iframe.src, window.location.href);
    if (targetOrigin === "*") return;
    iframe.contentWindow.postMessage({ type: "sg-shell-visibility", hidden }, targetOrigin);
  } catch {
    // Ignore postMessage failures while the frame is unloading or cross-origin restricted.
  }
}

function announceNewChatSupport(frame: HTMLIFrameElement | null) {
  frame?.contentWindow?.postMessage(
    { type: "sg-shell-new-chat-ready" },
    resolvePostMessageOrigin(frame.src, window.location.href),
  );
}

function BoardFrame({
  workspace,
  environmentId,
  chatOpen,
  paused,
  onRetry,
  onOpenSettings,
  onShellOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly workspace?: "galaxy" | "backlog" | undefined;
  readonly chatOpen: boolean;
  readonly paused: boolean;
  readonly onRetry: () => void;
  readonly onOpenSettings: () => void;
  readonly onShellOpen: (message: GalaxyShellOpenMessage) => void;
}) {
  const gt = useGT();
  const address = useGalaxyBoardAddress(environmentId);
  // The first address is kept: a later ticket for the same board would only reload it.
  const [source, setSource] = useState<string | null>(null);
  if (source === null && address.status === "ready") {
    if (window.desktopBridge?.onGalaxyDisplays) {
      const url = new URL(address.url, window.location.href);
      url.searchParams.set("sgView", workspace ?? "single");
      setSource(url.href);
    } else {
      setSource(address.url);
    }
  }
  const host = useOwnerWindow();

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [unreachable, setUnreachable] = useState<{
    readonly active: boolean;
    readonly origin: string | null;
  }>({ active: false, origin: null });

  const handleShellOpen = useEffectEvent(onShellOpen);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window postMessage bridge for trusted Galaxy board shell actions and unreachable status; sg-theme-changed passes through to useGalaxyTheme
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = iframeRef.current;
      if (!isTrustedGalaxyFrameEvent(event, frame, window.location.href)) return;
      if (event.data?.type === "sg-shell-new-chat-support") {
        announceNewChatSupport(frame);
        return;
      }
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
    host.addEventListener("message", onMessage);
    return () => host.removeEventListener("message", onMessage);
  }, [host]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests the active board theme from the iframe when the chat dock opens so theme vars stay in sync
  useEffect(() => {
    if (!chatOpen) return;
    postThemeRequestToFrame(iframeRef.current);
  }, [chatOpen]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- informs the board iframe when a shell modal pauses or resumes it so idle render/poll loops can sleep
  useEffect(() => {
    postShellVisibilityToFrame(iframeRef.current, paused);
  }, [paused]);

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
      <>
        <GalaxyBoardDictation environmentId={environmentId} frameRef={iframeRef} host={host} />
        <iframe
          ref={iframeRef}
          src={source}
          title={workspace === "backlog" ? gt`Backlog` : GALAXY_VIEW_NAME}
          data-galaxy-board-frame=""
          className="size-full border-0"
          allow="clipboard-write; fullscreen; microphone; autoplay"
          onLoad={() => {
            postThemeRequestToFrame(iframeRef.current);
            announceNewChatSupport(iframeRef.current);
            if (paused) {
              postShellVisibilityToFrame(iframeRef.current, true);
            }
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
      </>
    );
  }

  return (
    <div className="flex size-full items-center justify-center">
      <Spinner />
    </div>
  );
}

export function GalaxyPage({ paused = false }: { readonly paused?: boolean } = {}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [view, updateView] = useGalaxyViewState();
  const { environments } = useEnvironments();
  const connectedIds = useConnectedEnvironmentIds();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connected = environments.filter((environment) =>
    connectedIds.includes(environment.environmentId),
  );
  // The board runs on one computer. Only servers that can serve theirs are offered; a stock T3
  // server would answer the frame with the app itself.
  const withBoard = connected.filter(
    (entry) => entry.serverConfig?.environment.capabilities.galaxyBoard === true,
  );
  const environment =
    withBoard.find((entry) => entry.environmentId === view.environmentId) ??
    withBoard.find((entry) => entry.environmentId === primaryEnvironmentId) ??
    withBoard[0] ??
    null;
  const stillLoading = connected.some((entry) => entry.serverConfig === null);
  const narrow = useMediaQuery({ max: COLLAPSE_CHAT_BELOW_PX });
  const displays = useGalaxyWindows(environment !== null);
  const chatOpen = Boolean(displays.chat) || (view.chatOpen ?? !narrow);
  const selectView = (target: "galaxy" | "chat" | "backlog") => {
    void displays.select(target, () => updateView({ chatOpen: true }));
  };
  const [reloads, setReloads] = useState(0);
  const [draftId, setDraftId] = useState<number | null>(null);
  const nextDraftId = useRef(0);
  const openNewChat = () => {
    displays.raise("chat");
    setDraftId(++nextDraftId.current);
    updateView({ chatOpen: true });
  };
  const reload = () => {
    if (environment === null) return;
    setReloads((count) => count + 1);
  };
  const openSettings = () => {
    if (displays.multiple) void window.desktopBridge?.revealWindow();
    void navigate({ to: "/settings" });
  };
  const handleShellOpen = (message: GalaxyShellOpenMessage) => {
    if (message.target === "chat" && message.open !== false && displays.raise("chat")) return;
    applyGalaxyShellOpenMessage(message, {
      chatOpen,
      setChatOpen: (open) => updateView({ chatOpen: open }),
      openSettings,
      openNewChat,
    });
  };

  const autoReadTrackerRef = useRef<AutoReadTracker | null>(null);
  const autoReadTimerRef = useRef<number | null>(null);

  const getAutoReadTracker = () => {
    autoReadTrackerRef.current ??= createAutoReadTracker();
    return autoReadTrackerRef.current;
  };

  const clearAutoReadTimer = () => {
    if (autoReadTimerRef.current !== null) {
      window.clearTimeout(autoReadTimerRef.current);
      autoReadTimerRef.current = null;
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears pending auto-read debounce timer and resets tracker when chat dock closes or unmounts
  useEffect(() => {
    if (!chatOpen) {
      if (autoReadTimerRef.current !== null) {
        window.clearTimeout(autoReadTimerRef.current);
        autoReadTimerRef.current = null;
      }
      autoReadTrackerRef.current?.reset();
    }
    return () => {
      if (autoReadTimerRef.current !== null) {
        window.clearTimeout(autoReadTimerRef.current);
        autoReadTimerRef.current = null;
      }
    };
  }, [chatOpen]);

  const handleLatestAssistantText = (text: string | null, threadKey?: string | null) => {
    const tracker = getAutoReadTracker();
    clearAutoReadTimer();
    const resolvedThreadKey = threadKey !== undefined ? threadKey : view.chatThreadKey;

    // Prime immediately when an existing reply is already present on mount so a quick
    // follow-up reply is not accidentally swallowed as the initial observation.
    if (!tracker.isInitialized() && text !== null && text.trim().length > 0) {
      tracker.observe(text, { threadKey: resolvedThreadKey, enabled: false });
      return;
    }

    autoReadTimerRef.current = window.setTimeout(() => {
      autoReadTimerRef.current = null;
      const nextToSpeak = tracker.observe(text, {
        threadKey: resolvedThreadKey,
        enabled: getTtsEnabled(),
      });
      if (nextToSpeak) {
        void speakText(nextToSpeak);
      }
    }, AUTO_READ_DEBOUNCE_MS);
  };

  const chat = chatOpen ? (
    <GalaxyChatDock
      overlay={!displays.chat && narrow}
      draftId={draftId}
      onNewChat={openNewChat}
      onLeaveDraft={() => setDraftId((current) => (current === draftId ? null : current))}
      onClose={() => {
        displays.chat?.window.close();
        updateView({ chatOpen: false });
      }}
      onDockWindow={
        displays.chat
          ? () => {
              displays.chat?.window.close();
              updateView({ chatOpen: true });
              void window.desktopBridge?.revealWindow();
            }
          : undefined
      }
      onLatestAssistantText={handleLatestAssistantText}
    />
  ) : null;

  return (
    <SidebarInset
      {...workspaceAreaProps("galaxy", 1)}
      className="h-dvh min-h-0 w-full overflow-hidden overscroll-y-none"
    >
      {displays.multiple ? <GalaxyWindowBar view="galaxy" select={selectView} /> : null}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background sm:flex-row">
        {/* Phone shell bar (<640px): the mobile SWARM CONTROL board has no Chat/Settings rail,
            so phones need direct toggles while desktop & Steam Deck stay headerless. */}
        <header
          data-galaxy-phone-bar=""
          className="flex shrink-0 items-center gap-1.5 border-b border-border bg-background px-3 py-1.5 sm:hidden"
          style={{ paddingTop: "calc(0.375rem + env(safe-area-inset-top))" }}
        >
          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
            {GALAXY_VIEW_NAME}
          </span>
          {environment !== null && withBoard.length > 1 ? (
            <Select
              value={environment.environmentId}
              onValueChange={(value) => {
                if (value !== null) updateView({ environmentId: value });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-auto min-w-0 max-w-36"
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
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Reload board`}
            disabled={environment === null}
            onClick={reload}
          >
            <RotateCwIcon />
          </Button>
          <Button
            size="sm"
            variant={chatOpen ? "secondary" : "outline"}
            aria-pressed={chatOpen}
            data-galaxy-shell-toggle="chat"
            onClick={() => {
              if (!displays.raise("chat")) updateView({ chatOpen: !chatOpen });
            }}
          >
            <MessagesSquareIcon />
            <span>{gt({ context: "button that shows or hides the chat sidebar" })`Chat`}</span>
          </Button>
          <Button size="icon-sm" variant="outline" aria-label={gt`New chat`} onClick={openNewChat}>
            <PlusIcon />
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={gt`Settings`}
            data-galaxy-shell-toggle="settings"
            onClick={openSettings}
          >
            <SettingsIcon />
          </Button>
        </header>
        {displays.chat ? (
          <GalaxyWindow pane={displays.chat} view="chat" select={selectView}>
            {chat}
          </GalaxyWindow>
        ) : (
          chat
        )}
        {displays.backlog && environment ? (
          <GalaxyWindow pane={displays.backlog} view="backlog" select={selectView}>
            <BoardFrame
              key={`backlog:${environment.environmentId}:${reloads}`}
              workspace="backlog"
              environmentId={environment.environmentId}
              chatOpen={false}
              paused={paused}
              onRetry={reload}
              onOpenSettings={openSettings}
              onShellOpen={handleShellOpen}
            />
          </GalaxyWindow>
        ) : null}
        <div className="relative min-h-0 min-w-0 flex-1">
          {environment !== null && withBoard.length > 1 ? (
            <div className="absolute top-2 right-2 z-10 hidden rounded-md bg-background/85 shadow-sm backdrop-blur-sm sm:block">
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
            </div>
          ) : null}
          {environment === null || !displays.ready ? (
            stillLoading || (environment !== null && !displays.ready) ? (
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
                <EmptyContent>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button size="sm" variant="default" onClick={() => window.location.reload()}>
                      <RotateCwIcon />
                      {gt`Retry`}
                    </Button>
                    <Button size="sm" variant="outline" onClick={openSettings}>
                      <SettingsIcon />
                      {gt`Settings`}
                    </Button>
                  </div>
                </EmptyContent>
              </Empty>
            )
          ) : (
            <BoardFrame
              key={`${environment.environmentId}:${reloads}`}
              workspace={displays.multiple ? "galaxy" : undefined}
              environmentId={environment.environmentId}
              chatOpen={chatOpen}
              paused={paused}
              onRetry={reload}
              onOpenSettings={openSettings}
              onShellOpen={handleShellOpen}
            />
          )}
        </div>
        <GalaxyFpsCounter paused={paused} />
      </div>
    </SidebarInset>
  );
}
