import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderOptionDescriptor } from "@t3tools/contracts/model";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import {
  applyModelOptionChange,
  buildAvailableModelEntries,
  extractLatestAssistantText,
  extractModelSpeedControls,
  isThreadTurnActive,
  modelEntryKey,
  parseModelEntryKey,
  resolveGalaxyDraftModelSelection,
} from "./GalaxyChatView";
import {
  deriveThreadStatusKind,
  filterAndSortGalaxyThreads,
  formatGalaxyThreadLabel,
  formatRelativeThreadTimestamp,
  galaxyThreadKeyOf,
  galaxyThreadViewOf,
  summarizeGalaxyThreadStatuses,
} from "./GalaxyThreadList";

function makeThread(overrides: {
  id: string;
  environmentId?: string;
  title?: string;
  status?: EnvironmentThreadShell["source"]["status"];
  archivedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  branch?: string | null;
  hasPendingApprovals?: boolean;
  hasPendingUserInput?: boolean;
  pendingRuntimeRequest?: EnvironmentThreadShell["source"]["pendingRuntimeRequest"];
  latestVisibleMessageText?: string | null;
}): EnvironmentThreadShell {
  return {
    id: overrides.id as ThreadId,
    environmentId: (overrides.environmentId ?? "env-1") as EnvironmentId,
    title: overrides.title ?? `Thread ${overrides.id}`,
    archivedAt: overrides.archivedAt ?? null,
    createdAt: overrides.createdAt ?? "2026-12-24T10:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-12-24T10:00:00.000Z",
    branch: overrides.branch ?? null,
    hasPendingApprovals: overrides.hasPendingApprovals ?? false,
    hasPendingUserInput: overrides.hasPendingUserInput ?? false,
    source: {
      status: overrides.status ?? "idle",
      pendingRuntimeRequest: overrides.pendingRuntimeRequest ?? null,
      latestVisibleMessage: overrides.latestVisibleMessageText
        ? {
            messageId: "msg-1",
            role: "assistant",
            text: overrides.latestVisibleMessageText,
            createdAt: "2026-12-24T10:00:00.000Z",
          }
        : null,
    },
  } as unknown as EnvironmentThreadShell;
}

