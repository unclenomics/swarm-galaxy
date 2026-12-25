import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isReasoningControl } from "@t3tools/client-runtime/model-traits";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  PROVIDER_DISPLAY_NAMES,
  type ModelCapabilities,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
} from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
} from "@t3tools/contracts/providerPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  createModelSelection,
  getProviderOptionDescriptors,
  selectableProviderOptionChoices,
} from "@t3tools/shared/model";
import { useGT } from "gt-react";
import {
  AlertCircleIcon,
  BotIcon,
  Loader2Icon,
  SendHorizontalIcon,
  SquareIcon,
  TerminalIcon,
  Volume2Icon,
  ZapIcon,
} from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import { newMessageId, newThreadId } from "../../lib/utils";
import { useAssistantMessageText, useThreadVisibleTurnItems } from "../../state/entities";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { startComposerTurn, threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { GalaxyVoiceInput } from "./GalaxyVoiceInput";

const ACTIVE_TURN_STATUSES = new Set(["preparing", "queued", "starting", "running"]);
const EMPTY_PROVIDERS_ATOM = Atom.make<ReadonlyArray<ServerProvider>>(Object.freeze([])).pipe(
  Atom.withLabel("galaxy-chat:empty-providers"),
);
const EXTRA_REASONING_OPTION_IDS = new Set([
  "effort",
  "reasoningEffort",
  "thought_level",
  "variant",
]);

export interface AvailableModelEntry {
  readonly key: string;
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly providerLabel: string;
  readonly slug: string;
  readonly name: string;
  readonly capabilities: ModelCapabilities | null;
}

export interface GalaxySelectSpeedControl {
  readonly descriptorId: string;
  readonly label: string;
  readonly currentValue: string | null;
  readonly choices: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly isDefault?: boolean;
  }>;
}

export interface GalaxyBooleanSpeedControl {
  readonly descriptorId: string;
  readonly label: string;
  readonly checked: boolean;
}

export interface GalaxyModelSpeedControls {
  readonly reasoning: GalaxySelectSpeedControl | null;
  readonly fastMode: GalaxyBooleanSpeedControl | null;
  readonly serviceTier: GalaxySelectSpeedControl | null;
}

export function modelEntryKey(instanceId: string, slug: string): string {
  return `${instanceId}::${slug}`;
}

export function parseModelEntryKey(
  key: string,
): { readonly instanceId: ProviderInstanceId; readonly slug: string } | null {
  const separator = key.indexOf("::");
  if (separator <= 0 || separator >= key.length - 2) return null;
  return {
    instanceId: key.slice(0, separator) as ProviderInstanceId,
    slug: key.slice(separator + 2),
  };
}

/** Flattens enabled server providers into selectable model entries. */
export function buildAvailableModelEntries(
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<AvailableModelEntry> {
  const entries: Array<AvailableModelEntry> = [];
  const seen = new Set<string>();
  for (const provider of providers) {
    if (!provider.enabled) continue;
    const providerLabel =
      provider.displayName?.trim() || PROVIDER_DISPLAY_NAMES[provider.driver] || provider.driver;
    const unavailableSubProviders = new Set(
      (provider.subProviders ?? [])
        .filter((sub) => sub.unavailableReason !== undefined)
        .map((sub) => sub.name),
    );
    for (const model of provider.models) {
      if (model.subProvider && unavailableSubProviders.has(model.subProvider)) continue;
      const key = modelEntryKey(provider.instanceId, model.slug);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        key,
        instanceId: provider.instanceId,
        driver: provider.driver,
        providerLabel,
        slug: model.slug,
        name: model.shortName?.trim() || model.name,
        capabilities: model.capabilities,
      });
    }
  }
  return entries;
}

function isReasoningDescriptor(descriptor: ProviderOptionDescriptor): boolean {
  return isReasoningControl(descriptor) || EXTRA_REASONING_OPTION_IDS.has(descriptor.id);
}

