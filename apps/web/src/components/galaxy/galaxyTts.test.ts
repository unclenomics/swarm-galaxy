import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createAutoReadTracker,
  extractSpeakableText,
  GE_TTS_DEFAULT_RATE,
  GE_TTS_ENABLED_STORAGE_KEY,
  GE_TTS_MAX_RATE,
  GE_TTS_MIN_RATE,
  GE_TTS_RATE_STORAGE_KEY,
  GE_TTS_VOICE_STORAGE_KEY,
  getTtsEnabled,
  getTtsRate,
  getTtsServerSnapshot,
  getTtsSnapshot,
  getTtsVoiceUri,
  isSpeaking,
  isTtsSupported,
  listTtsVoices,
  setTtsEnabled,
  setTtsRate,
  setTtsVoiceUri,
  speakText,
  stopSpeech,
  subscribeTtsChanges,
  toggleTtsEnabled,
} from "./galaxyTts";

class FakeUtterance {
  text: string;
  rate = 1;
  pitch = 1;
  volume = 1;
  lang = "";
  voice: SpeechSynthesisVoice | null = null;
  onstart: ((this: SpeechSynthesisUtterance, ev: SpeechSynthesisEvent) => unknown) | null = null;
  onend: ((this: SpeechSynthesisUtterance, ev: SpeechSynthesisEvent) => unknown) | null = null;
  onerror: ((this: SpeechSynthesisUtterance, ev: SpeechSynthesisErrorEvent) => unknown) | null =
    null;

  constructor(text = "") {
    this.text = text;
  }
}

