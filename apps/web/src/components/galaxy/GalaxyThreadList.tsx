import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { sortThreads } from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SidebarThreadSortOrder } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { PlusIcon, SearchIcon } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";

import { useThreadActions } from "../../hooks/useThreadActions";
import { useServerConfigEnvironmentIds } from "../../state/entities";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";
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

export type GalaxyThreadView = "working" | "finished" | "settled" | "hidden";

const FINISHED_STATUSES = new Set<string>([
  "completed",
  "failed",
  "error",
  "interrupted",
  "cancelled",
  "rolled_back",
]);

function hasGalaxyThreadWork(thread: EnvironmentThreadShell): boolean {
  const status = deriveThreadStatusKind(thread);
  return (
    status === "running" ||
    status === "waiting" ||
    Boolean(
      thread.pendingBackgroundTasks?.length ||
      thread.hasActionableProposedPlan ||
      thread.limitRecovery?.autoResume ||
      thread.pullRequests?.some((pullRequest) => pullRequest.watch != null),
    )
  );
}

export function galaxyThreadViewOf(
  thread: EnvironmentThreadShell,
  hiddenThreads: ReadonlySet<string>,
): GalaxyThreadView {
  if (hasGalaxyThreadWork(thread)) return "working";
  if (thread.settledOverride === "settled") return "settled";
  if (hiddenThreads.has(galaxyThreadKeyOf(thread))) return "hidden";
  if (
    thread.settledOverride === "active" ||
    thread.pinnedAt != null ||
    thread.pullRequests?.some((pullRequest) => pullRequest.snapshot?.state === "open")
  )
    return "working";
  return FINISHED_STATUSES.has(thread.source.status) ? "finished" : "working";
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
  readonly visible: boolean;
  readonly hiddenThreads: ReadonlySet<string>;
  readonly onSetHidden: (key: string, hidden: boolean) => void;
  readonly onSelectThread: (threadKey: string) => void;
  readonly onNewChat: () => void;
  readonly onClose: () => void;
}

const SHELF_PAGE_SIZE = 30;
const CONTROL_CLASS =
  "min-h-8 w-full min-w-0 rounded-xs border border-(--line-default) bg-(--bg-well) px-1.5 text-xs text-(--ink-primary) focus-visible:outline-2 focus-visible:outline-(--accent-65)";
const ACTION_CLASS =
  "min-h-8 min-w-12 cursor-pointer rounded-xs px-1.5 text-xs text-(--ink-secondary) hover:bg-(--accent-15) hover:text-(--ink-primary) focus-visible:outline-2 focus-visible:outline-(--accent-65) disabled:opacity-60";