/** Extracts reasoning/effort, fastMode, and serviceTier controls from a model's option descriptors. */
export function extractModelSpeedControls(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
  currentOptions?: ReadonlyArray<ProviderOptionSelection> | null,
): GalaxyModelSpeedControls {
  const explicitById = new Map<string, string | boolean>();
  for (const option of currentOptions ?? []) {
    explicitById.set(option.id, option.value);
  }

  let reasoning: GalaxySelectSpeedControl | null = null;
  let fastMode: GalaxyBooleanSpeedControl | null = null;
  let serviceTier: GalaxySelectSpeedControl | null = null;

  for (const descriptor of descriptors) {
    if (descriptor.type === "boolean" && descriptor.id === "fastMode" && fastMode === null) {
      const explicit = explicitById.get(descriptor.id);
      fastMode = {
        descriptorId: descriptor.id,
        label: descriptor.label,
        checked: typeof explicit === "boolean" ? explicit : descriptor.currentValue === true,
      };
      continue;
    }

    if (descriptor.type === "select" && descriptor.id === "serviceTier" && serviceTier === null) {
      const choices = selectableProviderOptionChoices(descriptor).map((choice) => ({
        id: choice.id,
        label: choice.label,
        ...(choice.isDefault ? { isDefault: true } : {}),
      }));
      if (choices.length > 0) {
        const explicit = explicitById.get(descriptor.id);
        const resolved =
          (typeof explicit === "string" ? explicit : undefined) ??
          descriptor.currentValue ??
          choices.find((choice) => choice.isDefault)?.id ??
          choices[0]?.id ??
          null;
        serviceTier = {
          descriptorId: descriptor.id,
          label: descriptor.label,
          currentValue: resolved,
          choices,
        };
      }
      continue;
    }

    if (descriptor.type === "select" && isReasoningDescriptor(descriptor) && reasoning === null) {
      const choices = selectableProviderOptionChoices(descriptor).map((choice) => ({
        id: choice.id,
        label: choice.label,
        ...(choice.isDefault ? { isDefault: true } : {}),
      }));
      if (choices.length > 0) {
        const explicit = explicitById.get(descriptor.id);
        const resolved =
          (typeof explicit === "string" ? explicit : undefined) ??
          descriptor.currentValue ??
          choices.find((choice) => choice.isDefault)?.id ??
          choices[0]?.id ??
          null;
        reasoning = {
          descriptorId: descriptor.id,
          label: descriptor.label,
          currentValue: resolved,
          choices,
        };
      }
    }
  }

  return { reasoning, fastMode, serviceTier };
}

/** Immutably updates or removes a single model option selection. */
export function applyModelOptionChange(
  currentOptions: ReadonlyArray<ProviderOptionSelection> | null | undefined,
  descriptorId: string,
  value: string | boolean | undefined,
): ReadonlyArray<ProviderOptionSelection> {
  const kept = (currentOptions ?? []).filter((option) => option.id !== descriptorId);
  if (value === undefined) return kept;
  return [...kept, { id: descriptorId, value }];
}

export function isThreadTurnActive(status: string | null | undefined): boolean {
  return status !== null && status !== undefined && ACTIVE_TURN_STATUSES.has(status);
}

/** Returns the latest non-empty assistant message text from projected turn items (e.g. for TTS). */
export function extractLatestAssistantText(
  items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
): string | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]?.item;
    if (item?.type === "assistant_message") {
      const text = item.text.trim();
      if (text.length > 0) return text;
    }
  }
  return null;
}

