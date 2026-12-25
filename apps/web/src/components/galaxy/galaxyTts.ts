export const GE_TTS_ENABLED_STORAGE_KEY = "ge.tts.enabled";
export const GE_TTS_RATE_STORAGE_KEY = "ge.tts.rate";
export const GE_TTS_VOICE_STORAGE_KEY = "ge.tts.voice";

export const GE_TTS_DEFAULT_RATE = 1.0;
export const GE_TTS_MIN_RATE = 0.5;
export const GE_TTS_MAX_RATE = 2.0;
export const GE_TTS_RATE_PRESETS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export interface SpeakTextOptions {
  /** Cancel any currently queued or speaking utterance before speaking. Defaults to `true`. */
  readonly cancel?: boolean;
  /** Speech rate (browser range 0.1–10). Defaults to saved `ge.tts.rate` (1.0). */
  readonly rate?: number;
  /** Speech pitch (browser range 0–2). */
  readonly pitch?: number;
  /** Speech volume (browser range 0–1). */
  readonly volume?: number;
  /** Optional BCP-47 language tag (e.g. "en-US"). */
  readonly lang?: string;
  /** Optional SpeechSynthesisVoice.voiceURI override. Defaults to saved `ge.tts.voice`. */
  readonly voiceUri?: string;
  /** Speak even when `ge.tts.enabled` is false. Defaults to `false`. */
  readonly force?: boolean;
}

export interface TtsSnapshot {
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly speaking: boolean;
  readonly rate: number;
  readonly voiceUri: string | null;
  readonly voices: ReadonlyArray<SpeechSynthesisVoice>;
}

export interface AutoReadObserveOptions {
  /** Whether auto-read is currently enabled. Defaults to `getTtsEnabled()`. */
  readonly enabled?: boolean;
  /**
   * Optional conversation/thread scope key. Changing it re-arms mount suppression so opening
   * or switching to an existing chat does not blare its last reply.
   */
  readonly threadKey?: string | null;
  /** Optional explicit message/item key used for deduplication alongside speakable text. */
  readonly messageKey?: string | null;
}

export interface AutoReadTracker {
  /**
   * Evaluates an observed assistant reply and returns the speakable text to read aloud,
   * or `null` if it should be skipped (initial mount, thread switch, disabled, empty, or duplicate).
   */
  observe(text: string | null | undefined, options?: AutoReadObserveOptions): string | null;
  /** Resets mount-suppression and deduplication state. */
  reset(): void;
  /** Whether this tracker has observed at least one value for the current thread scope. */
  isInitialized(): boolean;
  /** Last deduplication key recorded by this tracker. */
  getLastKey(): string | null;
}

type UtteranceConstructor = new (text?: string) => SpeechSynthesisUtterance;
type TtsChangeListener = () => void;

const EMPTY_VOICES: ReadonlyArray<SpeechSynthesisVoice> = Object.freeze([]);

const SERVER_TTS_SNAPSHOT: TtsSnapshot = Object.freeze({
  supported: false,
  enabled: false,
  speaking: false,
  rate: GE_TTS_DEFAULT_RATE,
  voiceUri: null,
  voices: EMPTY_VOICES,
});

const ttsListeners = new Set<TtsChangeListener>();

let activeSpeaking = false;
let currentUtterance: SpeechSynthesisUtterance | null = null;
let activeSynth: SpeechSynthesis | null = null;
let cachedSnapshot: TtsSnapshot | null = null;

let attachedVoicesSynth: SpeechSynthesis | null = null;
let attachedStorageWindow: Window | null = null;

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function getSpeechSynthesis(): SpeechSynthesis | null {
  if (typeof window === "undefined") return null;
  try {
    const synth = window.speechSynthesis;
    if (!synth || typeof synth.speak !== "function" || typeof synth.cancel !== "function") {
      return null;
    }
    return synth;
  } catch {
    return null;
  }
}

function getUtteranceConstructor(): UtteranceConstructor | null {
  if (typeof window !== "undefined" && typeof window.SpeechSynthesisUtterance === "function") {
    return window.SpeechSynthesisUtterance;
  }
  if (typeof SpeechSynthesisUtterance === "function") {
    return SpeechSynthesisUtterance;
  }
  return null;
}

function clampTtsRate(rate: number): number {
  if (typeof rate !== "number" || !Number.isFinite(rate)) {
    return GE_TTS_DEFAULT_RATE;
  }
  return Math.min(GE_TTS_MAX_RATE, Math.max(GE_TTS_MIN_RATE, rate));
}

function notifyTtsListeners(): void {
  for (const listener of Array.from(ttsListeners)) {
    try {
      listener();
    } catch {
      // Isolate subscriber errors so all listeners receive updates.
    }
  }
}

