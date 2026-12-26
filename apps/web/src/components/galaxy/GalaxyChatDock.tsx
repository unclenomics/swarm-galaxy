import { filterSearchableThreads } from "@t3tools/client-runtime/state/thread-search";
import { sortThreads } from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import {
  ArrowLeftToLineIcon,
  ChevronLeftIcon,
  ExternalLinkIcon,
  ListIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useUiStateStore } from "../../uiStateStore";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { GalaxyChatView } from "./GalaxyChatView";
import {
  deriveThreadStatusKind,
  formatGalaxyThreadLabel,
  galaxyThreadViewOf,
  galaxyThreadKeyOf,
  GalaxyThreadList,
  ThreadStatusDot,
} from "./GalaxyThreadList";
import { buildGalaxyThemeStyle, useGalaxyTheme } from "./galaxyTheme";
import "./galaxyTheme.css";
import { GalaxyTtsControls } from "./GalaxyTtsControls";
import { speakText } from "./galaxyTts";
import { useGalaxyViewState } from "./galaxyViewState";

export const GALAXY_CHAT_DOCK_STORAGE_KEY = "galaxy.dock.chat";

const HIDDEN_THREADS_KEY = "galaxy.chat.hidden";
const HiddenThreadKeys = Schema.Array(Schema.String);
const NO_HIDDEN_THREADS: ReadonlyArray<string> = [];

const MIN_DOCK_WIDTH_PX = 300;
const MIN_FLOAT_HEIGHT_PX = 240;
const VIEWPORT_MARGIN_PX = 16;
const SNAP_DOCK_LEFT_PX = 16;
const DRAG_THRESHOLD_PX = 5;
const DOCKED_MAX_WIDTH_RATIO = 0.6;
const DEFAULT_DOCK_WIDTH_PX = 400;
const DEFAULT_FLOAT_OFFSET_PX = 48;
const DEFAULT_FLOAT_HEIGHT_RATIO = 0.72;

export interface GalaxyChatDockGeometry {
  readonly open?: boolean;
  readonly float: boolean;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface ViewportSize {
  readonly width: number;
  readonly height: number;
}

type ResizeEdge = "e" | "w" | "s" | "se" | "sw";

interface DragSession {
  readonly kind: "move" | "resize";
  readonly edge?: ResizeEdge;
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly originLeft: number;
  readonly originTop: number;
  readonly originW: number;
  readonly originH: number;
  readonly startedFloating: boolean;
  moved: boolean;
}

const SERVER_VIEWPORT: ViewportSize = { width: 1440, height: 900 };
let cachedViewport: ViewportSize = SERVER_VIEWPORT;

function getViewportSnapshot(): ViewportSize {
  if (typeof window === "undefined") return SERVER_VIEWPORT;
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (cachedViewport.width !== width || cachedViewport.height !== height) {
    cachedViewport = { width, height };
  }
  return cachedViewport;
}

function getViewportServerSnapshot(): ViewportSize {
  return SERVER_VIEWPORT;
}

function subscribeViewport(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("resize", callback);
  return () => window.removeEventListener("resize", callback);
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function getDefaultDockGeometry(): GalaxyChatDockGeometry {
  const vh = typeof window !== "undefined" ? window.innerHeight : SERVER_VIEWPORT.height;
  return {
    float: false,
    x: DEFAULT_FLOAT_OFFSET_PX,
    y: DEFAULT_FLOAT_OFFSET_PX,
    w: DEFAULT_DOCK_WIDTH_PX,
    h: Math.max(MIN_FLOAT_HEIGHT_PX, Math.round(vh * DEFAULT_FLOAT_HEIGHT_RATIO)),
  };
}

function loadDockGeometry(): GalaxyChatDockGeometry {
  const fallback = getDefaultDockGeometry();
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(GALAXY_CHAT_DOCK_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return fallback;
    return {
      ...(typeof parsed.open === "boolean" ? { open: parsed.open } : {}),
      float: typeof parsed.float === "boolean" ? parsed.float : fallback.float,
      x: isFiniteNumber(parsed.x) ? parsed.x : fallback.x,
      y: isFiniteNumber(parsed.y) ? parsed.y : fallback.y,
      w: isFiniteNumber(parsed.w) ? parsed.w : fallback.w,
      h: isFiniteNumber(parsed.h) ? parsed.h : fallback.h,
    };
  } catch {
    return fallback;
  }
}

function saveDockGeometry(geom: GalaxyChatDockGeometry): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GALAXY_CHAT_DOCK_STORAGE_KEY, JSON.stringify(geom));
  } catch {
    // Ignore storage failures in private browsing or restricted contexts.
  }
}