function AssistantMessageRow({
  threadRef,
  projected,
  onSpeakMessage,
}: {
  readonly threadRef: ReturnType<typeof scopeThreadRef>;
  readonly projected: OrchestrationV2ProjectedTurnItem;
  readonly onSpeakMessage?: ((text: string) => void) | undefined;
}) {
  const gt = useGT();
  const liveText = useAssistantMessageText(threadRef, projected.sourceItemId);
  const item = projected.item;
  if (item.type !== "assistant_message") return null;
  const text = liveText ?? item.text;
  if (!text && !item.streaming) return null;
  const canSpeak = onSpeakMessage !== undefined && !item.streaming && text.trim().length > 0;
  const speakLabel = gt`Read message aloud`;

  return (
    <div className="flex flex-col items-start gap-1">
      <div className="max-w-[95%] rounded-lg border border-border/60 bg-card/90 px-3 py-2 text-xs leading-relaxed text-foreground shadow-xs">
        <div className="whitespace-pre-wrap break-words">{text || "..."}</div>
        {item.streaming ? (
          <span
            aria-label={gt`Streaming`}
            className="mt-1 inline-block h-2.5 w-1.5 animate-pulse rounded-xs bg-success align-middle"
          />
        ) : canSpeak ? (
          <div className="mt-1 flex justify-end">
            <SharedTooltipTrigger
              label={speakLabel}
              render={
                <button
                  type="button"
                  aria-label={speakLabel}
                  data-galaxy-speak-message=""
                  onClick={() => onSpeakMessage(text)}
                  className="inline-flex size-5 items-center justify-center rounded text-muted-foreground/75 transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <Volume2Icon className="size-3" />
                </button>
              }
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function TurnItemRow({
  threadRef,
  projected,
  onSpeakMessage,
}: {
  readonly threadRef: ReturnType<typeof scopeThreadRef>;
  readonly projected: OrchestrationV2ProjectedTurnItem;
  readonly onSpeakMessage?: ((text: string) => void) | undefined;
}) {
  const gt = useGT();
  const { item } = projected;

  switch (item.type) {
    case "user_message":
      return (
        <div className="flex justify-end">
          <div className="max-w-[88%] rounded-lg bg-primary/18 px-3 py-2 text-xs leading-relaxed text-foreground ring-1 ring-primary/30">
            <div className="whitespace-pre-wrap break-words">{item.text}</div>
          </div>
        </div>
      );

    case "assistant_message":
      return (
        <AssistantMessageRow
          threadRef={threadRef}
          projected={projected}
          onSpeakMessage={onSpeakMessage}
        />
      );

    case "reasoning":
      if (!item.text.trim()) return null;
      return (
        <details className="rounded-md border border-border/40 bg-muted/25 px-2.5 py-1.5 text-2xs text-muted-foreground">
          <summary className="cursor-pointer select-none font-medium">
            {item.streaming ? gt`Thinking...` : gt`Reasoning`}
          </summary>
          <div className="mt-1 whitespace-pre-wrap break-words opacity-85">{item.text}</div>
        </details>
      );

    case "command_execution":
      return (
        <div className="flex items-center gap-1.5 rounded-md border border-border/40 bg-muted/30 px-2 py-1 text-2xs text-muted-foreground">
          <TerminalIcon className="size-3 shrink-0" />
          <span className="truncate font-mono">{item.description || item.input}</span>
        </div>
      );

    case "file_change":
      return (
        <div className="flex items-center gap-1.5 rounded-md border border-border/40 bg-muted/30 px-2 py-1 text-2xs text-muted-foreground">
          <span className="truncate font-mono">{item.fileName}</span>
          {item.additions !== undefined || item.deletions !== undefined ? (
            <span className="ml-auto shrink-0 font-mono text-3xs">
              <span className="text-diff-addition-foreground">+{item.additions ?? 0}</span>{" "}
              <span className="text-diff-deletion-foreground">-{item.deletions ?? 0}</span>
            </span>
          ) : null}
        </div>
      );

    case "error":
      return (
        <div className="flex items-start gap-1.5 rounded-md border border-error/40 bg-error/10 px-2.5 py-1.5 text-2xs text-error">
          <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" />
          <span className="break-words">{item.failure.message}</span>
        </div>
      );

    case "system_notice":
    case "run_interrupt_request":
    case "run_interrupt_result":
      return (
        <div className="py-0.5 text-center text-2xs text-muted-foreground">{item.message}</div>
      );

    case "subagent":
      return (
        <div className="flex items-center gap-1.5 rounded-md border border-border/40 bg-muted/25 px-2 py-1 text-2xs text-muted-foreground">
          <BotIcon className="size-3 shrink-0" />
          <span className="truncate">{item.prompt || gt`Subagent task`}</span>
        </div>
      );

    default:
      return null;
  }
}

export interface GalaxyChatViewProps {
  readonly thread: EnvironmentThreadShell | null;
  readonly environmentId: EnvironmentId | null;
  readonly defaultProjectId: ProjectId | null;
  readonly onThreadCreated?: ((threadKey: string) => void) | undefined;
  readonly onLatestAssistantText?: ((text: string | null) => void) | undefined;
  readonly onSpeakMessage?: ((text: string) => void) | undefined;
}

export function GalaxyChatView({
  thread,
  environmentId,
  defaultProjectId,
  onThreadCreated,
  onLatestAssistantText,
  onSpeakMessage,
}: GalaxyChatViewProps) {
  const gt = useGT();
  const activeEnvironmentId = thread?.environmentId ?? environmentId;
  const threadRef = thread ? scopeThreadRef(thread.environmentId, thread.id) : null;
  const turnItems = useThreadVisibleTurnItems(threadRef);

  const providers = useAtomValue(
    activeEnvironmentId !== null
      ? providersIgnoringCheckedAtAtom(activeEnvironmentId)
      : EMPTY_PROVIDERS_ATOM,
  );
  const availableModels = activeEnvironmentId !== null ? buildAvailableModelEntries(providers) : [];

  const [draftModelSelectionState, setDraftModelSelectionState] = useState<{
    readonly threadKey: string | null;
    readonly selection: ModelSelection;
  } | null>(null);
  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  const [interrupting, setInterrupting] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lastScrolledKeyRef = useRef<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const activeThreadKey = threadRef ? scopedThreadKey(threadRef) : null;
  const draftModelSelection =
    draftModelSelectionState?.threadKey === activeThreadKey
      ? draftModelSelectionState.selection
      : null;

  const effectiveSelection: ModelSelection | null =
    draftModelSelection !== null
      ? draftModelSelection
      : thread
        ? thread.modelSelection
        : availableModels[0]
          ? createModelSelection(availableModels[0].instanceId, availableModels[0].slug)
          : null;

  const selectedModelEntry = !effectiveSelection
    ? (availableModels[0] ?? null)
    : (availableModels.find(
        (entry) =>
          entry.instanceId === effectiveSelection.instanceId &&
          entry.slug === effectiveSelection.model,
      ) ?? null);

  const speedControls: GalaxyModelSpeedControls = !selectedModelEntry?.capabilities
    ? { reasoning: null, fastMode: null, serviceTier: null }
    : extractModelSpeedControls(
        getProviderOptionDescriptors({
          caps: selectedModelEntry.capabilities,
          selections: effectiveSelection?.options,
        }),
        effectiveSelection?.options,
      );

  const hasStreamingItem = turnItems.some(
    ({ item }) =>
      (item.type === "assistant_message" || item.type === "reasoning") && item.streaming,
  );
  const isWorking = sending || isThreadTurnActive(thread?.source.status) || hasStreamingItem;

  // Notify optional TTS subscriber whenever the latest assistant response changes.
  const latestAssistantText = extractLatestAssistantText(turnItems);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- push projected latest assistant text to optional external TTS subscriber
  useEffect(() => {
    onLatestAssistantText?.(latestAssistantText);
  }, [latestAssistantText, onLatestAssistantText]);

  // Auto-scroll to bottom on new items.
  const scrollKey = `${activeThreadKey ?? ""}:${turnItems.length}:${isWorking ? 1 : 0}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- imperative DOM scroll-to-bottom when thread items update
  useEffect(() => {
    if (lastScrolledKeyRef.current === scrollKey) return;
    lastScrolledKeyRef.current = scrollKey;
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [scrollKey]);

  const startTurn = useOrchestrationCommand(startComposerTurn);
  const interruptTurn = useOrchestrationCommand(threadEnvironment.interruptTurn);
  const persistModelSelection = useOrchestrationCommand(threadEnvironment.setModelSelection);

  const commitModelSelection = async (nextSelection: ModelSelection) => {
    setDraftModelSelectionState({ threadKey: activeThreadKey, selection: nextSelection });
    if (!thread) return;
    const result = await persistModelSelection({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        modelSelection: nextSelection,
      },
    });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Could not update model`,
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const handleModelChange = (value: string | null) => {
    if (!value) return;
    const parsed = parseModelEntryKey(value);
    if (!parsed) return;
    const next = createModelSelection(parsed.instanceId, parsed.slug);
    void commitModelSelection(next);
  };

  const handleOptionChange = (descriptorId: string, value: string | boolean | undefined) => {
    if (!effectiveSelection) return;
    const nextOptions = applyModelOptionChange(effectiveSelection.options, descriptorId, value);
    const next = createModelSelection(
      effectiveSelection.instanceId,
      effectiveSelection.model,
      nextOptions,
    );
    void commitModelSelection(next);
  };

  const handleSend = async () => {
    const trimmed = prompt.trim();
    if (!trimmed || sending) return;
    if (activeEnvironmentId === null) {
      toastManager.add({ type: "error", title: gt`No environment connected` });
      return;
    }

    setSending(true);
    try {
      if (thread) {
        const result = await startTurn({
          environmentId: thread.environmentId,
          input: {
            threadId: thread.id,
            message: {
              messageId: newMessageId(),
              role: "user",
              text: trimmed,
              attachments: [],
            },
            ...(effectiveSelection ? { modelSelection: effectiveSelection } : {}),
            runtimeMode: thread.runtimeMode,
            interactionMode: thread.interactionMode,
            dispatchMode: "auto",
          },
        });
        if (result._tag === "Failure") {
          const error = squashAtomCommandFailure(result);
          toastManager.add({
            type: "error",
            title: gt`Failed to send message`,
            description: error instanceof Error ? error.message : String(error),
          });
          return;
        }
        setPrompt("");
        return;
      }

      // New Chat bootstrap flow using existing startComposerTurn bootstrap contract.
      if (!defaultProjectId) {
        toastManager.add({
          type: "error",
          title: gt`No project available`,
          description: gt`Open or connect a project before starting a new chat.`,
        });
        return;
      }
      if (!effectiveSelection) {
        toastManager.add({
          type: "error",
          title: gt`No model available`,
          description: gt`Select an enabled provider model before sending.`,
        });
        return;
      }

      const nextThreadId = newThreadId();
      const titleSeed = trimmed.split(/\r?\n/)[0]?.slice(0, 80) || gt`New chat`;
      const result = await startTurn({
        environmentId: activeEnvironmentId,
        input: {
          threadId: nextThreadId,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: trimmed,
            attachments: [],
          },
          modelSelection: effectiveSelection,
          titleSeed,
          runtimeMode: DEFAULT_RUNTIME_MODE,
          interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
          dispatchMode: "start",
          bootstrap: {
            createThread: {
              projectId: defaultProjectId,
              title: titleSeed,
              modelSelection: effectiveSelection,
              runtimeMode: DEFAULT_RUNTIME_MODE,
              interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
              branch: null,
              worktreePath: null,
              createdAt: new Date().toISOString(),
            },
          },
        },
      });
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Failed to start new chat`,
          description: error instanceof Error ? error.message : String(error),
        });
        return;
      }
      setPrompt("");
      onThreadCreated?.(scopedThreadKey(scopeThreadRef(activeEnvironmentId, nextThreadId)));
    } finally {
      setSending(false);
    }
  };

  const handleStop = async () => {
    if (!thread || interrupting) return;
    setInterrupting(true);
    try {
      const result = await interruptTurn({
        environmentId: thread.environmentId,
        input: { threadId: thread.id },
      });
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Could not stop turn`,
          description: error instanceof Error ? error.message : String(error),
        });
      }
    } finally {
      setInterrupting(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void handleSend();
    }
  };

  const selectedModelKey = effectiveSelection
    ? modelEntryKey(effectiveSelection.instanceId, effectiveSelection.model)
    : "";
  const selectedModelDisplay = selectedModelEntry
    ? `${selectedModelEntry.providerLabel} · ${selectedModelEntry.name}`
    : (effectiveSelection?.model ?? gt`Select model`);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col bg-background"
      data-galaxy-chat-view=""
      data-galaxy-latest-assistant-text={latestAssistantText ?? undefined}
    >
      {/* Messages */}
      <div
        ref={scrollContainerRef}
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2.5 py-2.5"
      >
        {!thread ? (
          <div className="my-auto flex flex-col items-center justify-center gap-1.5 px-4 py-8 text-center">
            <p className="text-sm font-medium text-foreground">{gt`New chat`}</p>
            <p className="text-xs text-muted-foreground">
              {gt`Pick a model and speed below, then send a message to start a thread.`}
            </p>
          </div>
        ) : turnItems.length === 0 ? (
          <div className="my-auto px-4 py-8 text-center text-xs text-muted-foreground">
            {isWorking ? gt`Starting turn...` : gt`No messages yet.`}
          </div>
        ) : (
          turnItems.map((projected) => (
            <TurnItemRow
              key={`${projected.sourceItemId}:${projected.position}`}
              threadRef={threadRef!}
              projected={projected}
              onSpeakMessage={onSpeakMessage}
            />
          ))
        )}
      </div>

      {/* Working status strip */}
      {isWorking ? (
        <div
          className="flex shrink-0 items-center justify-between gap-2 border-t border-border/50 bg-muted/30 px-2.5 py-1 text-2xs text-muted-foreground"
          data-galaxy-working-indicator=""
        >
          <span className="flex items-center gap-1.5">
            <Loader2Icon className="size-3 animate-spin text-success" />
            <span>{gt`Working...`}</span>
          </span>
          {thread ? (
            <Button
              size="xs"
              variant="ghost-destructive"
              disabled={interrupting}
              onClick={() => void handleStop()}
              data-galaxy-stop-turn=""
            >
              <SquareIcon className="size-2.5 fill-current" />
              <span>{gt`Stop`}</span>
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Compact model + speed + composer footer */}
      <div className="flex shrink-0 flex-col gap-1.5 border-t border-border/60 bg-card/40 p-2">
        {/* Model & Speed controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          {availableModels.length > 0 ? (
            <Select value={selectedModelKey} onValueChange={handleModelChange}>
              <SelectTrigger
                size="sm"
                className="h-7 min-w-0 flex-1"
                aria-label={gt`Model`}
                data-galaxy-model-select=""
              >
                <SelectValue>{selectedModelDisplay}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {availableModels.map((entry) => (
                  <SelectItem key={entry.key} value={entry.key}>
                    {entry.providerLabel} · {entry.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : (
            <span className="flex-1 truncate text-2xs text-muted-foreground">
              {selectedModelDisplay}
            </span>
          )}

          {speedControls.reasoning ? (
            <Select
              value={speedControls.reasoning.currentValue ?? ""}
              onValueChange={(value) => {
                if (value !== null && speedControls.reasoning) {
                  handleOptionChange(speedControls.reasoning.descriptorId, value);
                }
              }}
            >
              <SelectTrigger
                size="sm"
                className="h-7 w-auto max-w-28 shrink-0"
                aria-label={speedControls.reasoning.label}
                data-galaxy-speed-reasoning=""
              >
                <SelectValue>
                  {speedControls.reasoning.choices.find(
                    (choice) => choice.id === speedControls.reasoning?.currentValue,
                  )?.label ?? speedControls.reasoning.label}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {speedControls.reasoning.choices.map((choice) => (
                  <SelectItem key={choice.id} value={choice.id}>
                    {choice.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}

          {speedControls.serviceTier ? (
            <Select
              value={speedControls.serviceTier.currentValue ?? ""}
              onValueChange={(value) => {
                if (value !== null && speedControls.serviceTier) {
                  handleOptionChange(speedControls.serviceTier.descriptorId, value);
                }
              }}
            >
              <SelectTrigger
                size="sm"
                className="h-7 w-auto max-w-24 shrink-0"
                aria-label={speedControls.serviceTier.label}
                data-galaxy-speed-tier=""
              >
                <SelectValue>
                  {speedControls.serviceTier.choices.find(
                    (choice) => choice.id === speedControls.serviceTier?.currentValue,
                  )?.label ?? speedControls.serviceTier.label}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {speedControls.serviceTier.choices.map((choice) => (
                  <SelectItem key={choice.id} value={choice.id}>
                    {choice.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}

          {speedControls.fastMode ? (
            <Button
              size="xs"
              variant={speedControls.fastMode.checked ? "warning-outline" : "outline"}
              aria-pressed={speedControls.fastMode.checked}
              aria-label={speedControls.fastMode.label}
              className="shrink-0"
              onClick={() =>
                handleOptionChange(
                  speedControls.fastMode!.descriptorId,
                  !speedControls.fastMode!.checked,
                )
              }
              data-galaxy-speed-fast=""
            >
              <ZapIcon className="size-3" />
              <span>{gt`Fast`}</span>
            </Button>
          ) : null}
        </div>

        {/* Message input + Voice + Send / Stop */}
        <div className="flex items-end gap-1.5">
          <textarea
            ref={textareaRef}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={handleKeyDown}
            rows={2}
            placeholder={thread ? gt`Message...` : gt`Start a new chat...`}
            aria-label={gt`Chat message`}
            className="max-h-28 min-h-[2.5rem] min-w-0 flex-1 resize-none rounded-md border border-border/70 bg-background px-2.5 py-1.5 text-xs leading-snug text-foreground placeholder:text-muted-foreground/70 focus:border-ring focus:outline-none"
          />
          <GalaxyVoiceInput
            environmentId={activeEnvironmentId}
            projectId={thread?.projectId ?? defaultProjectId}
            ownerKey={`galaxy-chat:${activeThreadKey ?? "draft"}`}
            text={prompt}
            textareaRef={textareaRef}
            onTextChange={setPrompt}
            disabled={sending}
          />
          {isWorking && thread ? (
            <Button
              size="icon-sm"
              variant="destructive"
              aria-label={gt`Stop turn`}
              disabled={interrupting}
              onClick={() => void handleStop()}
              className="size-8 shrink-0"
            >
              <SquareIcon className="size-3.5 fill-current" />
            </Button>
          ) : (
            <Button
              size="icon-sm"
              variant="default"
              aria-label={gt`Send message`}
              disabled={sending || prompt.trim().length === 0 || activeEnvironmentId === null}
              onClick={() => void handleSend()}
              className="size-8 shrink-0"
              data-galaxy-send=""
            >
              <SendHorizontalIcon className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
