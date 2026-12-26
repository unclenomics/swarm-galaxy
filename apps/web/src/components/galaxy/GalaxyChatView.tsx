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
  normalizeSelectionOptions,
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

import { observeResize } from "../../lib/observeResize";
import { cn, newMessageId, newThreadId } from "../../lib/utils";
import { useAssistantMessageText, useThreadVisibleTurnItems } from "../../state/entities";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { startComposerTurn, threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { GalaxyVoiceInput } from "./GalaxyVoiceInput";
import { buildGalaxyThemeStyle, useGalaxyTheme } from "./galaxyTheme";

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

export function resolveGalaxyDraftModelSelection(
  models: readonly AvailableModelEntry[],
  savedSelections: readonly (ModelSelection | null)[],
): ModelSelection | null {
  for (const selection of savedSelections) {
    if (!selection) continue;
    const model = models.find(
      (entry) => entry.instanceId === selection.instanceId && entry.slug === selection.model,
    );
    if (model) return normalizeSelectionOptions(selection, model.driver, model.capabilities);
  }
  const firstModel = models[0];
  return firstModel ? createModelSelection(firstModel.instanceId, firstModel.slug) : null;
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

const GE_SELECT_TRIGGER_STYLE = {
  backgroundColor: "var(--bg-well, var(--background))",
  borderColor: "var(--line-default, var(--border))",
  borderRadius: "2px",
  color: "var(--ink-primary, var(--foreground))",
  fontFamily: "var(--ge-font-mono, var(--font-mono, monospace))",
  fontSize: "11px",
} as const;

const GE_LED_GOOD_STYLE = {
  boxShadow: "0 0 6px var(--good-65)",
} as const;

const GE_BEVEL_STYLE = {
  boxShadow: "inset 0 1px 0 color-mix(in srgb, var(--ink-primary) 7%, transparent)",
} as const;

const GE_FAST_ACTIVE_STYLE = {
  boxShadow:
    "inset 0 1px 0 color-mix(in srgb, var(--accent-65) 28%, transparent), 0 0 8px color-mix(in srgb, var(--accent-65) 25%, transparent)",
} as const;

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
      <div
        data-ge-msg="agent"
        className="max-w-[95%] rounded-xs border border-(--line-default) border-l-2 border-l-(--good-65) bg-(--bg-surface) px-3 py-2 font-(family-name:--ge-font-ui) text-xs leading-relaxed text-(--ink-primary)"
      >
        <div className="whitespace-pre-wrap break-words">{text || "..."}</div>
        {item.streaming ? (
          <span
            aria-label={gt`Streaming`}
            className="mt-1 inline-block h-2.5 w-1.5 animate-pulse rounded-none bg-(--good-65) align-middle"
            style={GE_LED_GOOD_STYLE}
          />
        ) : canSpeak ? (
          <div className="mt-1.5 flex justify-end">
            <SharedTooltipTrigger
              label={speakLabel}
              render={
                <button
                  type="button"
                  aria-label={speakLabel}
                  data-galaxy-speak-message=""
                  onClick={() => onSpeakMessage(text)}
                  style={GE_BEVEL_STYLE}
                  className="inline-flex size-5 cursor-pointer items-center justify-center rounded-xs border border-(--line-default) bg-(--bg-deck) text-(--ink-muted) transition-colors hover:border-(--accent-65) hover:bg-(--bg-surface-2) hover:text-(--accent-65) focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--accent-65)"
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
          <div
            data-ge-msg="user"
            className="max-w-[88%] rounded-xs border border-(--accent-55) border-r-2 border-r-(--accent-65) bg-(--accent-20) px-3 py-2 font-(family-name:--ge-font-ui) text-xs leading-relaxed text-(--ink-primary)"
          >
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
        <details className="rounded-xs border border-(--line-default) bg-(--bg-deck) px-2.5 py-1.5 text-2xs text-(--ink-muted)">
          <summary className="cursor-pointer select-none font-(family-name:--ge-font-mono) text-3xs font-semibold tracking-wider uppercase text-(--ink-secondary)">
            {item.streaming ? gt`Thinking...` : gt`Reasoning`}
          </summary>
          <div className="mt-1 whitespace-pre-wrap break-words font-(family-name:--ge-font-ui) text-(--ink-muted)">
            {item.text}
          </div>
        </details>
      );

    case "command_execution":
      return (
        <div className="flex items-center gap-1.5 rounded-xs border border-(--line-default) bg-(--bg-deck) px-2 py-1 text-2xs text-(--ink-secondary)">
          <TerminalIcon className="size-3 shrink-0 text-(--accent-65)" />
          <span className="truncate font-(family-name:--ge-font-mono)">
            {item.description || item.input}
          </span>
        </div>
      );

    case "file_change":
      return (
        <div className="flex items-center gap-1.5 rounded-xs border border-(--line-default) bg-(--bg-deck) px-2 py-1 text-2xs text-(--ink-secondary)">
          <span className="truncate font-(family-name:--ge-font-mono)">{item.fileName}</span>
          {item.additions !== undefined || item.deletions !== undefined ? (
            <span className="ml-auto shrink-0 font-(family-name:--ge-font-mono) text-3xs tabular-nums">
              <span className="text-(--good-65)">+{item.additions ?? 0}</span>{" "}
              <span className="text-(--alarm-55)">-{item.deletions ?? 0}</span>
            </span>
          ) : null}
        </div>
      );

    case "error":
      return (
        <div className="flex items-start gap-1.5 rounded-xs border border-(--alarm-55) border-l-2 bg-(--alarm-20) px-2.5 py-1.5 text-2xs text-(--alarm-65)">
          <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0 text-(--alarm-55)" />
          <span className="break-words font-(family-name:--ge-font-ui)">
            {item.failure.message}
          </span>
        </div>
      );

    case "system_notice":
    case "run_interrupt_request":
    case "run_interrupt_result":
      return (
        <div className="py-0.5 text-center font-(family-name:--ge-font-mono) text-3xs tracking-wider uppercase text-(--ink-muted)">
          {item.message}
        </div>
      );

    case "subagent":
      return (
        <div className="flex items-center gap-1.5 rounded-xs border border-(--line-default) border-l-2 border-l-(--info-65) bg-(--bg-deck) px-2 py-1 text-2xs text-(--ink-secondary)">
          <BotIcon className="size-3 shrink-0 text-(--info-65)" />
          <span className="truncate font-(family-name:--ge-font-ui)">
            {item.prompt || gt`Subagent task`}
          </span>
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
  readonly preferredModelSelection: ModelSelection | null;
  readonly lastModelSelection: ModelSelection | null;
  readonly focusComposer: boolean;
  readonly onThreadCreated?: ((threadKey: string) => void) | undefined;
  readonly onLatestAssistantText?: ((text: string | null) => void) | undefined;
  readonly onSpeakMessage?: ((text: string) => void) | undefined;
}

export function GalaxyChatView({
  thread,
  environmentId,
  defaultProjectId,
  preferredModelSelection,
  lastModelSelection,
  focusComposer,
  onThreadCreated,
  onLatestAssistantText,
  onSpeakMessage,
}: GalaxyChatViewProps) {
  const gt = useGT();
  const theme = useGalaxyTheme();
  const selectPopupStyle = {
    ...buildGalaxyThemeStyle(theme),
    backgroundColor: theme.colors.hull,
    border: `1px solid ${theme.colors.steel}`,
    borderRadius: "2px",
    color: theme.colors.bone,
    fontFamily: "var(--ge-font-ui, inherit)",
  };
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
  const messageListRef = useRef<HTMLDivElement | null>(null);
  const scrollGeometryRef = useRef({ height: 0, viewport: 0 });
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const activeThreadKey = threadRef ? scopedThreadKey(threadRef) : null;
  const draftModelSelection =
    draftModelSelectionState?.threadKey === activeThreadKey
      ? draftModelSelectionState.selection
      : null;

  const effectiveSelection = thread
    ? (draftModelSelection ?? thread.modelSelection)
    : resolveGalaxyDraftModelSelection(availableModels, [
        draftModelSelection,
        preferredModelSelection,
        lastModelSelection,
      ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Focus only when explicitly starting a new chat.
  useEffect(() => {
    if (focusComposer) textareaRef.current?.focus();
  }, [focusComposer]);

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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the viewport at the end while streamed text grows in place
  useEffect(() => {
    const scroller = scrollContainerRef.current;
    const messages = messageListRef.current;
    if (!scroller || !messages) return;
    const followLatest = () => {
      const height = scroller.scrollHeight;
      scrollGeometryRef.current = { height, viewport: scroller.clientHeight };
      if (scroller.style.overflowAnchor === "none") scroller.scrollTop = height;
    };
    followLatest();
    return observeResize([scroller, messages], followLatest);
  }, []);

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

    const scroller = scrollContainerRef.current;
    if (scroller) {
      scroller.style.overflowAnchor = "none";
      scroller.scrollTop = scroller.scrollHeight;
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
      className="flex min-h-0 flex-1 flex-col bg-(--bg-well) font-(family-name:--ge-font-ui) text-(--ink-primary)"
      data-galaxy-chat-view=""
      data-galaxy-latest-assistant-text={latestAssistantText ?? undefined}
    >
      {/* Messages */}
      <div
        ref={scrollContainerRef}
        data-galaxy-chat-scroll=""
        className="min-h-0 flex-1 overflow-y-auto bg-(--bg-well)"
        style={{ overflowAnchor: "none" }}
        onScroll={(event) => {
          const el = event.currentTarget;
          const atEnd = el.scrollHeight - el.clientHeight - el.scrollTop <= 24;
          const { height, viewport } = scrollGeometryRef.current;
          // Let ResizeObserver handle size changes before treating a scroll as reading history.
          if (atEnd || (el.scrollHeight === height && el.clientHeight === viewport)) {
            el.style.overflowAnchor = atEnd ? "none" : "auto";
          }
        }}
      >
        <div
          ref={messageListRef}
          data-galaxy-chat-messages=""
          className="flex min-h-full min-w-0 flex-col gap-2 px-2.5 py-2.5"
        >
          {!thread ? (
            <div className="my-auto mx-2 rounded-xs border border-(--line-default) border-l-2 border-l-(--accent-65) bg-(--bg-surface) px-4 py-4 text-left">
              <p className="font-(family-name:--ge-font-display) text-xs font-bold tracking-widest uppercase text-(--accent-65)">
                {gt`New chat`}
              </p>
              <p className="mt-1 font-(family-name:--ge-font-ui) text-xs leading-relaxed text-(--ink-muted)">
                {gt`Pick a model and speed below, then send a message to start a thread.`}
              </p>
            </div>
          ) : turnItems.length === 0 ? (
            <div className="my-auto px-4 py-8 text-center font-(family-name:--ge-font-mono) text-2xs tracking-wider uppercase text-(--ink-muted)">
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
      </div>

      {/* Working status strip */}
      {isWorking ? (
        <div
          className="flex shrink-0 items-center justify-between gap-2 border-t border-(--line-strong) bg-(--bg-deck) px-2.5 py-1.5"
          data-galaxy-working-indicator=""
        >
          <span className="flex items-center gap-2 font-(family-name:--ge-font-mono) text-3xs font-semibold tracking-widest uppercase text-(--ink-secondary)">
            <span
              aria-hidden="true"
              className="inline-block size-2 shrink-0 animate-pulse rounded-xs bg-(--good-65)"
              style={GE_LED_GOOD_STYLE}
            />
            <Loader2Icon className="size-3 animate-spin text-(--good-65)" />
            <span>{gt`Working...`}</span>
          </span>
          {thread ? (
            <button
              type="button"
              disabled={interrupting}
              onClick={() => void handleStop()}
              data-galaxy-stop-turn=""
              style={GE_BEVEL_STYLE}
              className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-xs border border-(--alarm-55) bg-(--alarm-20) px-2 font-(family-name:--ge-font-mono) text-3xs font-bold tracking-wider uppercase text-(--alarm-65) transition-colors hover:bg-(--alarm-55) hover:text-(--bg-void) focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--alarm-55) disabled:cursor-not-allowed disabled:opacity-50"
            >
              <SquareIcon className="size-2.5 fill-current" />
              <span>{gt`Stop`}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Compact model + speed + composer deck */}
      <div
        data-galaxy-chat-composer=""
        className="flex shrink-0 flex-col gap-1.5 border-t border-(--line-strong) bg-(--bg-deck) p-2"
      >
        {/* Model & Speed controls */}
        <div data-galaxy-chat-options="" className="flex flex-wrap items-center gap-1.5">
          {availableModels.length > 0 ? (
            <Select value={selectedModelKey} onValueChange={handleModelChange}>
              <SelectTrigger
                size="sm"
                className="h-7 min-w-0 flex-1"
                style={GE_SELECT_TRIGGER_STYLE}
                aria-label={gt`Model`}
                data-galaxy-model-select=""
              >
                <SelectValue>{selectedModelDisplay}</SelectValue>
              </SelectTrigger>
              <SelectPopup style={selectPopupStyle}>
                {availableModels.map((entry) => (
                  <SelectItem key={entry.key} value={entry.key}>
                    {entry.providerLabel} · {entry.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : (
            <span className="flex-1 truncate font-(family-name:--ge-font-mono) text-2xs text-(--ink-muted)">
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
                style={GE_SELECT_TRIGGER_STYLE}
                aria-label={speedControls.reasoning.label}
                data-galaxy-speed-reasoning=""
              >
                <SelectValue>
                  {speedControls.reasoning.choices.find(
                    (choice) => choice.id === speedControls.reasoning?.currentValue,
                  )?.label ?? speedControls.reasoning.label}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup style={selectPopupStyle}>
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
                style={GE_SELECT_TRIGGER_STYLE}
                aria-label={speedControls.serviceTier.label}
                data-galaxy-speed-tier=""
              >
                <SelectValue>
                  {speedControls.serviceTier.choices.find(
                    (choice) => choice.id === speedControls.serviceTier?.currentValue,
                  )?.label ?? speedControls.serviceTier.label}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup style={selectPopupStyle}>
                {speedControls.serviceTier.choices.map((choice) => (
                  <SelectItem key={choice.id} value={choice.id}>
                    {choice.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}

          {speedControls.fastMode ? (
            <button
              type="button"
              aria-pressed={speedControls.fastMode.checked}
              aria-label={speedControls.fastMode.label}
              onClick={() =>
                handleOptionChange(
                  speedControls.fastMode!.descriptorId,
                  !speedControls.fastMode!.checked,
                )
              }
              data-galaxy-speed-fast=""
              style={speedControls.fastMode.checked ? GE_FAST_ACTIVE_STYLE : GE_BEVEL_STYLE}
              className={cn(
                "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-xs border px-2 font-(family-name:--ge-font-mono) text-3xs font-bold tracking-wider uppercase transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--accent-65)",
                speedControls.fastMode.checked
                  ? "border-(--accent-65) bg-(--accent-20) text-(--accent-65)"
                  : "border-(--line-default) bg-(--bg-surface) text-(--ink-muted) hover:border-(--line-strong) hover:bg-(--bg-surface-2) hover:text-(--ink-primary)",
              )}
            >
              <ZapIcon className="size-3" />
              <span>{gt`Fast`}</span>
            </button>
          ) : null}
        </div>

        {/* Message input + Voice + Send / Stop */}
        <div data-galaxy-chat-input="" className="flex items-end gap-1.5">
          <textarea
            ref={textareaRef}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={handleKeyDown}
            rows={2}
            placeholder={thread ? gt`Message...` : gt`Start a new chat...`}
            aria-label={gt`Chat message`}
            className="max-h-28 min-h-[2.5rem] min-w-0 flex-1 resize-none rounded-xs border border-(--line-default) bg-(--bg-well) px-2.5 py-1.5 font-(family-name:--ge-font-ui) text-xs leading-snug text-(--ink-primary) placeholder:text-(--ink-muted) focus:border-(--accent-65) focus:outline-none"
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
            <button
              type="button"
              aria-label={gt`Stop turn`}
              disabled={interrupting}
              onClick={() => void handleStop()}
              style={GE_BEVEL_STYLE}
              className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xs border border-(--alarm-55) bg-(--alarm-55) text-(--bg-void) transition-colors hover:bg-(--alarm-65) focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--alarm-65) disabled:cursor-not-allowed disabled:opacity-50"
            >
              <SquareIcon className="size-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              aria-label={gt`Send message`}
              disabled={sending || prompt.trim().length === 0 || activeEnvironmentId === null}
              onClick={() => void handleSend()}
              data-galaxy-send=""
              style={GE_BEVEL_STYLE}
              className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xs border border-(--accent-65) bg-(--accent-65) text-(--bg-void) transition-colors hover:bg-(--accent-75) focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--ink-primary) disabled:cursor-not-allowed disabled:border-(--line-default) disabled:bg-(--bg-surface) disabled:text-(--ink-muted) disabled:opacity-60"
            >
              <SendHorizontalIcon className="size-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
