import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { sortThreads } from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SidebarThreadSortOrder } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";

export type GalaxyThreadStatusKind = "running" | "waiting" | "error" | "idle";

export interface GalaxyThreadStatusSummary {
  readonly running: number;
  readonly waiting: number;
  readonly error: number;
  readonly idle: number;
}

export interface GalaxyThreadEnvironmentLabel {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

const RUNNING_STATUSES = new Set(["preparing", "queued", "starting", "running"]);
const ERROR_STATUSES = new Set(["failed", "error"]);

/** Maps a thread shell's runtime state to a compact status dot category. */
export function deriveThreadStatusKind(
  thread: Pick<EnvironmentThreadShell, "hasPendingApprovals" | "hasPendingUserInput" | "source">,
): GalaxyThreadStatusKind {
  if (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.source.pendingRuntimeRequest !== null ||
    thread.source.status === "waiting"
  ) {
    return "waiting";
  }
  if (RUNNING_STATUSES.has(thread.source.status)) {
    return "running";
  }
  if (ERROR_STATUSES.has(thread.source.status)) {
    return "error";
  }
  return "idle";
}

/** Counts live status categories across unarchived threads for the compact status strip. */
export function summarizeGalaxyThreadStatuses(
  threads: ReadonlyArray<
    Pick<EnvironmentThreadShell, "hasPendingApprovals" | "hasPendingUserInput" | "source"> & {
      readonly archivedAt?: EnvironmentThreadShell["archivedAt"];
    }
  >,
): GalaxyThreadStatusSummary {
  let running = 0;
  let waiting = 0;
  let error = 0;
  let idle = 0;

  for (const thread of threads) {
    if (thread.archivedAt != null) continue;
    switch (deriveThreadStatusKind(thread)) {
      case "running":
        running += 1;
        break;
      case "waiting":
        waiting += 1;
        break;
      case "error":
        error += 1;
        break;
      case "idle":
        idle += 1;
        break;
    }
  }

  return { running, waiting, error, idle };
}

/** Formats an ISO timestamp from `EnvironmentThreadShell.updatedAt` as a compact relative age. */
export function formatRelativeThreadTimestamp(
  isoTimestamp: string | null | undefined,
  nowMs: number = Date.now(),
): string | null {
  if (!isoTimestamp) return null;
  const parsed = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsed)) return null;
  const diffSeconds = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSeconds < 60) return "now";
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d`;
  if (diffDays < 30) return `${Math.floor(diffDays / 7)}w`;
  if (diffDays < 365) return `${Math.floor(diffDays / 30)}mo`;
  return `${Math.floor(diffDays / 365)}y`;
}

export function galaxyThreadKeyOf(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id">,
): string {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

export function formatGalaxyThreadLabel(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "title">,
  environments: ReadonlyArray<GalaxyThreadEnvironmentLabel>,
): string {
  const title = thread.title.trim() || "Untitled chat";
  if (environments.length <= 1) return title;
  const server = environments.find((entry) => entry.environmentId === thread.environmentId);
  return server ? `${title} · ${server.label}` : title;
}

/** Filters unarchived threads by query and orders them using the user's thread sort order. */
export function filterAndSortGalaxyThreads<T extends EnvironmentThreadShell>(
  threads: ReadonlyArray<T>,
  query: string,
  sortOrder: SidebarThreadSortOrder = "updated_at",
): ReadonlyArray<T> {
  const trimmed = query.trim().toLowerCase();
  const active = threads.filter((thread) => thread.archivedAt === null);
  const filtered =
    trimmed.length === 0
      ? active
      : active.filter((thread) => {
          const haystack = [
            thread.title,
            thread.id,
            thread.branch ?? "",
            thread.source.latestVisibleMessage?.text ?? "",
          ]
            .join(" ")
            .toLowerCase();
          return haystack.includes(trimmed);
        });
  return sortThreads(filtered, sortOrder);
}

export function ThreadStatusDot({
  status,
  className,
}: {
  readonly status: GalaxyThreadStatusKind;
  readonly className?: string;
}) {
  return (
    <span
      aria-label={status}
      data-thread-status={status}
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        status === "running" && "animate-pulse bg-success ring-2 ring-success/30",
        status === "waiting" && "bg-warning",
        status === "error" && "bg-error",
        status === "idle" && "bg-muted-foreground/40",
        className,
      )}
    />
  );
}

export interface GalaxyThreadListProps {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environments: ReadonlyArray<GalaxyThreadEnvironmentLabel>;
  readonly selectedThreadKey: string | null;
  readonly isDraftSelected: boolean;
  readonly sortOrder: SidebarThreadSortOrder;
  readonly onSelectThread: (threadKey: string) => void;
  readonly onNewChat: () => void;
}

export function GalaxyThreadList({
  threads,
  environments,
  selectedThreadKey,
  isDraftSelected,
  sortOrder,
  onSelectThread,
  onNewChat,
}: GalaxyThreadListProps) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const filterInputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const visibleThreads = filterAndSortGalaxyThreads(threads, query, sortOrder);
  const statusSummary = summarizeGalaxyThreadStatuses(threads);
  const hasLiveStatusCounts =
    statusSummary.running > 0 || statusSummary.waiting > 0 || statusSummary.error > 0;

  const focusThreadAt = (index: number) => {
    if (visibleThreads.length === 0) return;
    const wrapped = (index + visibleThreads.length) % visibleThreads.length;
    itemRefs.current[wrapped]?.focus();
  };

  const handleFilterKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && query.length > 0) {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
      return;
    }
    if (event.key === "ArrowDown" && visibleThreads.length > 0) {
      event.preventDefault();
      focusThreadAt(0);
      return;
    }
    if (event.key === "ArrowUp" && visibleThreads.length > 0) {
      event.preventDefault();
      focusThreadAt(visibleThreads.length - 1);
    }
  };

  const handleThreadKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusThreadAt(index + 1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      focusThreadAt(index - 1);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      focusThreadAt(0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      focusThreadAt(visibleThreads.length - 1);
      return;
    }
    if (event.key === "Escape" && query.length > 0) {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
      filterInputRef.current?.focus();
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background" data-galaxy-thread-list="">
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-border/60 p-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex min-w-0 flex-1 items-center">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground"
            />
            <input
              ref={filterInputRef}
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={handleFilterKeyDown}
              placeholder={gt`Filter chats...`}
              aria-label={gt`Filter chats`}
              className="h-7 w-full rounded-md border border-border/70 bg-muted/40 pr-6 pl-7 text-xs text-foreground placeholder:text-muted-foreground/70 focus:border-ring focus:outline-none"
            />
            {query.length > 0 ? (
              <button
                type="button"
                aria-label={gt`Clear filter`}
                onClick={() => {
                  setQuery("");
                  filterInputRef.current?.focus();
                }}
                className="absolute right-1.5 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            ) : null}
          </div>
          <Button
            size="xs"
            variant={isDraftSelected ? "secondary" : "default"}
            className="shrink-0"
            onClick={onNewChat}
            data-galaxy-new-chat=""
          >
            <PlusIcon className="size-3.5" />
            <span>{gt`New`}</span>
          </Button>
        </div>

        {hasLiveStatusCounts ? (
          <div
            className="flex flex-wrap items-center gap-1.5 text-3xs font-medium"
            data-galaxy-status-summary=""
            role="status"
            aria-live="polite"
          >
            {statusSummary.running > 0 ? (
              <span
                data-galaxy-status-pill="running"
                className="inline-flex items-center gap-1 rounded-full border border-success/30 bg-success/10 px-1.5 py-0.5 text-success"
              >
                <ThreadStatusDot status="running" className="size-1.5" />
                <span>{gt`${{ count: statusSummary.running }} running`}</span>
              </span>
            ) : null}
            {statusSummary.waiting > 0 ? (
              <span
                data-galaxy-status-pill="waiting"
                className="inline-flex items-center gap-1 rounded-full border border-warning/30 bg-warning/10 px-1.5 py-0.5 text-warning"
              >
                <ThreadStatusDot status="waiting" className="size-1.5" />
                <span>{gt`${{ count: statusSummary.waiting }} waiting`}</span>
              </span>
            ) : null}
            {statusSummary.error > 0 ? (
              <span
                data-galaxy-status-pill="error"
                className="inline-flex items-center gap-1 rounded-full border border-error/30 bg-error/10 px-1.5 py-0.5 text-error"
              >
                <ThreadStatusDot status="error" className="size-1.5" />
                <span>{gt`${{ count: statusSummary.error }} err`}</span>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {visibleThreads.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-3 py-8 text-center">
            <p className="text-xs text-muted-foreground">
              {query.trim().length > 0 ? gt`No chats match your filter.` : gt`No chats yet.`}
            </p>
            <Button size="xs" variant="outline" onClick={onNewChat}>
              <PlusIcon className="size-3.5" />
              <span>{gt`Start new chat`}</span>
            </Button>
          </div>
        ) : (
          <ul className="flex flex-col gap-0.5" role="listbox" aria-label={gt`Chats`}>
            {visibleThreads.map((thread, index) => {
              const key = galaxyThreadKeyOf(thread);
              const active = !isDraftSelected && key === selectedThreadKey;
              const status = deriveThreadStatusKind(thread);
              const preview = thread.source.latestVisibleMessage?.text?.trim() ?? "";
              const label = formatGalaxyThreadLabel(thread, environments);
              const relativeUpdatedAt = formatRelativeThreadTimestamp(thread.updatedAt);
              return (
                <li key={key}>
                  <button
                    ref={(node) => {
                      itemRefs.current[index] = node;
                    }}
                    type="button"
                    role="option"
                    aria-selected={active}
                    aria-current={active ? "true" : undefined}
                    onClick={() => onSelectThread(key)}
                    onKeyDown={(event) => handleThreadKeyDown(event, index)}
                    className={cn(
                      "flex w-full items-start gap-2 rounded-md border px-2.5 py-2 text-left transition-colors focus-visible:border-ring focus-visible:outline-none",
                      active
                        ? "border-primary/40 bg-accent/80 text-foreground"
                        : "border-transparent text-foreground/85 hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    <ThreadStatusDot status={status} className="mt-1.5" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-xs font-medium leading-tight">{label}</span>
                        {relativeUpdatedAt ? (
                          <time
                            dateTime={thread.updatedAt}
                            className="shrink-0 text-3xs leading-tight tabular-nums text-muted-foreground/75"
                          >
                            {relativeUpdatedAt}
                          </time>
                        ) : null}
                      </div>
                      {preview.length > 0 ? (
                        <div className="mt-0.5 truncate text-2xs leading-tight text-muted-foreground">
                          {preview}
                        </div>
                      ) : null}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