function maxDockedWidthFor(vw: number): number {
  const minW = Math.min(MIN_DOCK_WIDTH_PX, vw);
  if (vw < 640) return vw;
  return Math.max(minW, Math.min(vw - VIEWPORT_MARGIN_PX, Math.round(vw * DOCKED_MAX_WIDTH_RATIO)));
}

function clampFloatingGeometry(
  geom: GalaxyChatDockGeometry,
  viewport: ViewportSize,
): GalaxyChatDockGeometry {
  const minW = Math.min(MIN_DOCK_WIDTH_PX, viewport.width);
  const maxW = Math.max(minW, viewport.width - VIEWPORT_MARGIN_PX);
  const minH = Math.min(MIN_FLOAT_HEIGHT_PX, viewport.height);
  const maxH = Math.max(minH, viewport.height - VIEWPORT_MARGIN_PX);
  const w = clamp(Math.round(geom.w), minW, maxW);
  const h = clamp(Math.round(geom.h), minH, maxH);
  const x = clamp(Math.round(geom.x), 0, Math.max(0, viewport.width - w));
  const y = clamp(Math.round(geom.y), 0, Math.max(0, viewport.height - h));
  return { ...geom, float: true, x, y, w, h };
}

function clampDockedWidth(width: number, vw: number): number {
  const minW = Math.min(MIN_DOCK_WIDTH_PX, vw);
  return clamp(Math.round(width), minW, maxDockedWidthFor(vw));
}

function releaseCaptureSafely(target: HTMLElement, pointerId: number): void {
  try {
    if (target.hasPointerCapture(pointerId)) {
      target.releasePointerCapture(pointerId);
    }
  } catch {
    // Ignore capture release errors if the pointer already ended.
  }
}

export interface GalaxyChatDockProps {
  /** Floats over the board, so a small screen's board does not reflow around the chat. */
  readonly overlay: boolean;
  readonly draftId: number | null;
  readonly onNewChat: () => void;
  readonly onLeaveDraft: () => void;
  readonly onClose: () => void;
  readonly popoutName?: string | undefined;
  readonly onDockWindow?: (() => void) | undefined;
  readonly onPopOutWindow?: (() => Promise<boolean>) | undefined;
  /** Optional controlled open state; defaults to true when mounted. */
  readonly open?: boolean | undefined;
  /** Optional header slot where plugins like galaxyTts read-aloud toggle plug in cleanly. */
  readonly headerSlot?: ReactNode | undefined;
  /** Optional callback receiving the latest assistant text of the active thread (e.g. for TTS). */
  readonly onLatestAssistantText?:
    | ((text: string | null, threadKey?: string | null) => void)
    | undefined;
}

/**
 * Gravity Engine Chat + Threads panel docked on the left edge with full pop-out, drag,
 * snap-to-left-dock, resize, and overlay scrim behavior matching `galaxy_ui/docks.js`.
 */
