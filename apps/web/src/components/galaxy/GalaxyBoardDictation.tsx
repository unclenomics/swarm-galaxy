import { useEffect, useEffectEvent, useRef } from "react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { useEnvironmentSpeechInput } from "~/speech/useEnvironmentSpeechInput";
import { isTrustedGalaxyFrameEvent } from "./galaxyShell";

type Request = { source: Window; origin: string; id: string };
const EMPTY_DRAFT = { text: "", selection: { start: 0, end: 0 } };

export function GalaxyBoardDictation({ environmentId }: { environmentId: EnvironmentId }) {
  const request = useRef<Request | null>(null);
  const speech = useEnvironmentSpeechInput({
    environmentId,
    ownerKey: "galaxy-board-dictation",
    offerSetup: false,
    readsActivity: false,
    cleanup: false,
    readDraft: () => EMPTY_DRAFT,
    commitDraft: (text) => {
      const active = request.current;
      if (!active) return;
      active.source.postMessage(
        { type: "sg-dictation-result", id: active.id, text },
        active.origin,
      );
    },
  });

  const onMessage = useEffectEvent((event: MessageEvent) => {
    const frame = document.querySelector<HTMLIFrameElement>("[data-galaxy-board-frame]");
    if (!isTrustedGalaxyFrameEvent(event, frame, window.location.href) || !frame?.contentWindow)
      return;
    const message = event.data;
    const source = frame.contentWindow;
    const origin = event.origin;
    const active = request.current;
    if (message?.type === "sg-dictation-ready") {
      source.postMessage(
        { type: "sg-dictation-availability", available: speech.available || speech.busyElsewhere },
        origin,
      );
    } else if (
      message?.type === "sg-dictation-start" &&
      typeof message.id === "string" &&
      message.id.length <= 80
    ) {
      if (!speech.available || active) {
        source.postMessage(
          {
            type: "sg-dictation-error",
            id: message.id,
            error: speech.busyElsewhere ? "busy" : "unavailable",
          },
          origin,
        );
        return;
      }
      request.current = { source, origin, id: message.id };
      void speech.start();
    } else if (
      active &&
      active.source === source &&
      active.origin === origin &&
      message?.id === active.id
    ) {
      if (message.type === "sg-dictation-stop") {
        void speech.stop();
      } else if (message.type === "sg-dictation-cancel") {
        request.current = null;
        speech.cancel();
      }
    }
  });

  const detach = useEffectEvent(() => {
    request.current = null;
    speech.cancel();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- services the board frame's explicitly started dictation session
  useEffect(() => {
    const listener = (event: MessageEvent) => onMessage(event);
    window.addEventListener("message", listener);
    const frame = document.querySelector<HTMLIFrameElement>("[data-galaxy-board-frame]");
    const origin = frame ? new URL(frame.src, window.location.href).origin : null;
    if (frame?.contentWindow && origin && origin !== "null") {
      frame.contentWindow.postMessage({ type: "sg-dictation-query" }, origin);
    }
    return () => {
      window.removeEventListener("message", listener);
      detach();
    };
  }, [environmentId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- announces availability when voice setup or microphone ownership changes
  useEffect(() => {
    const frame = document.querySelector<HTMLIFrameElement>("[data-galaxy-board-frame]");
    if (!frame?.contentWindow) return;
    const origin = new URL(frame.src, window.location.href).origin;
    if (origin === "null") return;
    frame.contentWindow.postMessage(
      { type: "sg-dictation-availability", available: speech.available || speech.busyElsewhere },
      origin,
    );
  }, [speech.available, speech.busyElsewhere]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- updates the iframe when its requested recording has finished
  useEffect(() => {
    const active = request.current;
    const phase = speech.state.phase;
    if (!active || (phase !== "idle" && phase !== "error")) return;
    request.current = null;
    active.source.postMessage(
      phase === "error"
        ? { type: "sg-dictation-error", id: active.id, message: speech.state.error }
        : { type: "sg-dictation-end", id: active.id },
      active.origin,
    );
    if (phase === "error") speech.cancel();
  }, [speech.state, speech.cancel]);

  return null;
}