describe("GalaxyThreadList helpers", () => {
  it("sets terminal conversations aside while keeping active work visible", () => {
    const finished = makeThread({ id: "finished", status: "completed" });
    const waiting = makeThread({ id: "waiting", status: "failed", hasPendingUserInput: true });
    const hidden = new Set([galaxyThreadKeyOf(waiting)]);
    expect(galaxyThreadViewOf(finished, hidden)).toBe("finished");
    expect(galaxyThreadViewOf(waiting, hidden)).toBe("working");
    expect(galaxyThreadViewOf({ ...finished, settledOverride: "active" }, hidden)).toBe("working");
    expect(galaxyThreadViewOf({ ...finished, settledOverride: "settled" }, hidden)).toBe("settled");
    hidden.add(galaxyThreadKeyOf(finished));
    expect(galaxyThreadViewOf(finished, hidden)).toBe("hidden");
    expect(
      galaxyThreadViewOf(
        { ...finished, source: { ...finished.source, status: "running" } },
        hidden,
      ),
    ).toBe("working");
  });

  it("filters out archived threads, matches query across title/id/branch/preview, and sorts", () => {
    const older = makeThread({
      id: "t-1",
      title: "Fix lighting pass",
      updatedAt: "2026-12-24T10:00:00.000Z",
      createdAt: "2026-12-24T09:00:00.000Z",
      branch: "feat/lighting-core",
    });
    const newer = makeThread({
      id: "t-2",
      title: "Steam Deck layout",
      updatedAt: "2026-12-24T12:00:00.000Z",
      createdAt: "2026-12-24T08:00:00.000Z",
      latestVisibleMessageText: "Fits 1280x800 cleanly",
    });
    const archived = makeThread({
      id: "t-3",
      title: "Archived lighting thread",
      archivedAt: "2026-12-24T13:00:00.000Z",
      updatedAt: "2026-12-24T13:00:00.000Z",
    });

    const allByUpdated = filterAndSortGalaxyThreads([older, newer, archived], "", "updated_at");
    expect(allByUpdated.map((t) => t.id)).toEqual(["t-2", "t-1"]);

    const allByCreated = filterAndSortGalaxyThreads([older, newer, archived], "   ", "created_at");
    expect(allByCreated.map((t) => t.id)).toEqual(["t-1", "t-2"]);

    expect(
      filterAndSortGalaxyThreads([older, newer, archived], "LIGHTING", "updated_at").map(
        (t) => t.id,
      ),
    ).toEqual(["t-1"]);

    expect(
      filterAndSortGalaxyThreads([older, newer, archived], "feat/lighting-core", "updated_at").map(
        (t) => t.id,
      ),
    ).toEqual(["t-1"]);

    expect(
      filterAndSortGalaxyThreads([older, newer, archived], "t-2", "updated_at").map((t) => t.id),
    ).toEqual(["t-2"]);

    expect(
      filterAndSortGalaxyThreads([older, newer, archived], "1280x800", "updated_at").map(
        (t) => t.id,
      ),
    ).toEqual(["t-2"]);

    expect(filterAndSortGalaxyThreads([older, newer, archived], "nomatch", "updated_at")).toEqual(
      [],
    );
  });

  it("derives live status dot categories across all runtime and pending request states", () => {
    expect(deriveThreadStatusKind(makeThread({ id: "1", status: "preparing" }))).toBe("running");
    expect(deriveThreadStatusKind(makeThread({ id: "2", status: "queued" }))).toBe("running");
    expect(deriveThreadStatusKind(makeThread({ id: "3", status: "starting" }))).toBe("running");
    expect(deriveThreadStatusKind(makeThread({ id: "4", status: "running" }))).toBe("running");

    expect(deriveThreadStatusKind(makeThread({ id: "5", status: "waiting" }))).toBe("waiting");
    expect(
      deriveThreadStatusKind(makeThread({ id: "6", status: "running", hasPendingApprovals: true })),
    ).toBe("waiting");
    expect(
      deriveThreadStatusKind(makeThread({ id: "7", status: "running", hasPendingUserInput: true })),
    ).toBe("waiting");
    expect(
      deriveThreadStatusKind(
        makeThread({
          id: "8",
          status: "running",
          pendingRuntimeRequest: {
            id: "req-1",
            kind: "approval",
            createdAt: "2026-12-24T10:00:00.000Z",
          } as unknown as EnvironmentThreadShell["source"]["pendingRuntimeRequest"],
        }),
      ),
    ).toBe("waiting");

    expect(deriveThreadStatusKind(makeThread({ id: "9", status: "failed" as never }))).toBe(
      "error",
    );
    expect(deriveThreadStatusKind(makeThread({ id: "10", status: "error" as never }))).toBe(
      "error",
    );
    expect(deriveThreadStatusKind(makeThread({ id: "11", status: "idle" }))).toBe("idle");
    expect(deriveThreadStatusKind(makeThread({ id: "12", status: "completed" as never }))).toBe(
      "idle",
    );
  });

  it("summarizes live status counts and excludes archived threads", () => {
    expect(summarizeGalaxyThreadStatuses([])).toEqual({
      running: 0,
      waiting: 0,
      error: 0,
      idle: 0,
    });

    const summary = summarizeGalaxyThreadStatuses([
      makeThread({ id: "1", status: "running" }),
      makeThread({ id: "2", status: "queued" }),
      makeThread({ id: "3", status: "running", hasPendingApprovals: true }),
      makeThread({ id: "4", status: "failed" as never }),
      makeThread({ id: "5", status: "idle" }),
      makeThread({ id: "6", status: "running", archivedAt: "2026-12-24T12:00:00.000Z" }),
      makeThread({ id: "7", status: "error" as never, archivedAt: "2026-12-24T12:00:00.000Z" }),
    ]);

    expect(summary).toEqual({
      running: 2,
      waiting: 1,
      error: 1,
      idle: 1,
    });
  });

  it("formats compact relative timestamps cleanly across units and invalid inputs", () => {
    const now = Date.parse("2026-12-25T12:00:00.000Z");

    expect(formatRelativeThreadTimestamp("2026-12-25T11:59:30.000Z", now)).toBe("now");
    expect(formatRelativeThreadTimestamp("2026-12-25T12:05:00.000Z", now)).toBe("now");
    expect(formatRelativeThreadTimestamp("2026-12-25T11:55:00.000Z", now)).toBe("5m");
    expect(formatRelativeThreadTimestamp("2026-12-25T09:00:00.000Z", now)).toBe("3h");
    expect(formatRelativeThreadTimestamp("2026-12-23T12:00:00.000Z", now)).toBe("2d");
    expect(formatRelativeThreadTimestamp("2026-12-11T12:00:00.000Z", now)).toBe("2w");
    expect(formatRelativeThreadTimestamp("2026-09-20T12:00:00.000Z", now)).toBe("3mo");
    expect(formatRelativeThreadTimestamp("2024-12-25T12:00:00.000Z", now)).toBe("2y");
    expect(formatRelativeThreadTimestamp(null, now)).toBeNull();
    expect(formatRelativeThreadTimestamp(undefined, now)).toBeNull();
    expect(formatRelativeThreadTimestamp("not-a-timestamp", now)).toBeNull();
  });

  it("formats thread labels with environment suffix only when multiple environments exist", () => {
    const thread = makeThread({ id: "t-1", environmentId: "env-2", title: "Worker chat" });
    expect(
      formatGalaxyThreadLabel(thread, [{ environmentId: "env-2" as EnvironmentId, label: "Desk" }]),
    ).toBe("Worker chat");
    expect(
      formatGalaxyThreadLabel(thread, [
        { environmentId: "env-1" as EnvironmentId, label: "Desk" },
        { environmentId: "env-2" as EnvironmentId, label: "Laptop" },
      ]),
    ).toBe("Worker chat · Laptop");
    expect(
      formatGalaxyThreadLabel(
        makeThread({ id: "t-2", environmentId: "env-unknown", title: "   " }),
        [
          { environmentId: "env-1" as EnvironmentId, label: "Desk" },
          { environmentId: "env-2" as EnvironmentId, label: "Laptop" },
        ],
      ),
    ).toBe("Untitled chat");
    expect(galaxyThreadKeyOf(thread)).toContain("env-2");
    expect(galaxyThreadKeyOf(thread)).toContain("t-1");
  });
});

