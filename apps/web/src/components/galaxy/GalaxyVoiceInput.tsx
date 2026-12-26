import type { VoiceInputPhase } from "@t3tools/client-runtime/voice-input";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { speechModelDownloadPercent } from "@t3tools/shared/speech";
import { mSource, msg, useGT, useMessages } from "gt-react";
import { AlertCircleIcon, Loader2Icon, MicIcon, XIcon } from "lucide-react";
import {
  type PointerEvent,
  type ReactElement,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import type { MessageResolver } from "~/i18n/messages";
import { cn } from "../../lib/utils";
import { useEnvironmentSpeechInput } from "../../speech/useEnvironmentSpeechInput";
import { StopGlyph } from "../chat/ComposerSpeechButton";
import { VoiceInputSetup } from "../chat/VoiceInputSetup";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export type GalaxyVoicePhase = VoiceInputPhase | "unavailable";
export type GalaxyVoiceBackend = "environment" | "browser" | "none";

export interface BrowserSpeechRecognitionAlternative {
  readonly transcript: string;
  readonly confidence?: number;
}

export interface BrowserSpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: BrowserSpeechRecognitionAlternative | undefined;
}

export interface BrowserSpeechRecognitionResultList {
  readonly length: number;
  readonly [index: number]: BrowserSpeechRecognitionResult | undefined;
}

export interface BrowserSpeechRecognitionEvent {
  readonly resultIndex: number;
  readonly results: BrowserSpeechRecognitionResultList;
}

export interface BrowserSpeechRecognitionErrorEvent {
  readonly error: string;
  readonly message?: string;
}

export interface BrowserSpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognitionInstance;

export interface BrowserSpeechRecognitionHost {
  readonly SpeechRecognition?: unknown;
  readonly webkitSpeechRecognition?: unknown;
}

const keepFocus = (event: PointerEvent) => event.preventDefault();

/**
 * Safely detects the browser Web Speech API constructor (`SpeechRecognition` or
 * `webkitSpeechRecognition`). Safe in Node/SSR when `window` is undefined.
 */
export function detectBrowserSpeechRecognition(
  host?: BrowserSpeechRecognitionHost | null,
): BrowserSpeechRecognitionConstructor | null {
  const target: BrowserSpeechRecognitionHost | null =
    host !== undefined
      ? host
      : typeof window !== "undefined"
        ? (window as unknown as BrowserSpeechRecognitionHost)
        : null;
  if (!target) return null;
  if (typeof target.SpeechRecognition === "function") {
    return target.SpeechRecognition as BrowserSpeechRecognitionConstructor;
  }
  if (typeof target.webkitSpeechRecognition === "function") {
    return target.webkitSpeechRecognition as BrowserSpeechRecognitionConstructor;
  }
  return null;
}

/**
 * Appends a spoken transcript cleanly onto existing prompt text without losing typed text
 * or introducing duplicate spaces.
 */
export function appendTranscriptText(existing: string, transcript: string): string {
  const cleaned = transcript.trim();
  if (cleaned.length === 0) return existing;
  if (existing.trim().length === 0) return cleaned;
  if (/\s$/.test(existing)) return `${existing}${cleaned}`;
  return `${existing} ${cleaned}`;
}

/** Maps a browser SpeechRecognition error code to a concise, user-facing message. */
export function describeBrowserSpeechError(
  code: string,
  message?: string,
  resolve: MessageResolver = mSource,
): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return resolve(msg("Microphone permission denied"));
    case "audio-capture":
      return resolve(msg("No microphone found"));
    case "no-speech":
      return resolve(msg("No speech heard"));
    case "network":
      return resolve(msg("Speech recognition network error"));
    case "language-not-supported":
      return resolve(msg("Speech recognition language not supported"));
    case "aborted":
      return "";
    default:
      return message?.trim() || resolve(msg("Voice input failed"));
  }
}

/** Resolves an accessible label and tooltip for the Galaxy voice input button. */
export function resolveVoiceButtonLabel(
  phase: GalaxyVoicePhase,
  error?: string | null,
  resolve: MessageResolver = mSource,
): string {
  const trimmedError = error?.trim() ?? "";
  switch (phase) {
    case "idle":
      return resolve(msg("Start voice input"));
    case "preparing":
      return resolve(msg("Starting voice input..."));
    case "recording":
      return resolve(msg("Stop voice input"));
    case "transcribing":
      return resolve(msg("Transcribing..."));
    case "post-processing":
      return resolve(msg("Cleaning up transcript..."));
    case "unavailable":
      return trimmedError || resolve(msg("Voice input unavailable in this browser"));
    case "error":
      return trimmedError
        ? resolve(msg`Voice input error: ${{ error: trimmedError }}`)
        : resolve(msg("Voice input failed"));
  }
}