export function GalaxyChatDock({
  overlay,
  draftId,
  onNewChat,
  onLeaveDraft,
  onClose,
  popoutName,
  onDockWindow,
  onPopOutWindow,
  open = true,
  headerSlot,
  onLatestAssistantText,
}: GalaxyChatDockProps) {
  const gt = useGT();
  const theme = useGalaxyTheme();
  const themeStyle = buildGalaxyThemeStyle(theme);
  const viewport = useSyncExternalStore(
    subscribeViewport,
    getViewportSnapshot,
    getViewportServerSnapshot,
  );

  const [view, updateView] = useGalaxyViewState();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const sortOrder = useClientSettings((settings) => settings.sidebarThreadSortOrder);
  const visitedAt = useUiStateStore((state) => state.threadLastVisitedAtById);

  const visibleThreadShells = useVisibleThreadShells(open);

  const [threadListOwner, setThreadListOwner] = useState<number | null>();
  const showThreads = threadListOwner === draftId;
  const setShowThreads = (show: boolean) => setThreadListOwner(show ? draftId : undefined);
  const [hiddenThreadKeys, setHiddenThreadKeys] = useLocalStorage(
    HIDDEN_THREADS_KEY,
    NO_HIDDEN_THREADS,
    HiddenThreadKeys,
  );
  const hiddenThreads = new Set(hiddenThreadKeys);
  const draftMode = draftId !== null;
  const [latestAssistantText, setLatestAssistantText] = useState<string | null>(null);
  const [geom, setGeom] = useState<GalaxyChatDockGeometry>(() => loadDockGeometry());
  const [snapToLeft, setSnapToLeft] = useState(false);
  const [activeResizeEdge, setActiveResizeEdge] = useState<ResizeEdge | null>(null);

  const threadToggleRef = useRef<HTMLButtonElement | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<DragSession | null>(null);

  const handleSpeakMessage = (text: string) => {
    void speakText(text, { force: true });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirror native fullscreen into CSS without remounting the chat
  useEffect(() => {
    if (!open) return;
    const aside = asideRef.current;
    const bridge = window.desktopBridge;
    if (!aside || !bridge?.onWindowFullscreenStateChange || !/^Win/i.test(navigator.platform)) {
      return;
    }
    const applyFullscreen = (fullscreen: boolean) =>
      aside.toggleAttribute("data-galaxy-chat-fullscreen", fullscreen);
    const unsubscribe = bridge.onWindowFullscreenStateChange(applyFullscreen, popoutName);
    applyFullscreen(popoutName === undefined && bridge.getWindowFullscreenState?.() === true);
    return () => {
      unsubscribe();
      aside.removeAttribute("data-galaxy-chat-fullscreen");
    };
  }, [open, popoutName]);

  if (!open) return null;

  const threads = sortThreads(filterSearchableThreads(visibleThreadShells), sortOrder);

  const workingThreads = threads.filter(
    (thread) => galaxyThreadViewOf(thread, hiddenThreads) === "working",
  );
  const visited = (thread: EnvironmentThreadShell) =>
    Date.parse(visitedAt[galaxyThreadKeyOf(thread)] ?? "") || 0;
  const lastOpened = workingThreads.reduce<EnvironmentThreadShell | null>(
    (latest, thread) =>
      visited(thread) > (latest === null ? 0 : visited(latest)) ? thread : latest,
    null,
  );

  const currentThread =
    threads.find((thread) => galaxyThreadKeyOf(thread) === view.chatThreadKey) ??
    lastOpened ??
    workingThreads[0] ??
    null;
  const selected = draftMode ? null : currentThread;

  const selectedKey = selected ? galaxyThreadKeyOf(selected) : null;
  const fallbackEnvironmentId: EnvironmentId | null =
    (view.environmentId as EnvironmentId | null) ??
    primaryEnvironmentId ??
    environments[0]?.environmentId ??
    null;
  const defaultProject =
    projects.find(
      (project) =>
        project.environmentId === currentThread?.environmentId &&
        project.id === currentThread.projectId,
    ) ??
    projects.find((project) => project.environmentId === fallbackEnvironmentId) ??
    (fallbackEnvironmentId === null ? projects[0] : null) ??
    null;
  const projectSettings = resolveProjectSettings(
    environments.find((entry) => entry.environmentId === defaultProject?.environmentId)
      ?.serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
    defaultProject?.id ?? null,
    defaultProject,
  ).settings;

  const floatingLayout = geom.float && !onDockWindow ? clampFloatingGeometry(geom, viewport) : null;
  const dockedWidth = clampDockedWidth(geom.w, viewport.width);

  const handleClose = () => {
    saveDockGeometry({ ...geom, open: false });
    onClose();
  };

  const handleToggleFloat = async () => {
    if (onDockWindow) {
      saveDockGeometry({ ...geom, open: true, float: false });
      onDockWindow();
      return;
    }
    if (geom.float) {
      const next: GalaxyChatDockGeometry = { ...geom, open: true, float: false };
      setGeom(next);
      saveDockGeometry(next);
      return;
    }
    if (await onPopOutWindow?.()) return;
    const nextX = geom.x < SNAP_DOCK_LEFT_PX ? DEFAULT_FLOAT_OFFSET_PX : geom.x;
    const nextY = geom.y < 8 ? DEFAULT_FLOAT_OFFSET_PX : geom.y;
    const next = clampFloatingGeometry(
      {
        ...geom,
        open: true,
        float: true,
        x: nextX,
        y: nextY,
        h:
          geom.h >= MIN_FLOAT_HEIGHT_PX
            ? geom.h
            : Math.max(
                MIN_FLOAT_HEIGHT_PX,
                Math.round(viewport.height * DEFAULT_FLOAT_HEIGHT_RATIO),
              ),
      },
      viewport,
    );
    setGeom(next);
    saveDockGeometry(next);
  };

  const handleHeaderPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, textarea, [role='button']")) return;
    const aside = asideRef.current;
    if (!aside) return;

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = aside.getBoundingClientRect();
    dragRef.current = {
      kind: "move",
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft: rect.left,
      originTop: rect.top,
      originW: rect.width,
      originH: rect.height,
      startedFloating: geom.float,
      moved: false,
    };
  };

  const computeDraggedGeometry = (
    session: DragSession,
    clientX: number,
    clientY: number,
  ): { readonly next: GalaxyChatDockGeometry; readonly rawLeft: number } => {
    const dx = clientX - session.startX;
    const dy = clientY - session.startY;
    const rawLeft = session.originLeft + dx;
    const targetH = session.startedFloating
      ? session.originH
      : Math.max(
          MIN_FLOAT_HEIGHT_PX,
          geom.h >= MIN_FLOAT_HEIGHT_PX
            ? geom.h
            : Math.round(viewport.height * DEFAULT_FLOAT_HEIGHT_RATIO),
        );
    const next = clampFloatingGeometry(
      {
        ...geom,
        open: true,
        float: true,
        x: rawLeft,
        y: session.originTop + dy,
        w: session.originW,
        h: targetH,
      },
      viewport,
    );
    return { next, rawLeft };
  };

  const handleHeaderPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragRef.current;
    if (!session || session.kind !== "move" || session.pointerId !== event.pointerId) return;
    const dx = event.clientX - session.startX;
    const dy = event.clientY - session.startY;
    if (!session.moved && Math.abs(dx) + Math.abs(dy) < DRAG_THRESHOLD_PX) return;
    session.moved = true;

    const { next, rawLeft } = computeDraggedGeometry(session, event.clientX, event.clientY);
    setSnapToLeft(rawLeft < SNAP_DOCK_LEFT_PX || next.x < SNAP_DOCK_LEFT_PX);
    setGeom(next);
  };

  const handleHeaderPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragRef.current;
    if (!session || session.kind !== "move" || session.pointerId !== event.pointerId) return;
    dragRef.current = null;
    releaseCaptureSafely(event.currentTarget, event.pointerId);
    setSnapToLeft(false);
    if (!session.moved) return;

    const { next, rawLeft } = computeDraggedGeometry(session, event.clientX, event.clientY);
    const rectLeft = asideRef.current?.getBoundingClientRect().left ?? next.x;
    const shouldDock =
      rawLeft < SNAP_DOCK_LEFT_PX || next.x < SNAP_DOCK_LEFT_PX || rectLeft < SNAP_DOCK_LEFT_PX;
    const committed: GalaxyChatDockGeometry = shouldDock ? { ...next, float: false } : next;
    setGeom(committed);
    saveDockGeometry(committed);
  };

  const handleResizePointerDown = (edge: ResizeEdge, event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const aside = asideRef.current;
    if (!aside) return;

    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setActiveResizeEdge(edge);
    const rect = aside.getBoundingClientRect();
    dragRef.current = {
      kind: "resize",
      edge,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft: rect.left,
      originTop: rect.top,
      originW: rect.width,
      originH: rect.height,
      startedFloating: geom.float,
      moved: false,
    };
  };

  const computeResizedGeometry = (
    session: DragSession,
    clientX: number,
    clientY: number,
  ): GalaxyChatDockGeometry => {
    const dx = clientX - session.startX;
    const dy = clientY - session.startY;
    const edge: ResizeEdge = session.edge ?? (session.startedFloating ? "se" : "e");
    if (session.startedFloating) {
      const minW = Math.min(MIN_DOCK_WIDTH_PX, viewport.width);
      const maxW = Math.max(minW, viewport.width - VIEWPORT_MARGIN_PX);
      const minH = Math.min(MIN_FLOAT_HEIGHT_PX, viewport.height);
      const maxH = Math.max(minH, viewport.height - VIEWPORT_MARGIN_PX);

      let nextX = session.originLeft;
      let nextW = session.originW;
      let nextH = session.originH;

      if (edge === "e" || edge === "se") {
        const maxAllowedW = Math.max(minW, Math.min(maxW, viewport.width - session.originLeft));
        nextW = clamp(Math.round(session.originW + dx), minW, maxAllowedW);
      } else if (edge === "w" || edge === "sw") {
        const originRight = session.originLeft + session.originW;
        const minAllowedLeft = Math.max(0, originRight - maxW);
        const maxAllowedLeft = Math.max(minAllowedLeft, originRight - minW);
        nextX = clamp(Math.round(session.originLeft + dx), minAllowedLeft, maxAllowedLeft);
        nextW = originRight - nextX;
      }

      if (edge === "s" || edge === "se" || edge === "sw") {
        const maxAllowedH = Math.max(minH, Math.min(maxH, viewport.height - session.originTop));
        nextH = clamp(Math.round(session.originH + dy), minH, maxAllowedH);
      }

      return clampFloatingGeometry(
        {
          ...geom,
          open: true,
          float: true,
          x: nextX,
          y: session.originTop,
          w: nextW,
          h: nextH,
        },
        viewport,
      );
    }
    return {
      ...geom,
      open: true,
      float: false,
      w: clampDockedWidth(session.originW + dx, viewport.width),
    };
  };

  const handleResizePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragRef.current;
    if (!session || session.kind !== "resize" || session.pointerId !== event.pointerId) return;
    session.moved = true;
    setGeom(computeResizedGeometry(session, event.clientX, event.clientY));
  };

  const handleResizePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragRef.current;
    if (!session || session.kind !== "resize" || session.pointerId !== event.pointerId) return;
    dragRef.current = null;
    releaseCaptureSafely(event.currentTarget, event.pointerId);
    setActiveResizeEdge(null);
    if (!session.moved) return;

    const committed = computeResizedGeometry(session, event.clientX, event.clientY);
    setGeom(committed);
    saveDockGeometry(committed);
  };

  const handleSelectThread = (threadKey: string) => {
    onLeaveDraft();
    setShowThreads(false);
    updateView({ chatThreadKey: threadKey });
  };

  const handleCloseThreads = () => {
    setShowThreads(false);
    threadToggleRef.current?.focus();
  };

  const handleSetHidden = (key: string, hidden: boolean) => {
    setHiddenThreadKeys((keys) =>
      hidden ? [...new Set([...keys, key])] : keys.filter((previous) => previous !== key),
    );
    if (hidden && view.chatThreadKey === key) updateView({ chatThreadKey: null });
  };

  const handleThreadCreated = (threadKey: string) => {
    onLeaveDraft();
    setShowThreads(false);
    updateView({ chatThreadKey: threadKey });
  };

  const handleLatestAssistantText = (text: string | null) => {
    setLatestAssistantText(text);
    onLatestAssistantText?.(text, selectedKey);
  };

  const resolvedHeaderSlot =
    headerSlot !== undefined ? (
      headerSlot
    ) : (
      <GalaxyTtsControls latestAssistantText={latestAssistantText} />
    );

  const geomStyle: CSSProperties = floatingLayout
    ? {
        position: "fixed",
        left: `${floatingLayout.x}px`,
        top: `${floatingLayout.y}px`,
        bottom: "auto",
        width: `${floatingLayout.w}px`,
        height: `${floatingLayout.h}px`,
        zIndex: 50,
        borderWidth: "1px",
        borderStyle: "solid",
        borderColor: "var(--line-strong)",
      }
    : {
        left: 0,
        top: 0,
        width: onDockWindow ? "100%" : `${dockedWidth}px`,
        height: "100%",
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
      };

  const isFloating = floatingLayout !== null;
  const showScrim = overlay && !isFloating;
  const toggleThreadsLabel = showThreads ? gt`Back to chat` : gt`Show chats`;
  const canDock = isFloating || Boolean(onDockWindow);
  const toggleFloatLabel = canDock ? gt`Dock on the left` : gt`Pop out into a movable window`;

  return (
    <>
      {showScrim ? (
        <div
          // oxlint-disable-next-line shadcn/no-unknown-classes -- GE dock scrim classes are defined in ./galaxyTheme.css
          className="ge-theme-root ge-dock-scrim absolute inset-0"
          data-ge-theme={theme.id}
          data-galaxy-dock-scrim=""
          aria-hidden="true"
          style={themeStyle}
          onClick={handleClose}
          onPointerDown={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
        />
      ) : null}

      <aside
        ref={asideRef}
        aria-label={gt({ context: "sidebar with a chat thread" })`Chat`}
        data-galaxy-chat-dock=""
        data-ge-theme={theme.id}
        data-galaxy-dock-floating={isFloating ? "true" : "false"}
        data-galaxy-dock-snap={snapToLeft ? "true" : undefined}
        className={cn(
          // oxlint-disable-next-line shadcn/no-unknown-classes -- GE dock shell classes are defined in ./galaxyTheme.css
          "ge-theme-root ge-dock flex min-h-0 max-w-full shrink-0 flex-col overflow-hidden",
          isFloating
            ? // oxlint-disable-next-line shadcn/no-unknown-classes -- .ge-dock.floating selector is defined in ./galaxyTheme.css
              "floating fixed z-50"
            : overlay
              ? "absolute inset-y-0 left-0 z-40 border-r"
              : "relative left-0 top-0 h-full border-r",
        )}
        style={{ ...themeStyle, ...geomStyle }}
      >
        {/* Draggable header bar */}
        <div
          // oxlint-disable-next-line shadcn/no-unknown-classes -- .ge-dock-head selector is defined in ./galaxyTheme.css
          className="ge-dock-head flex h-10 shrink-0 cursor-move select-none touch-none items-center gap-1 px-2"
          onPointerDown={onDockWindow ? undefined : handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={handleHeaderPointerUp}
          onPointerCancel={handleHeaderPointerUp}
        >
          <SharedTooltipTrigger
            side="bottom"
            label={toggleThreadsLabel}
            render={
              <button
                type="button"
                // oxlint-disable-next-line shadcn/no-unknown-classes -- .ge-dock-btn selector is defined in ./galaxyTheme.css
                className="ge-dock-btn inline-flex size-7 shrink-0 items-center justify-center"
                ref={threadToggleRef}
                aria-label={toggleThreadsLabel}
                aria-pressed={showThreads}
                data-active={showThreads ? "true" : undefined}
                onClick={() => setShowThreads(!showThreads)}
                data-galaxy-toggle-threads=""
              >
                {showThreads ? (
                  <ChevronLeftIcon className="size-3.5" aria-hidden="true" />
                ) : (
                  <ListIcon className="size-3.5" aria-hidden="true" />
                )}
              </button>
            }
          />

          <button
            type="button"
            onClick={() => setShowThreads(!showThreads)}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs font-medium text-foreground hover:bg-accent"
          >
            {showThreads ? (
              <span className="truncate">{gt`Chats`}</span>
            ) : selected ? (
              <>
                <ThreadStatusDot status={deriveThreadStatusKind(selected)} />
                <span className="truncate">{formatGalaxyThreadLabel(selected, environments)}</span>
              </>
            ) : (
              <span className="truncate text-muted-foreground">{gt`New chat`}</span>
            )}
          </button>

          <SharedTooltipTrigger
            side="bottom"
            label={gt`New chat`}
            render={
              <button
                type="button"
                // oxlint-disable-next-line shadcn/no-unknown-classes -- .ge-dock-btn selector is defined in ./galaxyTheme.css
                className="ge-dock-btn inline-flex size-7 shrink-0 items-center justify-center"
                aria-label={gt`New chat`}
                onClick={onNewChat}
                data-galaxy-header-new-chat=""
              >
                <PlusIcon className="size-3.5" aria-hidden="true" />
              </button>
            }
          />

          {resolvedHeaderSlot ? (
            <div className="flex shrink-0 items-center" data-galaxy-header-slot="">
              {resolvedHeaderSlot}
            </div>
          ) : null}

          <SharedTooltipTrigger
            side="bottom"
            label={toggleFloatLabel}
            render={
              <button
                type="button"
                // oxlint-disable-next-line shadcn/no-unknown-classes -- .ge-dock-btn selector is defined in ./galaxyTheme.css
                className="ge-dock-btn inline-flex h-7 shrink-0 items-center gap-1 px-1.5 text-3xs font-bold tracking-wider uppercase"
                aria-label={toggleFloatLabel}
                aria-pressed={canDock}
                data-galaxy-dock-float=""
                onClick={() => void handleToggleFloat()}
              >
                {canDock ? (
                  <>
                    <ArrowLeftToLineIcon className="size-3 shrink-0" aria-hidden="true" />
                    <span>{gt`DOCK`}</span>
                  </>
                ) : (
                  <>
                    <ExternalLinkIcon className="size-3 shrink-0" aria-hidden="true" />
                    <span>{gt`POP OUT`}</span>
                  </>
                )}
              </button>
            }
          />

          <SharedTooltipTrigger
            side="bottom"
            label={gt`Close chat`}
            render={
              <button
                type="button"
                // oxlint-disable-next-line shadcn/no-unknown-classes -- .ge-dock-btn selector is defined in ./galaxyTheme.css
                className="ge-dock-btn inline-flex size-7 shrink-0 items-center justify-center"
                aria-label={gt`Close chat`}
                data-galaxy-dock-close=""
                onClick={handleClose}
              >
                <XIcon className="size-3.5" aria-hidden="true" />
              </button>
            }
          />
        </div>

        {/* Body: either scrollable Thread List or active Chat View */}
        {/* oxlint-disable-next-line shadcn/no-unknown-classes -- .ge-dock-body selector is defined in ./galaxyTheme.css */}
        <div className="ge-dock-body flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className={showThreads ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
            <GalaxyThreadList
              threads={threads}
              environments={environments}
              selectedThreadKey={selectedKey}
              isDraftSelected={draftMode}
              sortOrder={sortOrder}
              visible={showThreads}
              hiddenThreads={hiddenThreads}
              onSetHidden={handleSetHidden}
              onSelectThread={handleSelectThread}
              onNewChat={onNewChat}
              onClose={handleCloseThreads}
            />
          </div>
          {!showThreads && (
            <GalaxyChatView
              key={draftId === null ? selectedKey : `draft:${draftId}`}
              thread={selected}
              environmentId={
                selected?.environmentId ?? defaultProject?.environmentId ?? fallbackEnvironmentId
              }
              defaultProjectId={defaultProject?.id ?? null}
              preferredModelSelection={projectSettings.defaultModelSelection ?? null}
              lastModelSelection={currentThread?.modelSelection ?? null}
              focusComposer={draftMode}
              onThreadCreated={handleThreadCreated}
              onLatestAssistantText={handleLatestAssistantText}
              onSpeakMessage={handleSpeakMessage}
            />
          )}
        </div>

        {/* Resize handles: multi-edge + diagonal-hatched corner grips when floating, right edge when docked */}
        {onDockWindow ? null : isFloating ? (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={gt`Resize chat window right edge`}
              data-galaxy-dock-resize="e"
              data-dragging={activeResizeEdge === "e" ? "true" : undefined}
              // oxlint-disable-next-line shadcn/no-unknown-classes -- GE dock resize handle classes are defined in ./galaxyTheme.css
              className="ge-dock-resize ge-dock-resize-e touch-none"
              onPointerDown={(event) => handleResizePointerDown("e", event)}
              onPointerMove={handleResizePointerMove}
              onPointerUp={handleResizePointerUp}
              onPointerCancel={handleResizePointerUp}
            />
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={gt`Resize chat window left edge`}
              data-galaxy-dock-resize="w"
              data-dragging={activeResizeEdge === "w" ? "true" : undefined}
              // oxlint-disable-next-line shadcn/no-unknown-classes -- GE dock resize handle classes are defined in ./galaxyTheme.css
              className="ge-dock-resize ge-dock-resize-w touch-none"
              onPointerDown={(event) => handleResizePointerDown("w", event)}
              onPointerMove={handleResizePointerMove}
              onPointerUp={handleResizePointerUp}
              onPointerCancel={handleResizePointerUp}
            />
            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label={gt`Resize chat window bottom edge`}
              data-galaxy-dock-resize="s"
              data-dragging={activeResizeEdge === "s" ? "true" : undefined}
              // oxlint-disable-next-line shadcn/no-unknown-classes -- GE dock resize handle classes are defined in ./galaxyTheme.css
              className="ge-dock-resize ge-dock-resize-s touch-none"
              onPointerDown={(event) => handleResizePointerDown("s", event)}
              onPointerMove={handleResizePointerMove}
              onPointerUp={handleResizePointerUp}
              onPointerCancel={handleResizePointerUp}
            />
            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label={gt`Resize chat window from bottom-left corner`}
              data-galaxy-dock-resize="sw"
              data-dragging={activeResizeEdge === "sw" ? "true" : undefined}
              // oxlint-disable-next-line shadcn/no-unknown-classes -- GE dock resize handle classes are defined in ./galaxyTheme.css
              className="ge-dock-resize ge-dock-resize-sw touch-none"
              onPointerDown={(event) => handleResizePointerDown("sw", event)}
              onPointerMove={handleResizePointerMove}
              onPointerUp={handleResizePointerUp}
              onPointerCancel={handleResizePointerUp}
            />
            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label={gt`Resize chat window`}
              data-galaxy-dock-grip=""
              data-galaxy-dock-resize="se"
              data-dragging={activeResizeEdge === "se" ? "true" : undefined}
              // oxlint-disable-next-line shadcn/no-unknown-classes -- GE dock corner grip classes are defined in ./galaxyTheme.css
              className="ge-dock-grip ge-dock-resize-se touch-none"
              onPointerDown={(event) => handleResizePointerDown("se", event)}
              onPointerMove={handleResizePointerMove}
              onPointerUp={handleResizePointerUp}
              onPointerCancel={handleResizePointerUp}
            />
          </>
        ) : (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={gt`Resize chat panel`}
            data-galaxy-dock-grip=""
            data-galaxy-dock-resize="e"
            data-dragging={activeResizeEdge === "e" ? "true" : undefined}
            // oxlint-disable-next-line shadcn/no-unknown-classes -- .ge-dock-grip selector is defined in ./galaxyTheme.css
            className="ge-dock-grip touch-none"
            onPointerDown={(event) => handleResizePointerDown("e", event)}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
          />
        )}
      </aside>
    </>
  );
}
