import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TextEdit } from "@pierre/diffs/edit";
import { useGT } from "gt-react";
import { MicIcon, SquareIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { useEnvironmentSpeechInput } from "~/speech/useEnvironmentSpeechInput";

const EMPTY_DRAFT = { text: "", selection: { start: 0, end: 0 } };
const PRIVATE_PATH =
  /(?:^|[\\/])(?:\.env(?:\.|$)|[^\\/]*(?:secrets?|credentials?|passwords?|private[_-]?key)[^\\/]*$)|\.(?:pem|pfx|p12|key)$/i;

export function FileEditorDictation({
  environmentId,
  path,
  captureTarget,
}: {
  environmentId: EnvironmentId;
  path: string;
  captureTarget: () => ((text: string) => boolean) | null;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState("");
  const [stale, setStale] = useState(false);
  const target = useRef<((text: string) => boolean) | null>(null);
  const privateFile = PRIVATE_PATH.test(path);
  const voice = useEnvironmentSpeechInput({
    environmentId,
    ownerKey: "galaxy-file-dictation:" + path,
    disabled: privateFile,
    offerSetup: false,
    cleanup: false,
    readsActivity: false,
    readDraft: () => EMPTY_DRAFT,
    commitDraft: setDraft,
  });
  const phase = voice.state.phase;
  const recording = phase === "recording" || phase === "preparing";
  const reason = privateFile
    ? gt`Voice input is disabled for private files`
    : !voice.available && !recording
      ? gt`Voice input is unavailable`
      : "";
  const label = reason || (recording ? gt`Stop voice input` : gt`Start voice input`);
  const busy = phase === "transcribing" || phase === "post-processing";
  return (
    <div className="flex flex-wrap items-center gap-2 border-b px-2 py-1">
      <Button
        type="button"
        size="icon-sm"
        variant="outline"
        aria-label={label}
        aria-pressed={recording}
        aria-disabled={Boolean(reason) || busy}
        title={label}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => {
          if (reason || busy) return;
          if (recording) {
            void voice.stop();
            return;
          }
          target.current = captureTarget();
          if (!target.current) return;
          setDraft("");
          setStale(false);
          void voice.start();
        }}
      >
        {recording ? <SquareIcon /> : <MicIcon />}
      </Button>
      {busy ? <span role="status">{gt`Transcribing…`}</span> : null}
      {voice.state.error ? <span role="status">{voice.state.error}</span> : null}
      {stale ? (
        <span role="status">{gt`The file changed. Start again at the current cursor.`}</span>
      ) : null}
      {draft ? (
        <>
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{draft}</span>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setStale(target.current?.(draft) !== true);
              setDraft("");
            }}
          >{gt`Apply to file`}</Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setDraft("")}
          >{gt`Cancel`}</Button>
        </>
      ) : null}
    </div>
  );
}

export function captureFileDictationTarget(
  editor: {
    getText(): string;
    getViewState(): { selections?: readonly TextEdit["range"][] };
    applyEdits(edits: TextEdit[]): void;
  },
  activeEditor: () => unknown,
) {
  const snapshot = editor.getText();
  const lines = snapshot.split("\n");
  const end = { line: lines.length, character: lines.at(-1)?.length ?? 0 };
  const selection = editor.getViewState().selections?.[0] ?? { start: end, end };
  const range = { start: { ...selection.start }, end: { ...selection.end } };
  return (newText: string) => {
    if (activeEditor() !== editor || editor.getText() !== snapshot) return false;
    editor.applyEdits([{ range, newText }]);
    return true;
  };
}