function makeFakeVoice(overrides: {
  voiceURI: string;
  name?: string;
  lang?: string;
  default?: boolean;
  localService?: boolean;
}): SpeechSynthesisVoice {
  return {
    voiceURI: overrides.voiceURI,
    name: overrides.name ?? overrides.voiceURI,
    lang: overrides.lang ?? "en-US",
    default: overrides.default ?? false,
    localService: overrides.localService ?? true,
  };
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function installMockWindow(options?: {
  readonly withSpeech?: boolean;
  readonly voices?: ReadonlyArray<SpeechSynthesisVoice>;
  readonly omitGetVoices?: boolean;
}) {
  const storage = createMemoryStorage();
  const speak = vi.fn();
  const cancel = vi.fn();
  const speechListeners = new Map<string, Set<EventListener>>();
  const windowListeners = new Map<string, Set<EventListener>>();
  let voices: ReadonlyArray<SpeechSynthesisVoice> = options?.voices ?? [];

  const mockWindow: Record<string, unknown> = {
    localStorage: storage,
    addEventListener: vi.fn((type: string, listener: EventListener) => {
      const set = windowListeners.get(type) ?? new Set<EventListener>();
      set.add(listener);
      windowListeners.set(type, set);
    }),
    removeEventListener: vi.fn((type: string, listener: EventListener) => {
      windowListeners.get(type)?.delete(listener);
    }),
  };

  if (options?.withSpeech ?? true) {
    const synth: Record<string, unknown> = {
      speak,
      cancel,
      speaking: false,
      addEventListener: vi.fn((type: string, listener: EventListener) => {
        const set = speechListeners.get(type) ?? new Set<EventListener>();
        set.add(listener);
        speechListeners.set(type, set);
      }),
      removeEventListener: vi.fn((type: string, listener: EventListener) => {
        speechListeners.get(type)?.delete(listener);
      }),
    };
    if (!options?.omitGetVoices) {
      synth.getVoices = vi.fn(() => Array.from(voices));
    }
    mockWindow.speechSynthesis = synth;
    mockWindow.SpeechSynthesisUtterance = FakeUtterance;
  }

  vi.stubGlobal("window", mockWindow);

  return {
    storage,
    speak,
    cancel,
    setVoices(next: ReadonlyArray<SpeechSynthesisVoice>) {
      voices = next;
    },
    emitVoicesChanged() {
      for (const listener of speechListeners.get("voiceschanged") ?? []) {
        listener(new Event("voiceschanged"));
      }
    },
    emitStorage(key: string | null) {
      for (const listener of windowListeners.get("storage") ?? []) {
        listener({ key } as StorageEvent);
      }
    },
  };
}

afterEach(() => {
  stopSpeech();
  vi.unstubAllGlobals();
});

describe("extractSpeakableText", () => {
  it("strips fenced code blocks, markdown syntax, links, and URLs cleanly", () => {
    const input = [
      "# Build Status",
      "",
      "All **3 checks** passed for [GE-094](https://example.com/ge-094).",
      "",
      "```ts",
      "const secret = 42;",
      "console.log(secret);",
      "```",
      "",
      "- Updated `galaxy_tts` helper",
      "- See https://internal.example/logs for details",
      "> Ready for _review_ and ~~old~~ notes.",
    ].join("\n");

    expect(extractSpeakableText(input)).toBe(
      "Build Status All 3 checks passed for GE-094. Updated galaxy_tts helper See for details Ready for review and old notes.",
    );
  });

  it("returns empty string for empty or code-only input", () => {
    expect(extractSpeakableText("")).toBe("");
    expect(extractSpeakableText("   \n\t  ")).toBe("");
    expect(extractSpeakableText("```js\nconst x = 1;\n```")).toBe("");
  });
});

describe("galaxyTts persistence and speech guards (backwards-compatible)", () => {
  it("is safe in Node/SSR when window is undefined", () => {
    vi.stubGlobal("window", undefined);
    expect(isTtsSupported()).toBe(false);
    expect(getTtsEnabled()).toBe(false);
    expect(setTtsEnabled(true)).toBe(true);
    expect(getTtsRate()).toBe(GE_TTS_DEFAULT_RATE);
    expect(setTtsRate(1.5)).toBe(1.5);
    expect(getTtsVoiceUri()).toBeNull();
    expect(setTtsVoiceUri("voice-1")).toBe("voice-1");
    expect(listTtsVoices()).toEqual([]);
    expect(isSpeaking()).toBe(false);
    expect(getTtsServerSnapshot()).toEqual({
      supported: false,
      enabled: false,
      speaking: false,
      rate: GE_TTS_DEFAULT_RATE,
      voiceUri: null,
      voices: [],
    });
    expect(speakText("Hello world", { force: true })).toBe(false);
    expect(() => stopSpeech()).not.toThrow();
  });

  it("defaults ge.tts.enabled to false and persists toggles in localStorage", () => {
    const { storage, cancel } = installMockWindow();

    expect(isTtsSupported()).toBe(true);
    expect(getTtsEnabled()).toBe(false);
    expect(storage.getItem(GE_TTS_ENABLED_STORAGE_KEY)).toBeNull();

    expect(toggleTtsEnabled()).toBe(true);
    expect(getTtsEnabled()).toBe(true);
    expect(storage.getItem(GE_TTS_ENABLED_STORAGE_KEY)).toBe("true");

    expect(toggleTtsEnabled()).toBe(false);
    expect(getTtsEnabled()).toBe(false);
    expect(storage.getItem(GE_TTS_ENABLED_STORAGE_KEY)).toBe("false");
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("no-ops when disabled or when speechSynthesis is unavailable", () => {
    const { speak } = installMockWindow();
    expect(speakText("Hello there")).toBe(false);
    expect(speak).not.toHaveBeenCalled();

    installMockWindow({ withSpeech: false });
    setTtsEnabled(true);
    expect(isTtsSupported()).toBe(false);
    expect(speakText("Hello there")).toBe(false);
  });

  it("speaks cleaned text, cancels stale utterances by default, and respects opts", () => {
    const { speak, cancel } = installMockWindow();
    setTtsEnabled(true);

    const ok = speakText("**Done!** Check `galaxyTts.ts`.", {
      rate: 1.15,
      pitch: 1.0,
      volume: 0.9,
      lang: "en-US",
    });

    expect(ok).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledTimes(1);

    const spoken = speak.mock.calls[0]?.[0] as FakeUtterance;
    expect(spoken.text).toBe("Done! Check galaxyTts.ts.");
    expect(spoken.rate).toBe(1.15);
    expect(spoken.pitch).toBe(1.0);
    expect(spoken.volume).toBe(0.9);
    expect(spoken.lang).toBe("en-US");

    // cancel: false skips canceling prior utterance.
    expect(speakText("Queued line", { cancel: false })).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledTimes(2);

    stopSpeech();
    expect(cancel).toHaveBeenCalledTimes(2);
  });
});

describe("voice and rate persistence", () => {
  it("persists ge.tts.rate with clamping between 0.5 and 2.0 and falls back to 1.0", () => {
    const { storage } = installMockWindow();

    expect(getTtsRate()).toBe(1.0);
    expect(setTtsRate(1.5)).toBe(1.5);
    expect(storage.getItem(GE_TTS_RATE_STORAGE_KEY)).toBe("1.5");
    expect(getTtsRate()).toBe(1.5);

    expect(setTtsRate(0.1)).toBe(GE_TTS_MIN_RATE);
    expect(getTtsRate()).toBe(0.5);

    expect(setTtsRate(5.0)).toBe(GE_TTS_MAX_RATE);
    expect(getTtsRate()).toBe(2.0);

    expect(setTtsRate(Number.NaN)).toBe(GE_TTS_DEFAULT_RATE);
    expect(getTtsRate()).toBe(1.0);

    storage.setItem(GE_TTS_RATE_STORAGE_KEY, "not-a-number");
    expect(getTtsRate()).toBe(1.0);

    storage.setItem(GE_TTS_RATE_STORAGE_KEY, "99");
    expect(getTtsRate()).toBe(2.0);
  });

  it("persists and clears ge.tts.voice in localStorage", () => {
    const { storage } = installMockWindow();

    expect(getTtsVoiceUri()).toBeNull();
    expect(setTtsVoiceUri("  com.apple.voice.Samantha  ")).toBe("com.apple.voice.Samantha");
    expect(storage.getItem(GE_TTS_VOICE_STORAGE_KEY)).toBe("com.apple.voice.Samantha");
    expect(getTtsVoiceUri()).toBe("com.apple.voice.Samantha");

    expect(setTtsVoiceUri("")).toBeNull();
    expect(storage.getItem(GE_TTS_VOICE_STORAGE_KEY)).toBeNull();
    expect(getTtsVoiceUri()).toBeNull();

    setTtsVoiceUri("voice-a");
    expect(setTtsVoiceUri(null)).toBeNull();
    expect(storage.getItem(GE_TTS_VOICE_STORAGE_KEY)).toBeNull();
  });

  it("lists voices safely and handles missing getVoices", () => {
    const voiceA = makeFakeVoice({ voiceURI: "voice-a", name: "Aria", lang: "en-US" });
    const voiceB = makeFakeVoice({ voiceURI: "voice-b", name: "Bruno", lang: "en-GB" });
    installMockWindow({ voices: [voiceA, voiceB] });

    expect(listTtsVoices()).toEqual([voiceA, voiceB]);

    installMockWindow({ omitGetVoices: true });
    expect(listTtsVoices()).toEqual([]);
  });

  it("applies saved rate and matching SpeechSynthesisVoice in speakText unless overridden", () => {
    const voiceA = makeFakeVoice({ voiceURI: "voice-a", name: "Aria", lang: "en-US" });
    const voiceB = makeFakeVoice({ voiceURI: "voice-b", name: "Bruno", lang: "en-GB" });
    const { speak } = installMockWindow({ voices: [voiceA, voiceB] });

    setTtsEnabled(true);
    setTtsRate(1.75);
    setTtsVoiceUri("voice-b");

    expect(speakText("Using saved settings")).toBe(true);
    const first = speak.mock.calls[0]?.[0] as FakeUtterance;
    expect(first.rate).toBe(1.75);
    expect(first.voice).toBe(voiceB);
    expect(first.lang).toBe("en-GB");

    // Explicit opts override saved rate, voice, and lang.
    expect(
      speakText("Overridden settings", {
        rate: 0.9,
        voiceUri: "voice-a",
        lang: "fr-FR",
      }),
    ).toBe(true);
    const second = speak.mock.calls[1]?.[0] as FakeUtterance;
    expect(second.rate).toBe(0.9);
    expect(second.voice).toBe(voiceA);
    expect(second.lang).toBe("fr-FR");
  });
});

describe("isSpeaking, utterance lifecycle events, and subscribeTtsChanges", () => {
  it("tracks speaking state across speakText, onstart, onend, onerror, and stopSpeech", () => {
    const { speak } = installMockWindow();
    const listener = vi.fn();
    const unsubscribe = subscribeTtsChanges(listener);

    expect(isSpeaking()).toBe(false);
    setTtsEnabled(true);
    listener.mockClear();

    expect(speakText("First utterance")).toBe(true);
    expect(isSpeaking()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    const first = speak.mock.calls[0]?.[0] as FakeUtterance;
    first.onstart?.call(first as unknown as SpeechSynthesisUtterance, {} as SpeechSynthesisEvent);
    expect(isSpeaking()).toBe(true);

    first.onend?.call(first as unknown as SpeechSynthesisUtterance, {} as SpeechSynthesisEvent);
    expect(isSpeaking()).toBe(false);

    // onerror also clears speaking state cleanly.
    expect(speakText("Second utterance")).toBe(true);
    expect(isSpeaking()).toBe(true);
    const second = speak.mock.calls[1]?.[0] as FakeUtterance;
    second.onerror?.call(
      second as unknown as SpeechSynthesisUtterance,
      {} as SpeechSynthesisErrorEvent,
    );
    expect(isSpeaking()).toBe(false);

    // stopSpeech clears speaking state and notifies subscribers.
    expect(speakText("Third utterance")).toBe(true);
    expect(isSpeaking()).toBe(true);
    listener.mockClear();
    stopSpeech();
    expect(isSpeaking()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);

    // Disabling TTS stops speech as well.
    expect(speakText("Fourth utterance", { force: true })).toBe(true);
    expect(isSpeaking()).toBe(true);
    setTtsEnabled(false);
    expect(isSpeaking()).toBe(false);

    unsubscribe();
  });

  it("notifies subscribers on settings changes, voiceschanged, and storage events", () => {
    const voice = makeFakeVoice({ voiceURI: "voice-1", name: "Nova", lang: "en-US" });
    const { setVoices, emitVoicesChanged, emitStorage } = installMockWindow({ voices: [] });

    const listener = vi.fn();
    const unsubscribe = subscribeTtsChanges(listener);

    const initialSnapshot = getTtsSnapshot();
    expect(getTtsSnapshot()).toBe(initialSnapshot);

    setTtsRate(1.25);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getTtsSnapshot().rate).toBe(1.25);

    setTtsVoiceUri("voice-1");
    expect(listener).toHaveBeenCalledTimes(2);
    expect(getTtsSnapshot().voiceUri).toBe("voice-1");

    setVoices([voice]);
    emitVoicesChanged();
    expect(listener).toHaveBeenCalledTimes(3);
    expect(getTtsSnapshot().voices).toEqual([voice]);

    emitStorage(GE_TTS_ENABLED_STORAGE_KEY);
    expect(listener).toHaveBeenCalledTimes(4);

    // Unrelated localStorage key does not trigger spurious updates.
    emitStorage("unrelated.key");
    expect(listener).toHaveBeenCalledTimes(4);

    unsubscribe();

    setTtsRate(1.5);
    expect(listener).toHaveBeenCalledTimes(4);
  });
});

describe("createAutoReadTracker", () => {
  it("suppresses initial mount value so opening an old chat does not blare its last reply", () => {
    const tracker = createAutoReadTracker();

    expect(tracker.isInitialized()).toBe(false);
    expect(tracker.observe("Old historical reply", { enabled: true })).toBeNull();
    expect(tracker.isInitialized()).toBe(true);
    expect(tracker.getLastKey()).toBe("Old historical reply");

    // Repeated observation of the same text stays suppressed.
    expect(tracker.observe("Old historical reply", { enabled: true })).toBeNull();

    // Brand new reply speaks cleaned text and deduplicates repeats.
    expect(tracker.observe("**New** reply with `code`.", { enabled: true })).toBe(
      "New reply with code.",
    );
    expect(tracker.observe("**New** reply with `code`.", { enabled: true })).toBeNull();
  });

  it("speaks the first reply when mounted on an empty/new chat", () => {
    const tracker = createAutoReadTracker();

    expect(tracker.observe(null, { enabled: true })).toBeNull();
    expect(tracker.isInitialized()).toBe(true);

    expect(tracker.observe("Hello from new chat!", { enabled: true })).toBe("Hello from new chat!");
  });

  it("skips empty/code-only updates and respects enabled toggle without blaring stale text", () => {
    const tracker = createAutoReadTracker();

    // Initial mount with existing text.
    expect(tracker.observe("Initial reply", { enabled: false })).toBeNull();

    // Reply arrives while disabled: skipped, and recorded so enabling later does not blare it.
    expect(tracker.observe("Reply while muted", { enabled: false })).toBeNull();
    expect(tracker.observe("Reply while muted", { enabled: true })).toBeNull();

    // Empty and code-only messages are skipped and do not reset deduplication.
    expect(tracker.observe("", { enabled: true })).toBeNull();
    expect(tracker.observe("```ts\nconst a = 1;\n```", { enabled: true })).toBeNull();
    expect(tracker.observe("Reply while muted", { enabled: true })).toBeNull();

    // Subsequent new reply while enabled speaks.
    expect(tracker.observe("Live reply after unmute", { enabled: true })).toBe(
      "Live reply after unmute",
    );
  });

  it("re-arms mount suppression when switching threads via threadKey or reset()", () => {
    const tracker = createAutoReadTracker();

    expect(tracker.observe("Thread A old", { threadKey: "thread-a", enabled: true })).toBeNull();
    expect(tracker.observe("Thread A new", { threadKey: "thread-a", enabled: true })).toBe(
      "Thread A new",
    );

    // Switching to Thread B suppresses Thread B's existing reply.
    expect(tracker.observe("Thread B old", { threadKey: "thread-b", enabled: true })).toBeNull();
    expect(tracker.observe("Thread B new", { threadKey: "thread-b", enabled: true })).toBe(
      "Thread B new",
    );

    // Explicit reset suppresses the next observed reply again.
    tracker.reset();
    expect(tracker.isInitialized()).toBe(false);
    expect(tracker.observe("After reopen", { threadKey: "thread-b", enabled: true })).toBeNull();
    expect(tracker.observe("Fresh reply", { threadKey: "thread-b", enabled: true })).toBe(
      "Fresh reply",
    );
  });

  it("reads enabled state from getTtsEnabled() by default when enabled option is omitted", () => {
    installMockWindow();
    const tracker = createAutoReadTracker();

    expect(tracker.observe(null)).toBeNull();

    // Default ge.tts.enabled is false.
    expect(tracker.observe("Muted reply")).toBeNull();

    setTtsEnabled(true);
    expect(tracker.observe("Unmuted reply")).toBe("Unmuted reply");
  });
});
