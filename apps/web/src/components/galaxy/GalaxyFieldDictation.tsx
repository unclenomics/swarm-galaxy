import { useEffect, useEffectEvent, useId, useRef } from "react";
import { useGT } from "gt-react";

import { resolveVoiceButtonLabel, useBrowserSpeechFallback } from "./GalaxyVoiceInput";
import { useEnvironmentSpeechInput } from "~/speech/useEnvironmentSpeechInput";
import { isElementOfAnyWindow, useOwnerWindow } from "~/lib/ownerWindow";
import { usePrimaryEnvironmentId } from "~/state/environments";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import "./galaxyFieldDictation.css";

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLElement;
const FIELD_SELECTOR = "input, textarea, [contenteditable]";
const INPUT_TYPES =
  /^(text|search|tel|url|email|password|number|date|datetime-local|month|time|week)$/;
const PRIVATE_FIELD =
  /password|passphrase|secret|credential|token|(?:api|management|access)[ _-]?key|pairing[ _-]?code|verification[ _-]?code|one-time-code|cc-(?:number|csc)/i;
const MIC =
  '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><rect x="7" y="2" width="6" height="10" rx="3"/><path d="M4.5 9a5.5 5.5 0 0 0 11 0M10 14.5V18m-3 0h6"/></svg>';

function isTextControl(field: Field): field is HTMLInputElement | HTMLTextAreaElement {
  return field.tagName === "INPUT" || field.tagName === "TEXTAREA";
}

function isPrivate(field: Field) {
  return (
    field.getAttribute("type") === "password" ||
    Boolean(field.closest("[data-private], [data-dictation-private], [data-sensitive]")) ||
    ["id", "name", "autocomplete", "placeholder", "aria-label", "title"].some((name) =>
      PRIVATE_FIELD.test(field.getAttribute(name) ?? ""),
    )
  );
}

function canEdit(field: Field) {
  return (
    field.isConnected &&
    field.getClientRects().length > 0 &&
    !field.closest("[inert], [hidden], [aria-hidden=true]") &&
    !field.matches(":disabled, [readonly], [aria-readonly=true]") &&
    !isPrivate(field)
  );
}

function isCandidate(field: Element): field is Field {
  if (
    field.matches("[readonly], [aria-readonly=true]") ||
    field.closest("[data-ge-own-dictation]")
  ) {
    return false;
  }
  if (field.tagName === "INPUT") return INPUT_TYPES.test((field as HTMLInputElement).type);
  return (
    field.tagName === "TEXTAREA" ||
    ((field as HTMLElement).isContentEditable && !field.parentElement?.isContentEditable)
  );
}

function readDraft(field: Field) {
  if (isTextControl(field)) {
    const text = field.value;
    return {
      text,
      selection: { start: field.selectionStart ?? 0, end: field.selectionEnd ?? text.length },
    };
  }

  const text = field.textContent ?? "";
  const selection = field.ownerDocument.getSelection();
  if (!selection?.rangeCount) return { text, selection: { start: text.length, end: text.length } };
  const selected = selection.getRangeAt(0);
  if (!field.contains(selected.commonAncestorContainer)) {
    return { text, selection: { start: text.length, end: text.length } };
  }
  const prefix = field.ownerDocument.createRange();
  prefix.selectNodeContents(field);
  prefix.setEnd(selected.startContainer, selected.startOffset);
  const start = prefix.toString().length;
  return { text, selection: { start, end: start + selected.toString().length } };
}

