import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  appendTranscriptText,
  describeBrowserSpeechError,
  detectBrowserSpeechRecognition,
  resolveVoiceButtonLabel,
  type BrowserSpeechRecognitionInstance,
} from "./GalaxyVoiceInput";

class FakeSpeechRecognition implements BrowserSpeechRecognitionInstance {
  continuous = false;
  interimResults = false;
  lang = "";
  onstart: (() => void) | null = null;
  onresult = null;
  onerror = null;
  onend: (() => void) | null = null;
  start() {}
  stop() {}
  abort() {}
}

class FakeWebkitSpeechRecognition extends FakeSpeechRecognition {}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("detectBrowserSpeechRecognition", () => {
  it("returns null safely when window is undefined (Node/SSR) and no host is provided", () => {
    vi.stubGlobal("window", undefined);
    expect(detectBrowserSpeechRecognition()).toBeNull();
    expect(detectBrowserSpeechRecognition(null)).toBeNull();
  });

  it("prefers standard SpeechRecognition over webkitSpeechRecognition", () => {
    const detected = detectBrowserSpeechRecognition({
      SpeechRecognition: FakeSpeechRecognition,
      webkitSpeechRecognition: FakeWebkitSpeechRecognition,
    });
    expect(detected).toBe(FakeSpeechRecognition);
  });

  it("falls back to webkitSpeechRecognition when standard SpeechRecognition is absent", () => {
    const detected = detectBrowserSpeechRecognition({
      webkitSpeechRecognition: FakeWebkitSpeechRecognition,
    });
    expect(detected).toBe(FakeWebkitSpeechRecognition);
  });

  it("reads from global window when host argument is omitted", () => {
    vi.stubGlobal("window", { webkitSpeechRecognition: FakeWebkitSpeechRecognition });
    expect(detectBrowserSpeechRecognition()).toBe(FakeWebkitSpeechRecognition);

    vi.stubGlobal("window", { SpeechRecognition: FakeSpeechRecognition });
    expect(detectBrowserSpeechRecognition()).toBe(FakeSpeechRecognition);
  });

  it("returns null when neither API is present or values are not constructors", () => {
    expect(detectBrowserSpeechRecognition({})).toBeNull();
    expect(
      detectBrowserSpeechRecognition({
        SpeechRecognition: "not-a-function",
        webkitSpeechRecognition: null,
      }),
    ).toBeNull();
  });
});

describe("appendTranscriptText", () => {
  it("returns trimmed transcript when existing text is empty or whitespace-only", () => {
    expect(appendTranscriptText("", "hello world")).toBe("hello world");
    expect(appendTranscriptText("", "  hello world  ")).toBe("hello world");
    expect(appendTranscriptText("   \t  ", "dictated")).toBe("dictated");
  });

  it("keeps existing text untouched when transcript is empty or whitespace-only", () => {
    expect(appendTranscriptText("Draft prompt", "")).toBe("Draft prompt");
    expect(appendTranscriptText("Draft prompt", "   \n  ")).toBe("Draft prompt");
    expect(appendTranscriptText("Trailing space ", "   ")).toBe("Trailing space ");
  });

  it("joins non-empty existing text and transcript with a single space", () => {
    expect(appendTranscriptText("Check the logs", "for build errors")).toBe(
      "Check the logs for build errors",
    );
    expect(appendTranscriptText("Check the logs", "  for build errors  ")).toBe(
      "Check the logs for build errors",
    );
  });

  it("avoids duplicate spaces when existing text already ends with whitespace or newline", () => {
    expect(appendTranscriptText("Check the logs ", "for build errors")).toBe(
      "Check the logs for build errors",
    );
    expect(appendTranscriptText("Line one\n", "line two")).toBe("Line one\nline two");
    expect(appendTranscriptText("Tab\t", "value")).toBe("Tab\tvalue");
  });

  it("supports chaining multiple consecutive dictation chunks cleanly", () => {
    let prompt = "Deploy";
    prompt = appendTranscriptText(prompt, "to staging");
    prompt = appendTranscriptText(prompt, "   ");
    prompt = appendTranscriptText(prompt, "after tests pass");
    expect(prompt).toBe("Deploy to staging after tests pass");
  });
});

describe("resolveVoiceButtonLabel", () => {
  it("returns clear labels for every active and idle phase", () => {
    expect(resolveVoiceButtonLabel("idle")).toBe("Start voice input");
    expect(resolveVoiceButtonLabel("preparing")).toBe("Starting voice input...");
    expect(resolveVoiceButtonLabel("recording")).toBe("Stop voice input");
    expect(resolveVoiceButtonLabel("transcribing")).toBe("Transcribing...");
    expect(resolveVoiceButtonLabel("post-processing")).toBe("Cleaning up transcript...");
  });

  it("formats unavailable and error states with and without error details", () => {
    expect(resolveVoiceButtonLabel("unavailable")).toBe("Voice input unavailable in this browser");
    expect(resolveVoiceButtonLabel("unavailable", "Microphone is busy in another chat")).toBe(
      "Microphone is busy in another chat",
    );
    expect(resolveVoiceButtonLabel("error")).toBe("Voice input failed");
    expect(resolveVoiceButtonLabel("error", "   ")).toBe("Voice input failed");
    expect(resolveVoiceButtonLabel("error", "Microphone permission denied")).toBe(
      "Voice input error: Microphone permission denied",
    );
  });
});

describe("describeBrowserSpeechError", () => {
  it("maps standard Web Speech API error codes to clear messages", () => {
    expect(describeBrowserSpeechError("not-allowed")).toBe("Microphone permission denied");
    expect(describeBrowserSpeechError("service-not-allowed")).toBe("Microphone permission denied");
    expect(describeBrowserSpeechError("audio-capture")).toBe("No microphone found");
    expect(describeBrowserSpeechError("no-speech")).toBe("No speech heard");
    expect(describeBrowserSpeechError("network")).toBe("Speech recognition network error");
    expect(describeBrowserSpeechError("language-not-supported")).toBe(
      "Speech recognition language not supported",
    );
    expect(describeBrowserSpeechError("aborted")).toBe("");
    expect(describeBrowserSpeechError("unknown-code", "Custom failure")).toBe("Custom failure");
    expect(describeBrowserSpeechError("unknown-code")).toBe("Voice input failed");
  });
});
