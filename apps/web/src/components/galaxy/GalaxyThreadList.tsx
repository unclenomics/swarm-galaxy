import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { sortThreads } from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SidebarThreadSortOrder } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";

import { cn } from "../../lib/utils";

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

const LED_GLOW_STYLE: Record<GalaxyThreadStatusKind, { readonly boxShadow?: string }> = {
  running: { boxShadow: "0 0 6px var(--good-65)" },
  waiting: { boxShadow: "0 0 5px var(--accent-65)" },
  error: { boxShadow: "0 0 6px var(--alarm-65)" },
  idle: {},
};

const GE_BEVEL_STYLE = {
  boxShadow: "inset 0 1px 0 color-mix(in srgb, var(--ink-primary) 7%, transparent)",
} as const;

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
      style={LED_GLOW_STYLE[status]}
      className={cn(
        "inline-block size-2 shrink-0 rounded-xs",
        status === "running" && "animate-pulse bg-(--good-65)",
        status === "waiting" && "bg-(--accent-65)",
        status === "error" && "bg-(--alarm-65)",
        status === "idle" && "bg-(--line-strong)",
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
    <div
      className="flex min-h-0 flex-1 flex-col bg-(--bg-well) font-(family-name:--ge-font-ui) text-(--ink-primary)"
      data-galaxy-thread-list=""
    >
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-(--line-strong) bg-(--bg-deck) p-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex min-w-0 flex-1 items-center">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute left-2 size-3.5 text-(--ink-muted)"
            />
            <input
              ref={filterInputRef}
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={handleFilterKeyDown}
              placeholder={gt`Filter chats...`}
              aria-label={gt`Filter chats`}
              className="h-7 w-full rounded-xs border border-(--line-default) bg-(--bg-well) pr-6 pl-7 font-(family-name:--ge-font-ui) text-xs text-(--ink-primary) placeholder:text-(--ink-muted) focus:border-(--accent-65) focus:outline-none"
            />
            {query.length > 0 ? (
              <button
                type="button"
                aria-label={gt`Clear filter`}
                onClick={() => {
                  setQuery("");
                  filterInputRef.current?.focus();
                }}
                className="absolute right-1.5 cursor-pointer rounded-xs p-0.5 text-(--ink-muted) transition-colors hover:text-(--accent-65) focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--accent-65)"
              >
                <XIcon className="size-3" />
              </button>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onNewChat}
            data-galaxy-new-chat=""
            style={GE_BEVEL_STYLE}
            className={cn(
              "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-xs border px-2 font-(family-name:--ge-font-display) text-2xs font-bold tracking-wider uppercase transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--accent-65)",
              isDraftSelected
                ? "border-(--accent-65) bg-(--accent-20) text-(--accent-65)"
                : "border-(--accent-65) bg-(--accent-65) text-(--bg-void) hover:bg-(--accent-75)",
            )}
          >
            <PlusIcon className="size-3.5" />
            <span>{gt`New`}</span>
          </button>
        </div>

        {hasLiveStatusCounts ? (
          <div
            className="flex flex-wrap items-center gap-1.5 font-(family-name:--ge-font-mono) text-3xs font-semibold tracking-wider uppercase tabular-nums"
            data-galaxy-status-summary=""
            role="status"
            aria-live="polite"
          >
            {statusSummary.running > 0 ? (
              <span
                data-galaxy-status-pill="running"
                className="inline-flex items-center gap-1.5 rounded-xs border border-(--good-65) bg-(--good-20) px-1.5 py-0.5 text-(--good-65)"
              >
                <ThreadStatusDot status="running" className="size-1.5" />
                <span>{gt`${{ count: statusSummary.running }} run`}</span>
              </span>
            ) : null}
            {statusSummary.waiting > 0 ? (
              <span
                data-galaxy-status-pill="waiting"
                className="inline-flex items-center gap-1.5 rounded-xs border border-(--accent-55) bg-(--accent-20) px-1.5 py-0.5 text-(--accent-65)"
              >
                <ThreadStatusDot status="waiting" className="size-1.5" />
                <span>{gt`${{ count: statusSummary.waiting }} wait`}</span>
              </span>
            ) : null}
            {statusSummary.error > 0 ? (
              <span
                data-galaxy-status-pill="error"
                className="inline-flex items-center gap-1.5 rounded-xs border border-(--alarm-55) bg-(--alarm-20) px-1.5 py-0.5 text-(--alarm-65)"
              >
                <ThreadStatusDot status="error" className="size-1.5" />
                <span>{gt`${{ count: statusSummary.error }} err`}</span>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto bg-(--bg-well) p-1.5">
        {visibleThreads.length === 0 ? (
          <div className="mx-1 mt-6 flex flex-col items-center justify-center gap-2.5 rounded-xs border border-(--line-default) bg-(--bg-surface) px-3 py-6 text-center">
            <p className="font-(family-name:--ge-font-mono) text-2xs tracking-wider uppercase text-(--ink-muted)">
              {query.trim().length > 0 ? gt`No chats match your filter.` : gt`No chats yet.`}
            </p>
            <button
              type="button"
              onClick={onNewChat}
              style={GE_BEVEL_STYLE}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-xs border border-(--line-strong) bg-(--bg-deck) px-2.5 font-(family-name:--ge-font-display) text-2xs font-bold tracking-wider uppercase text-(--ink-primary) transition-colors hover:border-(--accent-65) hover:text-(--accent-65) focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--accent-65)"
            >
              <PlusIcon className="size-3.5" />
              <span>{gt`Start new chat`}</span>
            </button>
          </div>
        ) : (
          <ul className="flex flex-col gap-1" role="listbox" aria-label={gt`Chats`}>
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
                      "flex w-full cursor-pointer items-start gap-2 rounded-xs border border-l-2 px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--accent-65)",
                      active
                        ? "border-(--accent-55) border-l-(--accent-65) bg-(--accent-15) text-(--ink-primary)"
                        : "border-(--line-subtle) border-l-transparent bg-(--bg-surface) text-(--ink-secondary) hover:border-(--line-strong) hover:bg-(--bg-surface-2) hover:text-(--ink-primary)",
                    )}
                  >
                    <ThreadStatusDot status={status} className="mt-1.5" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-(family-name:--ge-font-display) text-xs font-semibold tracking-wide leading-tight text-(--ink-primary)">
                          {label}
                        </span>
                        {relativeUpdatedAt ? (
                          <time
                            dateTime={thread.updatedAt}
                            className="shrink-0 font-(family-name:--ge-font-mono) text-3xs leading-tight tabular-nums text-(--ink-muted)"
                          >
                            {relativeUpdatedAt}
                          </time>
                        ) : null}
                      </div>
                      {preview.length > 0 ? (
                        <div className="mt-0.5 truncate font-(family-name:--ge-font-ui) text-2xs leading-tight text-(--ink-muted)">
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