function writeDraft(
  field: Field,
  draft: ReturnType<typeof readDraft>,
  text: string,
  selection: { start: number; end: number },
) {
  if (!canEdit(field) || readDraft(field).text !== draft.text) return false;
  if (isTextControl(field)) {
    const prototype =
      field.tagName === "INPUT" ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    const probe = field.cloneNode() as HTMLInputElement | HTMLTextAreaElement;
    probe.value = text;
    if (
      probe.value !== text ||
      (field.type === "number" && !probe.validity.valid) ||
      (field.maxLength >= 0 && text.length > field.maxLength)
    )
      return false;
    // Bypass React's per-element value tracker so its normal input handler receives the edit.
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, text);
    if (field.selectionStart !== null) field.setSelectionRange(selection.start, selection.end);
  } else {
    const document = field.ownerDocument;
    const range = document.createRange();
    range.selectNodeContents(field);
    const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
    let offset = 0;
    let started = false;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.textContent?.length ?? 0;
      if (!started && draft.selection.start <= offset + length) {
        range.setStart(node, draft.selection.start - offset);
        started = true;
      }
      if (draft.selection.end <= offset + length) {
        range.setEnd(node, draft.selection.end - offset);
        break;
      }
      offset += length;
    }
    const after = draft.text.length - draft.selection.end;
    const node = document.createTextNode(text.slice(draft.selection.start, text.length - after));
    range.deleteContents();
    range.insertNode(node);
    if (document.activeElement === field) document.getSelection()?.collapse(node, node.length);
  }
  field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromDictation" }));
  return true;
}