export function GalaxyThreadList({
  threads,
  environments,
  selectedThreadKey,
  isDraftSelected,
  sortOrder,
  visible,
  hiddenThreads,
  onSetHidden,
  onSelectThread,
  onNewChat,
  onClose,
}: GalaxyThreadListProps) {
  const gt = useGT();
  const { settleThread, unsettleThread } = useThreadActions();
  const serverConfigEnvironmentIds = useServerConfigEnvironmentIds();
  const [query, setQuery] = useState("");
  const [view, setView] = useState<GalaxyThreadView>("working");
  const [sort, setSort] = useState(sortOrder);
  const [groupBy, setGroupBy] = useState<"none" | "group" | "environment">("none");
  const [settledOpened, setSettledOpened] = useState(false);
  const [settledLimit, setSettledLimit] = useState(SHELF_PAGE_SIZE);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const viewRef = useRef<HTMLSelectElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const shelf = useOlderSettledShelf({
    scopes: [...serverConfigEnvironmentIds].map((environmentId) => ({
      environmentId,
      projectIds: null,
    })),
    expanded: settledOpened,
    visibleCount: settledLimit,
  });
  const inView = threads.filter((thread) => galaxyThreadViewOf(thread, hiddenThreads) === view);
  const listedSettled = settledOpened
    ? threads.filter((thread) => thread.settledOverride === "settled" && shelf.isListed(thread))
    : [];
  const olderFailed = useOlderSettledShelfGrowth(shelf, listedSettled);
  if (!visible) return null;

  const listed = view === "settled" ? inView.filter(shelf.isListed) : inView;
  const summary = view === "working" ? summarizeGalaxyThreadStatuses(listed) : null;
  const matches = filterAndSortGalaxyThreads(listed, query, sort);
  const visibleThreads =
    view === "settled" && !query.trim() ? matches.slice(0, settledLimit) : matches;
  const moreSettled =
    view === "settled" && (listed.length > settledLimit || shelf.unloadedCount(threads) > 0);

  const sections = new Map<string, { label: string; threads: EnvironmentThreadShell[] }>();
  for (const thread of visibleThreads) {
    const group = groupBy === "group" ? thread.group : null;
    const environment = environments.find((entry) => entry.environmentId === thread.environmentId);
    const key =
      groupBy === "environment"
        ? thread.environmentId
        : group
          ? `${thread.environmentId}:${group.id}`
          : "";
    const label =
      groupBy === "environment"
        ? (environment?.label ?? gt`Unknown device`)
        : (group?.name ?? gt`Ungrouped`);
    const section = sections.get(key) ?? { label, threads: [] };
    if (!sections.has(key)) sections.set(key, section);
    section.threads.push(thread);
  }

  const focusThread = (position: "first" | "last" | "previous" | "next") => {
    const buttons = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>("[data-galaxy-open-thread]") ?? [],
    );
    if (buttons.length === 0) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const index =
      position === "first"
        ? 0
        : position === "last"
          ? buttons.length - 1
          : position === "next"
            ? (current + 1) % buttons.length
            : (current <= 0 ? buttons.length : current) - 1;
    buttons[index]?.focus();
  };

  const handleKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    const target = event.target as HTMLElement;
    if (event.key === "Escape" && target.tagName !== "SELECT") {
      event.preventDefault();
      event.stopPropagation();
      if (query) setQuery("");
      else onClose();
    }
    const onSearch = target.matches("[data-galaxy-thread-search]");
    if (!onSearch && !target.matches("[data-galaxy-open-thread]")) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      focusThread(
        onSearch
          ? event.key === "ArrowDown"
            ? "first"
            : "last"
          : event.key === "ArrowDown"
            ? "next"
            : "previous",
      );
    }
    if (!onSearch && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      focusThread(event.key === "Home" ? "first" : "last");
    }
  };

  const canManageThread = (thread: EnvironmentThreadShell) =>
    serverConfigEnvironmentIds.has(thread.environmentId);
  const changeSettlement = async (thread: EnvironmentThreadShell, restore: boolean) => {
    if (pendingKey !== null) return;
    viewRef.current?.focus();
    setPendingKey(galaxyThreadKeyOf(thread));
    setError(null);
    const failure = restore
      ? gt`Could not move this chat back. Try again.`
      : gt`Could not settle this chat. Try again.`;
    try {
      const target = scopeThreadRef(thread.environmentId, thread.id);
      const result = await (restore ? unsettleThread(target) : settleThread(target));
      if (result._tag !== "Success") setError(failure);
      else if (restore) {
        onSetHidden(galaxyThreadKeyOf(thread), false);
      }
    } catch {
      setError(failure);
    } finally {
      setPendingKey(null);
    }
  };

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-(--bg-well) font-(family-name:--ge-font-ui) text-(--ink-primary)"
      data-galaxy-thread-list=""
      onKeyDown={handleKeys}
    >
      <div className="flex flex-col gap-2 border-b border-(--line-strong) bg-(--bg-deck) p-2.5">
        <div className="flex items-center gap-2">
          <div className="relative flex min-w-0 flex-1 items-center">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute left-2 size-3.5 text-(--ink-muted)"
            />
            <input
              data-galaxy-thread-search=""
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={gt`Search chats…`}
              aria-label={gt`Search chats`}
              className={cn(CONTROL_CLASS, "w-full pl-7")}
            />
          </div>
          <button
            type="button"
            onClick={onNewChat}
            aria-current={isDraftSelected ? "true" : undefined}
            data-galaxy-new-chat=""
            style={GE_BEVEL_STYLE}
            className={cn(
              ACTION_CLASS,
              "inline-flex shrink-0 items-center gap-1 border border-(--accent-65) bg-(--accent-20) text-(--accent-65)",
            )}
          >
            <PlusIcon aria-hidden="true" className="size-3.5" />
            {gt`New chat`}
          </button>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          <label className="grid min-w-0 gap-1 text-xs text-(--ink-muted)">
            {gt`Show`}
            <select
              ref={viewRef}
              className={CONTROL_CLASS}
              value={view}
              onChange={(event) => {
                const next = event.target.value as GalaxyThreadView;
                if (next === "settled") setSettledOpened(true);
                setView(next);
                setError(null);
              }}
            >
              <option value="working">{gt`Working`}</option>
              <option value="finished">{gt`Finished`}</option>
              <option value="settled">{gt`Settled`}</option>
              <option value="hidden">{gt`Hidden`}</option>
            </select>
          </label>
          <label className="grid min-w-0 gap-1 text-xs text-(--ink-muted)">
            {gt`Group by`}
            <select
              className={CONTROL_CLASS}
              value={groupBy}
              onChange={(event) => setGroupBy(event.target.value as typeof groupBy)}
            >
              <option value="none">{gt`None`}</option>
              <option value="group">{gt`Chat group`}</option>
              <option value="environment">{gt`Device`}</option>
            </select>
          </label>
          <label className="grid min-w-0 gap-1 text-xs text-(--ink-muted)">
            {gt`Sort by`}
            <select
              className={CONTROL_CLASS}
              value={sort}
              onChange={(event) => setSort(event.target.value as SidebarThreadSortOrder)}
            >
              <option value="updated_at">{gt`Last updated`}</option>
              <option value="created_at">{gt`Newest first`}</option>
            </select>
          </label>
        </div>
        {summary && (summary.running > 0 || summary.waiting > 0 || summary.error > 0) && (
          <div className="flex flex-wrap gap-2 text-xs text-(--ink-secondary)" aria-live="polite">
            {summary.running > 0 && <span>{gt`${{ count: summary.running }} running`}</span>}
            {summary.waiting > 0 && <span>{gt`${{ count: summary.waiting }} waiting`}</span>}
            {summary.error > 0 && <span>{gt`${{ count: summary.error }} failed`}</span>}
          </div>
        )}
        <details className="text-xs text-(--ink-muted)">
          <summary className="w-fit cursor-pointer rounded-xs py-1 focus-visible:outline-2 focus-visible:outline-(--accent-65)">
            {gt`What do Settle and Hide do?`}
          </summary>
          <p className="mt-1">
            {gt`Settle puts a chat in Settled and keeps its messages. It clears its pin, snooze, automatic resume, and pull request watches. Choose Restore to bring it back to Working.`}
          </p>
          <p className="mt-1">
            {gt`Hide moves a chat to Hidden on this device. Choose Show again to make it visible.`}
          </p>
        </details>
        {error && (
          <p role="alert" className="text-xs text-(--alarm-65)">
            {error}
          </p>
        )}
      </div>

      <div ref={listRef} className="p-2">
        {visibleThreads.length === 0 && !shelf.loading && (
          <p
            role="status"
            className="rounded-xs border border-(--line-default) bg-(--bg-surface) px-3 py-5 text-center text-xs text-(--ink-muted)"
          >
            {query.trim()
              ? gt`No chats in this view match your search.`
              : view === "working"
                ? gt`No chats in Working. Start a new chat or check Finished, Settled, or Hidden.`
                : view === "finished"
                  ? gt`No finished chats.`
                  : view === "settled"
                    ? gt`No settled chats loaded.`
                    : gt`No hidden chats.`}
          </p>
        )}
        {[...sections].map(([sectionKey, section]) => (
          <div key={sectionKey} className="mb-2 last:mb-0">
            {groupBy !== "none" && (
              <h3 className="px-1.5 py-1.5 text-xs font-semibold text-(--ink-muted)">
                {section.label}
              </h3>
            )}
            <ul className="grid gap-1" aria-label={groupBy === "none" ? gt`Chats` : section.label}>
              {section.threads.map((thread) => {
                const key = galaxyThreadKeyOf(thread);
                const active = !isDraftSelected && key === selectedThreadKey;
                const preview = thread.source.latestVisibleMessage?.text?.trim() ?? "";
                const relativeUpdatedAt = formatRelativeThreadTimestamp(thread.updatedAt);
                const label = formatGalaxyThreadLabel(thread, environments);
                const status = deriveThreadStatusKind(thread);
                const statusLabel =
                  status === "running"
                    ? gt`Running`
                    : status === "waiting"
                      ? gt`Waiting`
                      : status === "error"
                        ? gt`Failed`
                        : gt`Idle`;
                const busy = hasGalaxyThreadWork(thread);
                const restore = view === "settled" || view === "finished";
                return (
                  <li
                    key={key}
                    className={cn(
                      "rounded-xs border border-l-2 bg-(--bg-surface)",
                      active
                        ? "border-(--accent-55) border-l-(--accent-65)"
                        : "border-(--line-subtle) border-l-transparent",
                    )}
                  >
                    <button
                      data-galaxy-open-thread=""
                      type="button"
                      aria-label={label}
                      aria-description={statusLabel}
                      aria-current={active ? "true" : undefined}
                      onClick={() => onSelectThread(key)}
                      className="flex w-full cursor-pointer items-start gap-2 rounded-xs p-2 text-left hover:bg-(--bg-surface-2) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent-65)"
                    >
                      <ThreadStatusDot status={status} className="mt-1" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-(--ink-primary)">
                            {label}
                          </span>
                          {relativeUpdatedAt && (
                            <time
                              dateTime={thread.updatedAt}
                              className="shrink-0 text-2xs text-(--ink-muted)"
                            >
                              {relativeUpdatedAt}
                            </time>
                          )}
                        </span>
                        {preview && (
                          <span className="mt-0.5 block truncate text-2xs text-(--ink-muted)">
                            {preview}
                          </span>
                        )}
                      </span>
                    </button>
                    {!busy && (
                      <div className="flex flex-wrap justify-end gap-0.5 px-1 pb-0.5">
                        {restore && canManageThread(thread) && (
                          <button
                            type="button"
                            className={ACTION_CLASS}
                            disabled={pendingKey !== null}
                            aria-label={gt`Restore ${{ label }} to Working`}
                            onClick={() => void changeSettlement(thread, true)}
                          >
                            {gt`Restore`}
                          </button>
                        )}
                        {(view === "working" || view === "finished") && canManageThread(thread) && (
                          <button
                            type="button"
                            className={ACTION_CLASS}
                            disabled={pendingKey !== null}
                            aria-label={gt`Settle ${{ label }}`}
                            onClick={() => void changeSettlement(thread, false)}
                          >
                            {gt`Settle`}
                          </button>
                        )}
                        {view !== "settled" && (
                          <button
                            type="button"
                            className={ACTION_CLASS}
                            aria-label={
                              view === "hidden"
                                ? gt`Show ${{ label }} again`
                                : gt`Hide ${{ label }} on this device`
                            }
                            onClick={() => {
                              viewRef.current?.focus();
                              onSetHidden(key, view !== "hidden");
                            }}
                          >
                            {view === "hidden" ? gt`Show again` : gt`Hide`}
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {view === "settled" && (moreSettled || olderFailed || shelf.loading) && (
          <button
            type="button"
            className={cn(ACTION_CLASS, "mt-2 w-full border border-(--line-default)")}
            disabled={shelf.loading}
            onClick={() => {
              if (olderFailed) shelf.retry();
              else setSettledLimit((limit) => limit + SHELF_PAGE_SIZE);
            }}
          >
            {shelf.loading
              ? gt`Loading older chats…`
              : olderFailed
                ? gt`Retry loading older chats`
                : gt`Show more settled chats`}
          </button>
        )}
      </div>
    </div>
  );
}