function handleVoicesChanged(): void {
  notifyTtsListeners();
}

function handleStorageEvent(event: StorageEvent): void {
  if (
    event.key === null ||
    event.key === GE_TTS_ENABLED_STORAGE_KEY ||
    event.key === GE_TTS_RATE_STORAGE_KEY ||
    event.key === GE_TTS_VOICE_STORAGE_KEY
  ) {
    notifyTtsListeners();
  }
}

function attachBrowserListeners(): void {
  const synth = getSpeechSynthesis();
  if (synth && attachedVoicesSynth !== synth) {
    detachVoicesListener();
    try {
      if (typeof synth.addEventListener === "function") {
        synth.addEventListener("voiceschanged", handleVoicesChanged);
        attachedVoicesSynth = synth;
      }
    } catch {
      // Ignore environments without addEventListener on speechSynthesis.
    }
  }

  if (typeof window !== "undefined" && attachedStorageWindow !== window) {
    detachStorageListener();
    try {
      if (typeof window.addEventListener === "function") {
        window.addEventListener("storage", handleStorageEvent);
        attachedStorageWindow = window;
      }
    } catch {
      // Ignore environments without window.addEventListener.
    }
  }
}

function detachVoicesListener(): void {
  if (!attachedVoicesSynth) return;
  try {
    if (typeof attachedVoicesSynth.removeEventListener === "function") {
      attachedVoicesSynth.removeEventListener("voiceschanged", handleVoicesChanged);
    }
  } catch {
    // Ignore cleanup errors.
  }
  attachedVoicesSynth = null;
}

function detachStorageListener(): void {
  if (!attachedStorageWindow) return;
  try {
    if (typeof attachedStorageWindow.removeEventListener === "function") {
      attachedStorageWindow.removeEventListener("storage", handleStorageEvent);
    }
  } catch {
    // Ignore cleanup errors.
  }
  attachedStorageWindow = null;
}

export function isTtsSupported(): boolean {
  return getSpeechSynthesis() !== null && getUtteranceConstructor() !== null;
}

export function getTtsEnabled(): boolean {
  const storage = getStorage();
  if (!storage) return false;
  try {
    return storage.getItem(GE_TTS_ENABLED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function setTtsEnabled(enabled: boolean): boolean {
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(GE_TTS_ENABLED_STORAGE_KEY, enabled ? "true" : "false");
    } catch {
      // Ignore storage quota or privacy-mode errors.
    }
  }
  if (!enabled) {
    stopSpeechInternal(false);
  }
  notifyTtsListeners();
  return enabled;
}

export function toggleTtsEnabled(): boolean {
  return setTtsEnabled(!getTtsEnabled());
}

export function getTtsRate(): number {
  const storage = getStorage();
  if (!storage) return GE_TTS_DEFAULT_RATE;
  try {
    const raw = storage.getItem(GE_TTS_RATE_STORAGE_KEY);
    if (raw === null || raw.trim().length === 0) return GE_TTS_DEFAULT_RATE;
    return clampTtsRate(Number(raw));
  } catch {
    return GE_TTS_DEFAULT_RATE;
  }
}

export function setTtsRate(rate: number): number {
  const clamped = clampTtsRate(rate);
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(GE_TTS_RATE_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage quota or privacy-mode errors.
    }
  }
  notifyTtsListeners();
  return clamped;
}

export function getTtsVoiceUri(): string | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(GE_TTS_VOICE_STORAGE_KEY);
    if (raw === null) return null;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export function setTtsVoiceUri(voiceUri: string | null | undefined): string | null {
  const normalized =
    typeof voiceUri === "string" && voiceUri.trim().length > 0 ? voiceUri.trim() : null;
  const storage = getStorage();
  if (storage) {
    try {
      if (normalized === null) {
        storage.removeItem(GE_TTS_VOICE_STORAGE_KEY);
      } else {
        storage.setItem(GE_TTS_VOICE_STORAGE_KEY, normalized);
      }
    } catch {
      // Ignore storage quota or privacy-mode errors.
    }
  }
  notifyTtsListeners();
  return normalized;
}

export function listTtsVoices(): ReadonlyArray<SpeechSynthesisVoice> {
  const synth = getSpeechSynthesis();
  if (!synth || typeof synth.getVoices !== "function") {
    return EMPTY_VOICES;
  }
  try {
    const raw = synth.getVoices();
    if (!Array.isArray(raw) || raw.length === 0) {
      return EMPTY_VOICES;
    }
    return raw.filter(
      (voice): voice is SpeechSynthesisVoice =>
        voice !== null &&
        typeof voice === "object" &&
        typeof voice.voiceURI === "string" &&
        voice.voiceURI.length > 0,
    );
  } catch {
    return EMPTY_VOICES;
  }
}

