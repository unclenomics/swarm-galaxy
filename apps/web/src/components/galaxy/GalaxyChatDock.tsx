import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { filterSearchableThreads } from "@t3tools/client-runtime/state/thread-search";
import { sortThreads } from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, PanelLeftIcon, XIcon } from "lucide-react";

import { ComposerHandleContext } from "../../composerHandleContext";
import { useClientSettings } from "../../hooks/useSettings";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { useVisibleThreadShells } from "../../state/entities";
import { cn } from "../../lib/utils";
import { useEnvironments } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useUiStateStore } from "../../uiStateStore";
import ChatView from "../ChatView";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { useOptionalSidebar } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { useGalaxyViewState } from "./galaxyViewState";

const PICKER_LIMIT = 30;

const threadRefOf = (thread: EnvironmentThreadShell) =>
  scopeThreadRef(thread.environmentId, thread.id);
const keyOf = (thread: EnvironmentThreadShell) => scopedThreadKey(threadRefOf(thread));

/** The chat beside the board: the thread's own chat view, with a way out to the full one. */
export function GalaxyChatDock({
  overlay,
  onClose,
}: {
  /** Floats over the board, so a small screen's board does not reflow around the chat. */
  readonly overlay: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const sidebar = useOptionalSidebar();
  const [view, updateView] = useGalaxyViewState();
  const { environments } = useEnvironments();
  const sortOrder = useClientSettings((settings) => settings.sidebarThreadSortOrder);
  const visitedAt = useUiStateStore((state) => state.threadLastVisitedAtById);
  const threads = sortThreads(
    filterSearchableThreads(useVisibleThreadShells()).filter(
      (thread) => thread.archivedAt === null,
    ),
    sortOrder,
  );

  const visited = (thread: EnvironmentThreadShell) =>
    Date.parse(visitedAt[keyOf(thread)] ?? "") || 0;
  const lastOpened = threads.reduce<EnvironmentThreadShell | null>(
    (latest, thread) =>
      visited(thread) > (latest === null ? 0 : visited(latest)) ? thread : latest,
    null,
  );
  const selected =
    threads.find((thread) => keyOf(thread) === view.chatThreadKey) ?? lastOpened ?? threads[0];
  const recent = threads.slice(0, PICKER_LIMIT);
  const choices = selected && !recent.includes(selected) ? [selected, ...recent] : recent;

  const labelOf = (thread: EnvironmentThreadShell) => {
    const server = environments.find((entry) => entry.environmentId === thread.environmentId);
    return environments.length > 1 && server ? `${thread.title} · ${server.label}` : thread.title;
  };

  const openFullChat = (ref: ScopedThreadRef) =>
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });

  const panelFor = (ref: ScopedThreadRef): SideChatParentPanel => ({
    hostRef: ref,
    // The dock has no side panel or terminal; the full chat has both.
    openToolDiff: () => openFullChat(ref),
    runShellCommand: () => {
      openFullChat(ref);
      toastManager.add({ type: "info", title: gt`Commands run from the full chat` });
    },
  });

  return (
    <aside
      aria-label={gt({ context: "sidebar with a chat thread" })`Chat`}
      className={cn(
        "flex min-h-0 w-[26rem] max-w-full shrink-0 flex-col border-l border-border bg-background",
        overlay && "absolute inset-y-0 right-0 z-10 shadow-lg",
      )}
    >
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border/60 px-2">
        {sidebar ? (
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label={gt`Toggle main sidebar`}
            onClick={sidebar.toggleSidebar}
          >
            <PanelLeftIcon />
          </Button>
        ) : null}
        {selected ? (
          <Select
            value={keyOf(selected)}
            onValueChange={(value) => {
              if (value !== null) updateView({ chatThreadKey: value });
            }}
          >
            <SelectTrigger size="sm" className="min-w-0 flex-1" aria-label={gt`Thread`}>
              <SelectValue>{labelOf(selected)}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {choices.map((thread) => (
                <SelectItem key={keyOf(thread)} value={keyOf(thread)}>
                  {labelOf(thread)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : (
          <span className="flex-1" />
        )}
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={gt`Open in main view`}
          disabled={!selected}
          onClick={() => selected && openFullChat(threadRefOf(selected))}
        >
          <ArrowUpRightIcon />
        </Button>
        <Button variant="ghost-muted" size="icon-sm" aria-label={gt`Close`} onClick={onClose}>
          <XIcon />
        </Button>
      </div>
      {selected ? (
        <div key={keyOf(selected)} className="flex min-h-0 flex-1 flex-col">
          <BackgroundThreadContext value>
            <ComposerHandleContext value={null}>
              <ChatView
                environmentId={selected.environmentId}
                threadId={selected.id}
                routeKind="server"
                embedded={panelFor(threadRefOf(selected))}
              />
            </ComposerHandleContext>
          </BackgroundThreadContext>
        </div>
      ) : (
        <p className="p-4 text-sm text-muted-foreground">{gt`No threads yet`}</p>
      )}
    </aside>
  );
}
