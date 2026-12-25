import { filterSearchableThreads } from "@t3tools/client-runtime/state/thread-search";
import { sortThreads } from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { ChevronLeftIcon, ListIcon, PlusIcon, XIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useUiStateStore } from "../../uiStateStore";
import { Button } from "../ui/button";
import { GalaxyChatView } from "./GalaxyChatView";
import {
  deriveThreadStatusKind,
  formatGalaxyThreadLabel,
  galaxyThreadKeyOf,
  GalaxyThreadList,
  ThreadStatusDot,
} from "./GalaxyThreadList";
import { GalaxyTtsControls } from "./GalaxyTtsControls";
import { speakText } from "./galaxyTts";
import { useGalaxyViewState } from "./galaxyViewState";

export interface GalaxyChatDockProps {
  /** Floats over the board, so a small screen's board does not reflow around the chat. */
  readonly overlay: boolean;
  readonly onClose: () => void;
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
 * Compact, self-contained Chat + Threads panel living inside the Galaxy Chat menu.
 * Replaces the legacy T3 ChatView/sidebar dock with fast thread switching, live status,
 * model selection, and model speed controls.
 */
export function GalaxyChatDock({
  overlay,
  onClose,
  open = true,
  headerSlot,
  onLatestAssistantText,
}: GalaxyChatDockProps) {
  const gt = useGT();
  const [view, updateView] = useGalaxyViewState();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const sortOrder = useClientSettings((settings) => settings.sidebarThreadSortOrder);
  const visitedAt = useUiStateStore((state) => state.threadLastVisitedAtById);

  const visibleThreadShells = useVisibleThreadShells(open);

  const [showThreads, setShowThreads] = useState(false);
  const [draftMode, setDraftMode] = useState(false);
  const [latestAssistantText, setLatestAssistantText] = useState<string | null>(null);

  const handleSpeakMessage = (text: string) => {
    void speakText(text, { force: true });
  };

  if (!open) return null;

  const threads = sortThreads(
    filterSearchableThreads(visibleThreadShells).filter((thread) => thread.archivedAt === null),
    sortOrder,
  );

  const visited = (thread: EnvironmentThreadShell) =>
    Date.parse(visitedAt[galaxyThreadKeyOf(thread)] ?? "") || 0;
  const lastOpened = threads.reduce<EnvironmentThreadShell | null>(
    (latest, thread) =>
      visited(thread) > (latest === null ? 0 : visited(latest)) ? thread : latest,
    null,
  );

  const selected = draftMode
    ? null
    : (threads.find((thread) => galaxyThreadKeyOf(thread) === view.chatThreadKey) ??
      lastOpened ??
      threads[0] ??
      null);

  const selectedKey = selected ? galaxyThreadKeyOf(selected) : null;
  const fallbackEnvironmentId: EnvironmentId | null =
    (view.environmentId as EnvironmentId | null) ??
    primaryEnvironmentId ??
    environments[0]?.environmentId ??
    null;
  const defaultProject =
    projects.find((project) => project.environmentId === fallbackEnvironmentId) ??
    projects[0] ??
    null;

  const handleSelectThread = (threadKey: string) => {
    setDraftMode(false);
    setShowThreads(false);
    updateView({ chatThreadKey: threadKey });
  };

  const handleNewChat = () => {
    setDraftMode(true);
    setShowThreads(false);
  };

  const handleThreadCreated = (threadKey: string) => {
    setDraftMode(false);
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

  return (
    <aside
      aria-label={gt({ context: "sidebar with a chat thread" })`Chat`}
      data-galaxy-chat-dock=""
      className={cn(
        "flex min-h-0 w-[26rem] max-w-full shrink-0 flex-col overflow-hidden border-l border-border bg-background max-sm:border-l-0",
        overlay && "absolute inset-y-0 right-0 z-10 shadow-xl max-sm:top-0",
      )}
      style={{
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
    >
      {/* Compact single-row header */}
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border/60 px-2">
        <Button
          variant={showThreads ? "secondary" : "ghost-muted"}
          size="icon-sm"
          aria-label={showThreads ? gt`Back to chat` : gt`Show chats`}
          aria-pressed={showThreads}
          onClick={() => setShowThreads((prev) => !prev)}
          data-galaxy-toggle-threads=""
        >
          {showThreads ? <ChevronLeftIcon /> : <ListIcon />}
        </Button>

        <button
          type="button"
          onClick={() => setShowThreads((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs font-medium text-foreground hover:bg-muted/60"
        >
          {showThreads ? (
            <span className="truncate">
              {gt`Chats`} ({threads.length})
            </span>
          ) : selected ? (
            <>
              <ThreadStatusDot status={deriveThreadStatusKind(selected)} />
              <span className="truncate">{formatGalaxyThreadLabel(selected, environments)}</span>
            </>
          ) : (
            <span className="truncate text-muted-foreground">{gt`New chat`}</span>
          )}
        </button>

        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={gt`New chat`}
          onClick={handleNewChat}
          data-galaxy-header-new-chat=""
        >
          <PlusIcon />
        </Button>

        {resolvedHeaderSlot ? (
          <div className="flex shrink-0 items-center" data-galaxy-header-slot="">
            {resolvedHeaderSlot}
          </div>
        ) : null}

        <Button variant="ghost-muted" size="icon-sm" aria-label={gt`Close`} onClick={onClose}>
          <XIcon />
        </Button>
      </div>

      {/* Body: either scrollable Thread List or active Chat View */}
      {showThreads ? (
        <GalaxyThreadList
          threads={threads}
          environments={environments}
          selectedThreadKey={selectedKey}
          isDraftSelected={draftMode}
          sortOrder={sortOrder}
          onSelectThread={handleSelectThread}
          onNewChat={handleNewChat}
        />
      ) : (
        <GalaxyChatView
          thread={selected}
          environmentId={selected?.environmentId ?? fallbackEnvironmentId}
          defaultProjectId={defaultProject?.id ?? null}
          onThreadCreated={handleThreadCreated}
          onLatestAssistantText={handleLatestAssistantText}
          onSpeakMessage={handleSpeakMessage}
        />
      )}
    </aside>
  );
}