describe("GalaxyChatView model & speed helpers", () => {
  it("starts drafts with the preferred or last available model and its speed", () => {
    const instanceId = "codex-default" as ProviderInstanceId;
    const model = {
      key: modelEntryKey(instanceId, "available"),
      instanceId,
      driver: "codex" as ProviderDriverKind,
      providerLabel: "Codex",
      slug: "available",
      name: "Available",
      capabilities: null,
    };
    const last = { instanceId, model: model.slug, options: [{ id: "effort", value: "high" }] };
    const preferred = { ...last, options: [{ id: "effort", value: "low" }] };
    const unavailable = { ...preferred, model: "removed" };
    expect(resolveGalaxyDraftModelSelection([model], [preferred, last])).toEqual(preferred);
    expect(resolveGalaxyDraftModelSelection([model], [unavailable, last])).toEqual(last);
    expect(resolveGalaxyDraftModelSelection([model], [unavailable])).toEqual({
      instanceId,
      model: model.slug,
    });
    expect(resolveGalaxyDraftModelSelection([], [last])).toBeNull();
  });

  it("builds available model entries from enabled providers, deduplicates, and skips unavailable sub-providers", () => {
    const providers = [
      {
        instanceId: "claude-default" as ProviderInstanceId,
        driver: "claudeAgent" as ProviderDriverKind,
        displayName: "Claude",
        enabled: true,
        models: [
          { slug: "claude-sonnet-4-6", name: "Sonnet 4.6", isCustom: false, capabilities: null },
          {
            slug: "claude-sonnet-4-6",
            name: "Duplicate Sonnet",
            isCustom: false,
            capabilities: null,
          },
          {
            slug: "claude-opus-4-6",
            name: "Opus 4.6",
            shortName: "  Opus  ",
            isCustom: false,
            capabilities: null,
          },
        ],
      },
      {
        instanceId: "disabled-prov" as ProviderInstanceId,
        driver: "codex" as ProviderDriverKind,
        displayName: "Disabled",
        enabled: false,
        models: [{ slug: "gpt-5", name: "GPT-5", isCustom: false, capabilities: null }],
      },
      {
        instanceId: "fx-default" as ProviderInstanceId,
        driver: "fx" as ProviderDriverKind,
        displayName: "   ",
        enabled: true,
        subProviders: [
          { name: "SignedOut", unavailableReason: "Not signed in" },
          { name: "AvailableSub" },
        ],
        models: [
          {
            slug: "blocked-model",
            name: "Blocked",
            subProvider: "SignedOut",
            isCustom: false,
            capabilities: null,
          },
          {
            slug: "sub-ready-model",
            name: "Sub Ready",
            subProvider: "AvailableSub",
            isCustom: false,
            capabilities: null,
          },
          { slug: "ready-model", name: "Ready", isCustom: false, capabilities: null },
        ],
      },
    ] as unknown as ReadonlyArray<ServerProvider>;

    const entries = buildAvailableModelEntries(providers);
    expect(entries.map((entry) => entry.key)).toEqual([
      modelEntryKey("claude-default", "claude-sonnet-4-6"),
      modelEntryKey("claude-default", "claude-opus-4-6"),
      modelEntryKey("fx-default", "sub-ready-model"),
      modelEntryKey("fx-default", "ready-model"),
    ]);
    expect(entries[1]?.name).toBe("Opus");
    expect(entries[2]?.providerLabel.length).toBeGreaterThan(0);
    expect(parseModelEntryKey(entries[0]!.key)).toEqual({
      instanceId: "claude-default",
      slug: "claude-sonnet-4-6",
    });
    expect(parseModelEntryKey("inst::vendor/model:v1")).toEqual({
      instanceId: "inst",
      slug: "vendor/model:v1",
    });
    expect(parseModelEntryKey("invalid")).toBeNull();
    expect(parseModelEntryKey("::missing-instance")).toBeNull();
    expect(parseModelEntryKey("missing-slug::")).toBeNull();
    expect(parseModelEntryKey("")).toBeNull();
  });

  it("extracts thought_level, effort, reasoningEffort, variant, fastMode, and serviceTier controls", () => {
    const descriptors: ReadonlyArray<ProviderOptionDescriptor> = [
      {
        id: "thought_level",
        label: "Thought Level",
        type: "select",
        role: "reasoning",
        options: [
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium", isDefault: true },
          { id: "high", label: "High" },
        ],
      },
      {
        id: "fastMode",
        label: "Fast mode",
        type: "boolean",
        currentValue: false,
      },
      {
        id: "serviceTier",
        label: "Speed",
        type: "select",
        options: [
          { id: "default", label: "Normal", isDefault: true },
          { id: "fast", label: "Fast" },
        ],
      },
    ];

    const defaults = extractModelSpeedControls(descriptors, undefined);
    expect(defaults.reasoning?.descriptorId).toBe("thought_level");
    expect(defaults.reasoning?.currentValue).toBe("medium");
    expect(defaults.fastMode?.checked).toBe(false);
    expect(defaults.serviceTier?.currentValue).toBe("default");

    const overridden = extractModelSpeedControls(descriptors, [
      { id: "thought_level", value: "high" },
      { id: "fastMode", value: true },
      { id: "serviceTier", value: "fast" },
    ]);
    expect(overridden.reasoning?.currentValue).toBe("high");
    expect(overridden.fastMode?.checked).toBe(true);
    expect(overridden.serviceTier?.currentValue).toBe("fast");

    // Recognizes effort, reasoningEffort, and variant even without an explicit role
    for (const reasoningId of ["effort", "reasoningEffort", "variant"] as const) {
      const result = extractModelSpeedControls(
        [
          {
            id: reasoningId,
            label: "Effort",
            type: "select",
            currentValue: "low",
            options: [
              { id: "low", label: "Low" },
              { id: "max", label: "Max" },
            ],
          },
        ],
        null,
      );
      expect(result.reasoning?.descriptorId).toBe(reasoningId);
      expect(result.reasoning?.currentValue).toBe("low");
      expect(result.fastMode).toBeNull();
      expect(result.serviceTier).toBeNull();
    }

    // Falls back to first selectable choice when neither currentValue nor isDefault is set
    const fallbackResult = extractModelSpeedControls(
      [
        {
          id: "variant",
          label: "Variant",
          type: "select",
          options: [
            { id: "mini", label: "Mini" },
            { id: "pro", label: "Pro" },
          ],
        },
        {
          id: "fastMode",
          label: "Fast mode",
          type: "boolean",
          currentValue: true,
        },
      ],
      [{ id: "fastMode", value: false }],
    );
    expect(fallbackResult.reasoning?.currentValue).toBe("mini");
    expect(fallbackResult.fastMode?.checked).toBe(false);

    // Empty descriptors produce null controls
    expect(extractModelSpeedControls([], undefined)).toEqual({
      reasoning: null,
      fastMode: null,
      serviceTier: null,
    });
  });

  it("applies and removes model option selections immutably", () => {
    const initial = [{ id: "reasoningEffort", value: "medium" }];
    const updated = applyModelOptionChange(initial, "reasoningEffort", "high");
    expect(updated).toEqual([{ id: "reasoningEffort", value: "high" }]);
    expect(initial).toEqual([{ id: "reasoningEffort", value: "medium" }]);

    const added = applyModelOptionChange(updated, "fastMode", true);
    expect(added).toEqual([
      { id: "reasoningEffort", value: "high" },
      { id: "fastMode", value: true },
    ]);

    const removed = applyModelOptionChange(added, "fastMode", undefined);
    expect(removed).toEqual([{ id: "reasoningEffort", value: "high" }]);

    expect(applyModelOptionChange(undefined, "serviceTier", "fast")).toEqual([
      { id: "serviceTier", value: "fast" },
    ]);
    expect(applyModelOptionChange(null, "serviceTier", undefined)).toEqual([]);
  });

  it("detects active turn statuses and extracts the latest assistant text", () => {
    expect(isThreadTurnActive("preparing")).toBe(true);
    expect(isThreadTurnActive("queued")).toBe(true);
    expect(isThreadTurnActive("starting")).toBe(true);
    expect(isThreadTurnActive("running")).toBe(true);
    expect(isThreadTurnActive("waiting")).toBe(false);
    expect(isThreadTurnActive("idle")).toBe(false);
    expect(isThreadTurnActive("completed")).toBe(false);
    expect(isThreadTurnActive("failed")).toBe(false);
    expect(isThreadTurnActive(null)).toBe(false);
    expect(isThreadTurnActive(undefined)).toBe(false);

    expect(
      extractLatestAssistantText([
        { item: { type: "user_message", text: "Hello" } as never },
        { item: { type: "assistant_message", text: "  First reply  " } as never },
        { item: { type: "assistant_message", text: "   " } as never },
        { item: { type: "command_execution", input: "ls" } as never },
      ]),
    ).toBe("First reply");

    expect(
      extractLatestAssistantText([
        { item: { type: "assistant_message", text: "Older reply" } as never },
        { item: { type: "assistant_message", text: "Newest reply" } as never },
      ]),
    ).toBe("Newest reply");

    expect(
      extractLatestAssistantText([{ item: { type: "user_message", text: "Only user" } as never }]),
    ).toBeNull();
    expect(extractLatestAssistantText([])).toBeNull();
  });
});