interface BrowserSpeechState {
  readonly phase: "idle" | "preparing" | "recording" | "error";
  readonly error: string | null;
  readonly isQuietNotice: boolean;
}

const INITIAL_BROWSER_SPEECH_STATE: BrowserSpeechState = {
  phase: "idle",
  error: null,
  isQuietNotice: false,
};

export function useBrowserSpeechFallback(input: {
  readonly ownerKey: string;
  readonly disabled: boolean;
  readonly onTranscript: (transcript: string) => void;
}) {
  const m = useMessages();
  const [state, setState] = useState<BrowserSpeechState>(INITIAL_BROWSER_SPEECH_STATE);
  const recognitionRef = useRef<BrowserSpeechRecognitionInstance | null>(null);
  const stoppingRef = useRef(false);
  const erroredRef = useRef(false);
  const previousOwnerRef = useRef(input.ownerKey);
  const onTranscriptRef = useRef(input.onTranscript);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps latest transcript handler accessible to browser SpeechRecognition callbacks
  useEffect(() => {
    onTranscriptRef.current = input.onTranscript;
  }, [input.onTranscript]);

  const supported = detectBrowserSpeechRecognition() !== null;

  const dismissError = () => {
    setState((current) => (current.phase === "error" ? INITIAL_BROWSER_SPEECH_STATE : current));
  };

  const stop = () => {
    const recognition = recognitionRef.current;
    if (!recognition) {
      setState(INITIAL_BROWSER_SPEECH_STATE);
      return;
    }
    stoppingRef.current = true;
    try {
      recognition.stop();
    } catch {
      recognitionRef.current = null;
      setState(INITIAL_BROWSER_SPEECH_STATE);
    }
  };

  const abort = useStableCallback(() => {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (!recognition) return;
    stoppingRef.current = true;
    try {
      recognition.abort();
    } catch {
      // Ignore browser abort errors during teardown.
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts any active browser dictation session when switching threads
  useEffect(() => {
    if (previousOwnerRef.current === input.ownerKey) return;
    previousOwnerRef.current = input.ownerKey;
    abort();
  }, [input.ownerKey, abort]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts any active browser dictation session on unmount
  useEffect(() => () => abort(), [abort]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-dismisses quiet "no speech" notice after a short delay
  useEffect(() => {
    if (state.phase !== "error" || !state.isQuietNotice) return;
    const timer = window.setTimeout(() => {
      setState((current) =>
        current.phase === "error" && current.isQuietNotice ? INITIAL_BROWSER_SPEECH_STATE : current,
      );
    }, 2_500);
    return () => window.clearTimeout(timer);
  }, [state.phase, state.isQuietNotice]);

  const start = () => {
    if (input.disabled) return;
    const RecognitionCtor = detectBrowserSpeechRecognition();
    if (!RecognitionCtor) {
      setState({
        phase: "error",
        error: m(msg("Voice input unavailable in this browser")),
        isQuietNotice: false,
      });
      return;
    }

    abort();
    stoppingRef.current = false;
    erroredRef.current = false;

    try {
      const recognition = new RecognitionCtor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang =
        typeof navigator !== "undefined" && navigator.language ? navigator.language : "en-US";

      recognition.onstart = () => {
        if (recognitionRef.current !== recognition) return;
        setState({ phase: "recording", error: null, isQuietNotice: false });
      };

      recognition.onresult = (event) => {
        if (recognitionRef.current !== recognition) return;
        const finals: Array<string> = [];
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const result = event.results[index];
          if (!result?.isFinal) continue;
          const piece = result[0]?.transcript;
          if (piece && piece.trim().length > 0) {
            finals.push(piece);
          }
        }
        if (finals.length > 0) {
          onTranscriptRef.current(finals.join(" "));
        }
      };

      recognition.onerror = (event) => {
        if (recognitionRef.current !== recognition) return;
        if (event.error === "aborted" && stoppingRef.current) return;
        const message = describeBrowserSpeechError(event.error, event.message, m);
        if (!message) return;
        erroredRef.current = true;
        setState({
          phase: "error",
          error: message,
          isQuietNotice: event.error === "no-speech",
        });
      };

      recognition.onend = () => {
        if (recognitionRef.current !== recognition) return;
        recognitionRef.current = null;
        stoppingRef.current = false;
        if (!erroredRef.current) {
          setState(INITIAL_BROWSER_SPEECH_STATE);
        }
      };

      recognitionRef.current = recognition;
      setState({ phase: "preparing", error: null, isQuietNotice: false });
      recognition.start();
    } catch (error) {
      recognitionRef.current = null;
      setState({
        phase: "error",
        error:
          error instanceof Error && error.message
            ? error.message
            : m(msg("Could not start voice input")),
        isQuietNotice: false,
      });
    }
  };

  return {
    supported,
    state,
    start,
    stop,
    dismissError,
    abort: () => {
      abort();
      setState(INITIAL_BROWSER_SPEECH_STATE);
    },
  };
}

interface VoiceButtonPresentationProps {
  readonly backend: GalaxyVoiceBackend;
  readonly phase: GalaxyVoicePhase;
  readonly error: string | null;
  readonly isQuietNotice?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly download?: { readonly downloaded: number; readonly total: number } | undefined;
  readonly onStart: () => void;
  readonly onStop: () => void;
  readonly onPrewarm?: (() => void) | undefined;
  readonly onDismissError?: (() => void) | undefined;
  readonly onCancelDownload?: (() => void) | undefined;
  readonly onSkipPostProcessing?: (() => void) | undefined;
}

const GE_MIC_BEVEL_STYLE = {
  boxShadow: "inset 0 1px 0 color-mix(in srgb, var(--ink-primary) 7%, transparent)",
} as const;

const GE_MIC_RECORDING_STYLE = {
  boxShadow:
    "inset 0 1px 0 color-mix(in srgb, var(--alarm-55) 28%, transparent), 0 0 8px color-mix(in srgb, var(--alarm-55) 45%, transparent)",
} as const;

const GE_MIC_BUSY_STYLE = {
  boxShadow:
    "inset 0 1px 0 color-mix(in srgb, var(--accent-65) 24%, transparent), 0 0 8px color-mix(in srgb, var(--accent-65) 35%, transparent)",
} as const;

function VoiceButtonPresentation({
  backend,
  phase,
  error,
  isQuietNotice = false,
  disabled = false,
  download,
  onStart,
  onStop,
  onPrewarm,
  onDismissError,
  onCancelDownload,
  onSkipPostProcessing,
}: VoiceButtonPresentationProps) {
  const gt = useGT();
  const m = useMessages();
  const isDownloading = download !== undefined;
  const isRecording = phase === "recording";
  const isBusy =
    isDownloading ||
    phase === "preparing" ||
    phase === "transcribing" ||
    phase === "post-processing";
  const isUnavailable = phase === "unavailable";
  const isError = phase === "error";
  const canStart = (phase === "idle" || isError) && !isDownloading;

  const downloadPercent = download
    ? speechModelDownloadPercent(download.downloaded, Math.max(1, download.total))
    : null;
  const label = isDownloading
    ? gt`Downloading voice model ${{ percent: downloadPercent ?? 0 }}%`
    : resolveVoiceButtonLabel(phase, error, m);

  const buttonDisabled = isUnavailable || isBusy || (canStart && disabled);

  const handleClick = () => {
    if (isRecording) {
      onStop();
    } else if (canStart && !disabled) {
      onStart();
    }
  };

  const buttonStyle = isRecording
    ? GE_MIC_RECORDING_STYLE
    : isBusy
      ? GE_MIC_BUSY_STYLE
      : GE_MIC_BEVEL_STYLE;

  const buttonElement = (
    <button
      type="button"
      aria-label={label}
      aria-pressed={isRecording}
      aria-busy={isBusy || undefined}
      disabled={buttonDisabled}
      onPointerDown={keepFocus}
      onPointerEnter={phase === "idle" && !isDownloading ? onPrewarm : undefined}
      onFocus={phase === "idle" && !isDownloading ? onPrewarm : undefined}
      onClick={handleClick}
      style={buttonStyle}
      className={cn(
        "inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xs border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--accent-65) disabled:cursor-not-allowed disabled:opacity-45",
        isRecording && "animate-pulse border-(--alarm-55) bg-(--alarm-20) text-(--alarm-65)",
        !isRecording &&
          isBusy &&
          "animate-pulse border-(--accent-65) bg-(--accent-20) text-(--accent-65)",
        !isRecording &&
          !isBusy &&
          isError &&
          !isQuietNotice &&
          "border-(--alarm-55) bg-(--alarm-20) text-(--alarm-65)",
        !isRecording &&
          !isBusy &&
          (!isError || isQuietNotice) &&
          "border-(--line-default) bg-(--bg-surface) text-(--ink-secondary) hover:border-(--accent-65) hover:bg-(--bg-surface-2) hover:text-(--accent-65)",
        isUnavailable && "pointer-events-none",
      )}
      data-galaxy-voice-input=""
      data-voice-phase={phase}
      data-voice-backend={backend}
    >
      {isRecording ? (
        <StopGlyph />
      ) : isBusy ? (
        <Loader2Icon className="size-3.5 animate-spin" />
      ) : (
        <MicIcon className="size-3.5" />
      )}
    </button>
  );

  return (
    <div className="relative flex shrink-0 items-end">
      {/* Inline status / error pill anchored cleanly above the mic button */}
      {isDownloading ? (
        <div
          role="status"
          data-galaxy-voice-status=""
          className="absolute right-0 bottom-full z-20 mb-1.5 flex w-max max-w-64 items-center gap-1.5 rounded-xs border border-(--line-strong) bg-(--bg-surface) px-2 py-1 font-(family-name:--ge-font-mono) text-3xs text-(--ink-secondary) shadow-md"
        >
          <Loader2Icon className="size-3 shrink-0 animate-spin text-(--accent-65)" />
          <span className="truncate">{label}</span>
          {onCancelDownload ? (
            <button
              type="button"
              aria-label={gt`Cancel voice model download`}
              onPointerDown={keepFocus}
              onClick={onCancelDownload}
              className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-xs text-(--ink-muted) hover:bg-(--bg-surface-2) hover:text-(--ink-primary)"
            >
              <XIcon className="size-2.5" />
            </button>
          ) : null}
        </div>
      ) : isError && error ? (
        <div
          role={isQuietNotice ? "status" : "alert"}
          data-galaxy-voice-error=""
          className={cn(
            "absolute right-0 bottom-full z-20 mb-1.5 flex w-max max-w-64 items-center gap-1.5 rounded-xs border bg-(--bg-surface) px-2 py-1 font-(family-name:--ge-font-mono) text-3xs shadow-md",
            isQuietNotice
              ? "border-(--line-strong) text-(--ink-secondary)"
              : "border-(--alarm-55) border-l-2 text-(--alarm-65)",
          )}
        >
          {!isQuietNotice ? (
            <AlertCircleIcon className="size-3 shrink-0 text-(--alarm-55)" />
          ) : null}
          <SharedTooltipTrigger label={error} render={<span className="truncate">{error}</span>} />
          {onDismissError ? (
            <button
              type="button"
              aria-label={gt`Dismiss voice input error`}
              onPointerDown={keepFocus}
              onClick={onDismissError}
              className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-xs text-(--ink-muted) hover:bg-(--bg-surface-2) hover:text-(--ink-primary)"
            >
              <XIcon className="size-2.5" />
            </button>
          ) : null}
        </div>
      ) : phase === "post-processing" && onSkipPostProcessing ? (
        <div
          role="status"
          data-galaxy-voice-status=""
          className="absolute right-0 bottom-full z-20 mb-1.5 flex w-max max-w-64 items-center gap-1.5 rounded-xs border border-(--accent-55) bg-(--bg-surface) px-2 py-1 font-(family-name:--ge-font-mono) text-3xs text-(--ink-secondary) shadow-md"
        >
          <Loader2Icon className="size-3 shrink-0 animate-spin text-(--accent-65)" />
          <span>{gt`Cleaning up...`}</span>
          <button
            type="button"
            onPointerDown={keepFocus}
            onClick={onSkipPostProcessing}
            className="cursor-pointer rounded-xs px-1 font-bold tracking-wider uppercase text-(--accent-65) underline-offset-2 hover:underline"
          >
            {gt({ context: "verb, skips cleaning up the transcript" })`Skip`}
          </button>
        </div>
      ) : null}

      <SharedTooltipTrigger
        label={label}
        disabled={false}
        render={<span className="inline-flex">{buttonElement}</span>}
      />
    </div>
  );
}

export interface GalaxyVoiceInputProps {
  readonly environmentId: EnvironmentId | null;
  readonly projectId?: ProjectId | null | undefined;
  readonly ownerKey: string;
  readonly text: string;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly onTextChange: (nextText: string) => void;
  readonly disabled?: boolean | undefined;
}

function useTranscriptAppender(input: {
  readonly text: string;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly onTextChange: (nextText: string) => void;
}) {
  const latestTextRef = useRef(input.text);
  const latestInputRef = useRef(input);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs latest controlled prompt text and callbacks for async voice callbacks
  useEffect(() => {
    latestTextRef.current = input.text;
    latestInputRef.current = input;
  }, [input]);

  const appendTranscript = useStableCallback((transcript: string) => {
    const field = latestInputRef.current.textareaRef.current;
    const text = field?.value ?? latestTextRef.current;
    const start = field?.selectionStart ?? text.length;
    const end = field?.selectionEnd ?? start;
    const before = text.slice(0, start);
    const after = text.slice(end);
    const left = appendTranscriptText(before, transcript);
    const right = /^[\p{L}\p{N}]/u.test(after) && /[\p{L}\p{N}]$/u.test(left) ? " " : "";
    const nextText = left + right + after;
    if (nextText === text) return;
    const cursor = left.length + right.length;
    latestTextRef.current = nextText;
    latestInputRef.current.onTextChange(nextText);
    if (typeof window !== "undefined") {
      window.requestAnimationFrame(() => {
        const field = latestInputRef.current.textareaRef.current;
        if (!field || !field.isConnected) return;
        field.setSelectionRange(cursor, cursor);
      });
    }
  });

  return { latestTextRef, latestInputRef, appendTranscript };
}

function EnvironmentBackedGalaxyVoiceInput(
  props: Omit<GalaxyVoiceInputProps, "environmentId"> & { readonly environmentId: EnvironmentId },
) {
  const gt = useGT();
  const { latestInputRef, appendTranscript } = useTranscriptAppender({
    text: props.text,
    textareaRef: props.textareaRef,
    onTextChange: props.onTextChange,
  });

  const envSpeech = useEnvironmentSpeechInput({
    environmentId: props.environmentId,
    projectId: props.projectId,
    ownerKey: props.ownerKey,
    disabled: props.disabled,
    offerSetup: false,
    inlineSetup: true,
    readsActivity: false,
    readDraft: () => {
      const current = latestInputRef.current;
      const field = current.textareaRef.current;
      const cursor = field?.selectionStart ?? current.text.length;
      return {
        text: field?.value ?? current.text,
        selection: { start: cursor, end: field?.selectionEnd ?? cursor },
      };
    },
    commitDraft: (nextText, selection) => {
      latestInputRef.current.onTextChange(nextText);
      if (typeof window !== "undefined") {
        window.requestAnimationFrame(() => {
          const field = latestInputRef.current.textareaRef.current;
          if (!field || !field.isConnected) return;
          field.setSelectionRange(selection.start, selection.end);
        });
      }
    },
  });

  const browserSpeech = useBrowserSpeechFallback({
    ownerKey: props.ownerKey,
    disabled: props.disabled ?? false,
    onTranscript: appendTranscript,
  });

  const envQuietNoSpeech =
    envSpeech.state.phase === "error" && envSpeech.state.errorCode === "no-speech";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-dismisses quiet "no speech" state from environment dictation
  useEffect(() => {
    if (!envQuietNoSpeech) return;
    const timer = window.setTimeout(() => {
      envSpeech.cancel();
    }, 2_500);
    return () => window.clearTimeout(timer);
  }, [envQuietNoSpeech, envSpeech]);

  const browserActive = browserSpeech.state.phase !== "idle";
  const envActive = envSpeech.state.phase !== "idle" || envSpeech.download !== undefined;
  const useEnv = !browserActive && (envSpeech.available || envActive);

  let presentation: ReactElement;
  if (useEnv) {
    presentation = (
      <VoiceButtonPresentation
        backend="environment"
        phase={envSpeech.state.phase}
        error={envSpeech.state.error}
        isQuietNotice={envQuietNoSpeech}
        disabled={props.disabled}
        download={envSpeech.download}
        onStart={() => void envSpeech.start()}
        onStop={() => void envSpeech.stop()}
        onPrewarm={envSpeech.prewarm}
        onDismissError={envSpeech.cancel}
        onCancelDownload={() => void envSpeech.setup.cancelDownload()}
        onSkipPostProcessing={envSpeech.skipPostProcessing}
      />
    );
  } else if (envSpeech.busyElsewhere) {
    presentation = (
      <VoiceButtonPresentation
        backend="none"
        phase="unavailable"
        error={gt`Microphone is busy in another chat`}
        disabled
        onStart={() => undefined}
        onStop={() => undefined}
      />
    );
  } else if (browserSpeech.supported) {
    presentation = (
      <VoiceButtonPresentation
        backend="browser"
        phase={browserSpeech.state.phase}
        error={browserSpeech.state.error}
        isQuietNotice={browserSpeech.state.isQuietNotice}
        disabled={props.disabled}
        onStart={browserSpeech.start}
        onStop={browserSpeech.stop}
        onDismissError={browserSpeech.dismissError}
      />
    );
  } else {
    presentation = (
      <VoiceButtonPresentation
        backend="none"
        phase="unavailable"
        error={null}
        disabled
        onStart={() => undefined}
        onStop={() => undefined}
      />
    );
  }

  return (
    <>
      {presentation}
      <VoiceInputSetup
        environmentId={envSpeech.transcriptionEnvironmentId}
        open={envSpeech.setup.open}
        step={envSpeech.setup.step}
        status={envSpeech.status}
        model={envSpeech.setup.model}
        language={envSpeech.setup.language}
        downloading={envSpeech.setup.downloading}
        error={envSpeech.setup.error}
        onOpenChange={envSpeech.setup.setOpen}
        onRetryCatalog={envSpeech.setup.retryCatalog}
        onDownload={() => void envSpeech.setup.download()}
        onCancelDownload={() => void envSpeech.setup.cancelDownload()}
        onStartRecording={() => void envSpeech.setup.startRecording()}
      />
    </>
  );
}

function BrowserOnlyGalaxyVoiceInput(props: Omit<GalaxyVoiceInputProps, "environmentId">) {
  const { appendTranscript } = useTranscriptAppender({
    text: props.text,
    textareaRef: props.textareaRef,
    onTextChange: props.onTextChange,
  });

  const browserSpeech = useBrowserSpeechFallback({
    ownerKey: props.ownerKey,
    disabled: props.disabled ?? false,
    onTranscript: appendTranscript,
  });

  if (!browserSpeech.supported) {
    return (
      <VoiceButtonPresentation
        backend="none"
        phase="unavailable"
        error={null}
        disabled
        onStart={() => undefined}
        onStop={() => undefined}
      />
    );
  }

  return (
    <VoiceButtonPresentation
      backend="browser"
      phase={browserSpeech.state.phase}
      error={browserSpeech.state.error}
      isQuietNotice={browserSpeech.state.isQuietNotice}
      disabled={props.disabled}
      onStart={browserSpeech.start}
      onStop={browserSpeech.stop}
      onDismissError={browserSpeech.dismissError}
    />
  );
}

/**
 * Compact voice dictation control for GalaxyChatView.
 * Reuses T3's local environment transcription (`transcribe-cpp` via `useEnvironmentSpeechInput`)
 * when supported by the active environment, and falls back to browser Web Speech API otherwise.
 */
export function GalaxyVoiceInput(props: GalaxyVoiceInputProps) {
  if (props.environmentId !== null) {
    return (
      <EnvironmentBackedGalaxyVoiceInput
        environmentId={props.environmentId}
        projectId={props.projectId}
        ownerKey={props.ownerKey}
        text={props.text}
        textareaRef={props.textareaRef}
        onTextChange={props.onTextChange}
        disabled={props.disabled}
      />
    );
  }

  return (
    <BrowserOnlyGalaxyVoiceInput
      projectId={props.projectId}
      ownerKey={props.ownerKey}
      text={props.text}
      textareaRef={props.textareaRef}
      onTextChange={props.onTextChange}
      disabled={props.disabled}
    />
  );
}