export function isSpeaking(): boolean {
  const synth = getSpeechSynthesis();
  if (!synth) {
    activeSpeaking = false;
    currentUtterance = null;
    activeSynth = null;
    return false;
  }
  if (activeSynth !== null && activeSynth !== synth) {
    activeSpeaking = false;
    currentUtterance = null;
    activeSynth = null;
  }
  if (activeSpeaking) return true;
  try {
    return synth.speaking === true;
  } catch {
    return false;
  }
}

export function subscribeTtsChanges(listener: TtsChangeListener): () => void {
  ttsListeners.add(listener);
  if (ttsListeners.size === 1) {
    attachBrowserListeners();
  }
  return () => {
    ttsListeners.delete(listener);
    if (ttsListeners.size === 0) {
      detachVoicesListener();
      detachStorageListener();
    }
  };
}

function voicesEqual(
  a: ReadonlyArray<SpeechSynthesisVoice>,
  b: ReadonlyArray<SpeechSynthesisVoice>,
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (
      left?.voiceURI !== right?.voiceURI ||
      left?.name !== right?.name ||
      left?.lang !== right?.lang
    ) {
      return false;
    }
  }
  return true;
}

export function getTtsSnapshot(): TtsSnapshot {
  const supported = isTtsSupported();
  const enabled = getTtsEnabled();
  const speaking = isSpeaking();
  const rate = getTtsRate();
  const voiceUri = getTtsVoiceUri();
  const voices = supported ? listTtsVoices() : EMPTY_VOICES;

  if (
    cachedSnapshot !== null &&
    cachedSnapshot.supported === supported &&
    cachedSnapshot.enabled === enabled &&
    cachedSnapshot.speaking === speaking &&
    cachedSnapshot.rate === rate &&
    cachedSnapshot.voiceUri === voiceUri &&
    voicesEqual(cachedSnapshot.voices, voices)
  ) {
    return cachedSnapshot;
  }

  cachedSnapshot = Object.freeze({
    supported,
    enabled,
    speaking,
    rate,
    voiceUri,
    voices,
  });
  return cachedSnapshot;
}

export function getTtsServerSnapshot(): TtsSnapshot {
  return SERVER_TTS_SNAPSHOT;
}

/**
 * Strips markdown formatting, code fences, and raw URLs so text sounds natural when spoken.
 */