function NativeFieldDictation({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const host = useOwnerWindow();
  const document = host.document;
  const ownerKey = "galaxy-field-dictation:" + useId();
  const fields = useRef(new Map<Field, HTMLButtonElement>());
  const current = useRef<{
    field: Field;
    draft: ReturnType<typeof readDraft>;
    backend: "environment" | "browser";
  } | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);

  const show = (message: string) => {
    host.clearTimeout(timer.current);
    if (notice.current) notice.current.textContent = message;
    if (message) {
      timer.current = host.setTimeout(() => {
        if (notice.current) notice.current.textContent = "";
      }, 6000);
    }
  };

  const commit = (text: string, selection: { start: number; end: number }) => {
    const target = current.current;
    if (!target) return;
    if (!writeDraft(target.field, target.draft, text, selection)) {
      show(gt`Voice input could not be inserted in this field`);
      return;
    }
    target.draft = readDraft(target.field);
  };

  const speech = useEnvironmentSpeechInput({
    environmentId,
    ownerKey,
    offerSetup: false,
    readsActivity: false,
    cleanup: false,
    readDraft: () => current.current?.draft ?? { text: "", selection: { start: 0, end: 0 } },
    commitDraft: commit,
  });

  const browser = useBrowserSpeechFallback({
    ownerKey,
    disabled: false,
    onTranscript: (spoken) => {
      const target = current.current;
      if (!target) return;
      const { text, selection } = target.draft;
      const before = text.slice(0, selection.start);
      const after = text.slice(selection.end);
      const left = /[\p{L}\p{N}]$/u.test(before) && /^[\p{L}\p{N}]/u.test(spoken) ? " " : "";
      const right = /[\p{L}\p{N}]$/u.test(spoken) && /^[\p{L}\p{N}]/u.test(after) ? " " : "";
      const middle = left + spoken.trim() + right;
      const cursor = before.length + middle.length;
      commit(before + middle + after, { start: cursor, end: cursor });
    },
  });

  const reason = (field: Field) => {
    if (isPrivate(field)) return gt`Voice input is disabled for private fields`;
    if (field.matches(":disabled, [readonly], [aria-readonly=true]"))
      return gt`This field is read-only`;
    if (speech.busyElsewhere) return gt`Microphone is busy in another chat`;
    if (!speech.available && !browser.supported) return gt`Voice input is unavailable`;
    return "";
  };

  const cancel = useEffectEvent(() => {
    const target = current.current;
    current.current = null;
    if (target?.backend === "browser") browser.abort();
    if (target?.backend === "environment") speech.cancel();
  });

  const activate = useEffectEvent((field: Field) => {
    const blocked = reason(field);
    if (blocked) {
      show(blocked);
      return;
    }
    if (!canEdit(field)) return;
    const target = current.current;
    const phase = target?.backend === "browser" ? browser.state.phase : speech.state.phase;
    if (target?.field === field && (phase === "recording" || phase === "preparing")) {
      if (target.backend === "browser") browser.stop();
      else void speech.stop();
      return;
    }
    if (
      target &&
      (phase === "preparing" ||
        phase === "recording" ||
        phase === "transcribing" ||
        phase === "post-processing")
    ) {
      cancel();
      return;
    }
    show("");
    current.current = {
      field,
      draft: readDraft(field),
      backend: speech.available ? "environment" : "browser",
    };
    if (speech.available) void speech.start();
    else browser.start();
  });

  const sync = useEffectEvent(() => {
    const target = current.current;
    const state = target?.backend === "browser" ? browser.state : speech.state;
    if (target && state.error && notice.current?.textContent !== state.error) show(state.error);
    for (const [field, button] of fields.current) {
      const blocked = reason(field);
      const phase = target?.field === field ? state.phase : "idle";
      const active = phase === "recording" || phase === "preparing";
      const text =
        blocked || (active ? gt`Stop voice input` : resolveVoiceButtonLabel(phase, state.error));
      const name =
        field.getAttribute("aria-label") ||
        field.getAttribute("placeholder") ||
        (isTextControl(field) ? field.labels?.[0]?.textContent?.trim() : "");
      button.title = text;
      button.setAttribute("aria-label", name && !isPrivate(field) ? text + " · " + name : text);
      button.setAttribute("aria-disabled", String(Boolean(blocked)));
      button.setAttribute("aria-pressed", String(active));
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reflects the recording service's current state on DOM-owned mic buttons
  useEffect(() => {
    sync();
  }, [speech.state, speech.available, speech.busyElsewhere, browser.state]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers controls for native DOM fields, including dynamically mounted dialogs
  useEffect(() => {
    const controls = fields.current;
    let sequence = 0;
    function add(field: Element) {
      if (!isCandidate(field) || controls.has(field) || !field.parentElement) return;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "galaxy-field-mic";
      button.innerHTML = MIC;
      const anchor = "--galaxy-field-" + ++sequence;
      field.style.setProperty("anchor-name", anchor);
      field.setAttribute("data-ge-field-mic", "");
      button.style.setProperty("position-anchor", anchor);
      button.addEventListener("pointerdown", (event) => event.preventDefault());
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        activate(field);
      });
      field.after(button);
      controls.set(field, button);
    }
    function scan(node: Node) {
      if (!isElementOfAnyWindow(node) || node.classList.contains("galaxy-field-mic")) return;
      if (node.matches(FIELD_SELECTOR)) add(node);
      node.querySelectorAll(FIELD_SELECTOR).forEach(add);
    }
    function remove(field: Field, button: HTMLButtonElement) {
      button.remove();
      field.style.removeProperty("anchor-name");
      field.removeAttribute("data-ge-field-mic");
      controls.delete(field);
    }
    scan(document.body);
    sync();
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes") {
          if (isElementOfAnyWindow(record.target) && record.target.matches(FIELD_SELECTOR))
            add(record.target);
        } else {
          record.addedNodes.forEach(scan);
        }
      }
      for (const [field, button] of controls) {
        if (!field.isConnected || !button.isConnected || !isCandidate(field)) remove(field, button);
      }
      if (current.current && !canEdit(current.current.field)) cancel();
      sync();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        "contenteditable",
        "type",
        "disabled",
        "readonly",
        "hidden",
        "aria-hidden",
        "aria-readonly",
        "inert",
        "data-private",
        "data-dictation-private",
        "data-sensitive",
      ],
    });
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    document.addEventListener(
      "focusin",
      (event) => {
        const field = current.current?.field;
        if (
          field &&
          event.target &&
          "nodeType" in event.target &&
          !field.contains(event.target as Node) &&
          event.target !== controls.get(field)
        )
          cancel();
      },
      options,
    );
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape" || !current.current) return;
        cancel();
      },
      options,
    );
    host.addEventListener("pagehide", () => cancel(), options);
    host.addEventListener("blur", () => cancel(), options);
    return () => {
      listeners.abort();
      observer.disconnect();
      for (const [field, button] of controls) remove(field, button);
      cancel();
      host.clearTimeout(timer.current);
    };
  }, [document, host]);

  return <div className="galaxy-field-mic-status" ref={notice} role="status" />;
}

export function GalaxyFieldDictation() {
  const environmentId = usePrimaryEnvironmentId();
  return environmentId ? (
    <NativeFieldDictation key={environmentId} environmentId={environmentId} />
  ) : null;
}