export function extractSpeakableText(raw: string): string {
  if (!raw) return "";

  let text = raw.replace(/\r\n?/g, "\n");

  // Drop fenced code blocks (``` or ~~~) completely.
  text = text.replace(/(^|\n)[ \t]*(```+|~~~+)[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g, "\n");
  // Handle unclosed trailing code fence gracefully.
  text = text.replace(/(^|\n)[ \t]*(```+|~~~+)[\s\S]*$/g, "\n");

  // Images -> alt text; links -> link label.
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

  // Unwrap inline code spans.
  text = text.replace(/`([^`\n]+)`/g, "$1");

  // Strip simple HTML tags.
  text = text.replace(/<\/?[a-zA-Z][^>]*>/g, " ");

  // Strip horizontal rules, headings, blockquotes, and list markers.
  text = text.replace(/^[ \t]*([-*_])(?:\s*\1){2,}[ \t]*$/gm, " ");
  text = text.replace(/^[ \t]*#{1,6}[ \t]+/gm, "");
  text = text.replace(/^[ \t]*>[ \t]?/gm, "");
  text = text.replace(/^[ \t]*[-*+][ \t]+/gm, "");
  text = text.replace(/^[ \t]*\d+\.[ \t]+/gm, "");

  // Strip emphasis and strikethrough delimiters without breaking snake_case identifiers.
  text = text.replace(/(\*\*|__|~~)([\s\S]*?)\1/g, "$2");
  text = text.replace(/(^|[^\w])\*([^*\n]+)\*(?!\w)/g, "$1$2");
  text = text.replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, "$1$2");

  // Drop raw URLs so speech synthesis doesn't spell out long addresses.
  text = text.replace(/\bhttps?:\/\/[^\s)]+/gi, "");

  // Normalize line breaks and whitespace.
  text = text.replace(/[ \t]*\n+[ \t]*/g, " ");
  text = text.replace(/\s{2,}/g, " ");

  return text.trim();
}

function stopSpeechInternal(notify: boolean): void {
  const wasSpeaking = isSpeaking();
  currentUtterance = null;
  activeSpeaking = false;
  activeSynth = null;

  const synth = getSpeechSynthesis();
  if (synth) {
    try {
      synth.cancel();
    } catch {
      // Ignore browser speech synthesis errors.
    }
  }

  if (notify && wasSpeaking) {
    notifyTtsListeners();
  }
}

export function stopSpeech(): void {
  stopSpeechInternal(true);
}

export function speakText(text: string, opts?: SpeakTextOptions): boolean {
  if (!opts?.force && !getTtsEnabled()) return false;

  const synth = getSpeechSynthesis();
  const UtteranceCtor = getUtteranceConstructor();
  if (!synth || !UtteranceCtor) return false;

  const speakable = extractSpeakableText(text);
  if (!speakable) return false;

  let utterance: SpeechSynthesisUtterance | null = null;
  try {
    if (opts?.cancel ?? true) {
      currentUtterance = null;
      activeSpeaking = false;
      activeSynth = null;
      synth.cancel();
    }
    utterance = new UtteranceCtor(speakable);

    const effectiveRate =
      typeof opts?.rate === "number" && Number.isFinite(opts.rate) ? opts.rate : getTtsRate();
    utterance.rate = effectiveRate;

    if (typeof opts?.pitch === "number" && Number.isFinite(opts.pitch)) {
      utterance.pitch = opts.pitch;
    }
    if (typeof opts?.volume === "number" && Number.isFinite(opts.volume)) {
      utterance.volume = opts.volume;
    }

    const desiredVoiceUri =
      typeof opts?.voiceUri === "string" && opts.voiceUri.trim().length > 0
        ? opts.voiceUri.trim()
        : getTtsVoiceUri();
    if (desiredVoiceUri) {
      const matchedVoice = listTtsVoices().find((voice) => voice.voiceURI === desiredVoiceUri);
      if (matchedVoice) {
        utterance.voice = matchedVoice;
        if (!opts?.lang && matchedVoice.lang) {
          utterance.lang = matchedVoice.lang;
        }
      }
    }

    if (typeof opts?.lang === "string" && opts.lang.length > 0) {
      utterance.lang = opts.lang;
    }

    const trackedUtterance = utterance;
    currentUtterance = trackedUtterance;
    activeSynth = synth;
    activeSpeaking = true;

    trackedUtterance.onstart = () => {
      if (currentUtterance === trackedUtterance) {
        activeSpeaking = true;
        notifyTtsListeners();
      }
    };
    trackedUtterance.onend = () => {
      if (currentUtterance === trackedUtterance) {
        currentUtterance = null;
        activeSpeaking = false;
        notifyTtsListeners();
      }
    };
    trackedUtterance.onerror = () => {
      if (currentUtterance === trackedUtterance) {
        currentUtterance = null;
        activeSpeaking = false;
        notifyTtsListeners();
      }
    };

    synth.speak(trackedUtterance);
    notifyTtsListeners();
    return true;
  } catch {
    if (utterance !== null && currentUtterance === utterance) {
      currentUtterance = null;
      activeSpeaking = false;
      activeSynth = null;
      notifyTtsListeners();
    }
    return false;
  }
}

/**
 * Pure tracker for auto-reading newly arrived assistant replies.
 * Suppresses the initial mount observation (and thread switches when `threadKey` is passed),
 * skips empty/disabled replies, and deduplicates repeated updates.
 */
export function createAutoReadTracker(): AutoReadTracker {
  let initialized = false;
  let lastKey: string | null = null;
  let currentThreadKey: string | null | undefined = undefined;

  return {
    observe(text: string | null | undefined, options?: AutoReadObserveOptions): string | null {
      const speakable = extractSpeakableText(text ?? "");
      const dedupeKey =
        speakable.length > 0
          ? options?.messageKey
            ? `${options.messageKey}\0${speakable}`
            : speakable
          : null;

      if (options !== undefined && "threadKey" in options) {
        const nextThreadKey = options.threadKey ?? null;
        if (currentThreadKey !== undefined && nextThreadKey !== currentThreadKey) {
          initialized = false;
          lastKey = null;
        }
        currentThreadKey = nextThreadKey;
      }

      if (!initialized) {
        initialized = true;
        lastKey = dedupeKey;
        return null;
      }

      if (dedupeKey === null) {
        return null;
      }

      if (dedupeKey === lastKey) {
        return null;
      }

      lastKey = dedupeKey;

      const enabled = options?.enabled ?? getTtsEnabled();
      if (!enabled) {
        return null;
      }

      return speakable;
    },

    reset(): void {
      initialized = false;
      lastKey = null;
      currentThreadKey = undefined;
    },

    isInitialized(): boolean {
      return initialized;
    },

    getLastKey(): string | null {
      return lastKey;
    },
  };
}
