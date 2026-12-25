import { useGT } from "gt-react";
import {
  PlayIcon,
  SlidersHorizontalIcon,
  SquareIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import { useSyncExternalStore } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  extractSpeakableText,
  GE_TTS_RATE_PRESETS,
  getTtsServerSnapshot,
  getTtsSnapshot,
  setTtsRate,
  setTtsVoiceUri,
  speakText,
  stopSpeech,
  subscribeTtsChanges,
  toggleTtsEnabled,
} from "./galaxyTts";

const SYSTEM_DEFAULT_VOICE = "__system_default__";

export interface GalaxyTtsControlsProps {
  /** Optional latest assistant text so the user can manually trigger "Read latest". */
  readonly latestAssistantText?: string | null | undefined;
}

function formatRateLabel(rate: number): string {
  return `${Number.isInteger(rate) ? rate : Number(rate.toFixed(2))}x`;
}

function formatVoiceLabel(voice: SpeechSynthesisVoice): string {
  const name = voice.name?.trim() || voice.voiceURI;
  const lang = voice.lang?.trim();
  return lang ? `${name} (${lang})` : name;
}

/**
 * Compact header voice controls for `GalaxyChatDock`:
 * - Auto-read toggle (`Volume2Icon` / `VolumeXIcon`)
 * - Stop speaking button (shown while speaking)
 * - Compact settings popover for Voice, Speed, Test voice, Read latest, and Stop
 */
export function GalaxyTtsControls({ latestAssistantText }: GalaxyTtsControlsProps) {
  const gt = useGT();
  const snapshot = useSyncExternalStore(subscribeTtsChanges, getTtsSnapshot, getTtsServerSnapshot);

  const selectedVoiceValue = snapshot.voiceUri ?? SYSTEM_DEFAULT_VOICE;
  const selectedVoice = snapshot.voiceUri
    ? (snapshot.voices.find((voice) => voice.voiceURI === snapshot.voiceUri) ?? null)
    : null;
  const selectedVoiceDisplay = selectedVoice
    ? formatVoiceLabel(selectedVoice)
    : snapshot.voiceUri
      ? snapshot.voiceUri
      : gt`System default`;

  const hasLatestSpeakable =
    typeof latestAssistantText === "string" && extractSpeakableText(latestAssistantText).length > 0;

  const unavailableLabel = gt`TTS unavailable in this browser`;

  return (
    <div className="flex shrink-0 items-center gap-0.5" data-galaxy-tts-controls="">
      {/* Auto-read toggle */}
      <SharedTooltipTrigger
        render={
          <Button
            variant={snapshot.supported && snapshot.enabled ? "secondary" : "ghost-muted"}
            size="icon-sm"
            disabled={!snapshot.supported}
            aria-pressed={snapshot.supported ? snapshot.enabled : false}
            aria-label={
              !snapshot.supported
                ? unavailableLabel
                : snapshot.enabled
                  ? gt`Disable auto-read aloud`
                  : gt`Enable auto-read aloud`
            }
            data-galaxy-tts-toggle=""
            data-galaxy-tts-unavailable={!snapshot.supported ? "" : undefined}
            onClick={() => {
              if (!snapshot.supported) return;
              toggleTtsEnabled();
            }}
          >
            {snapshot.supported && snapshot.enabled ? (
              <Volume2Icon className={cn(snapshot.speaking && "animate-pulse text-success")} />
            ) : (
              <VolumeXIcon />
            )}
          </Button>
        }
        label={
          !snapshot.supported
            ? unavailableLabel
            : snapshot.enabled
              ? gt`Auto-read on (click to mute)`
              : gt`Auto-read off (click to enable)`
        }
        side="bottom"
      />

      {/* Stop button shown only while speaking */}
      {snapshot.supported && snapshot.speaking ? (
        <SharedTooltipTrigger
          render={
            <Button
              variant="ghost-destructive"
              size="icon-sm"
              aria-label={gt`Stop speaking`}
              data-galaxy-tts-stop=""
              onClick={() => stopSpeech()}
            >
              <SquareIcon className="size-3 fill-current" />
            </Button>
          }
          label={gt`Stop speaking`}
          side="bottom"
        />
      ) : null}

      {/* Voice & speed settings popover */}
      <Popover>
        <PopoverTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label={gt`Voice settings`}
              title={snapshot.supported ? gt`Voice settings` : unavailableLabel}
              data-galaxy-tts-settings=""
            >
              <SlidersHorizontalIcon className="size-3.5" />
            </Button>
          }
        />
        <PopoverPopup side="bottom" align="end" width="sm" padding="compact">
          <div className="flex flex-col gap-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <PopoverTitle>{gt`Voice & Auto-Read`}</PopoverTitle>
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-3xs font-medium",
                  !snapshot.supported
                    ? "bg-muted text-muted-foreground"
                    : snapshot.speaking
                      ? "bg-success/15 text-success"
                      : snapshot.enabled
                        ? "bg-secondary text-secondary-foreground"
                        : "bg-muted text-muted-foreground",
                )}
              >
                {!snapshot.supported
                  ? gt`Unavailable`
                  : snapshot.speaking
                    ? gt`Speaking`
                    : snapshot.enabled
                      ? gt`On`
                      : gt`Off`}
              </span>
            </div>

            {!snapshot.supported ? (
              <p
                className="rounded-md border border-border/60 bg-muted/40 px-2.5 py-2 text-2xs text-muted-foreground"
                data-galaxy-tts-unavailable=""
              >
                {unavailableLabel}
              </p>
            ) : (
              <>
                {/* Voice selector */}
                <div className="flex flex-col gap-1">
                  <span className="text-2xs font-medium text-muted-foreground">{gt`Voice`}</span>
                  <Select
                    value={selectedVoiceValue}
                    onValueChange={(value) => {
                      if (value === null) return;
                      setTtsVoiceUri(value === SYSTEM_DEFAULT_VOICE ? null : value);
                    }}
                  >
                    <SelectTrigger
                      size="compact"
                      className="w-full"
                      aria-label={gt`Voice`}
                      data-galaxy-tts-voice-select=""
                    >
                      <SelectValue>{selectedVoiceDisplay}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup matchTriggerWidth>
                      <SelectItem value={SYSTEM_DEFAULT_VOICE}>{gt`System default`}</SelectItem>
                      {snapshot.voices.map((voice) => (
                        <SelectItem key={voice.voiceURI} value={voice.voiceURI}>
                          {formatVoiceLabel(voice)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  {snapshot.voices.length === 0 ? (
                    <span className="text-3xs text-muted-foreground">
                      {gt`Using browser default voice`}
                    </span>
                  ) : null}
                </div>

                {/* Speed presets */}
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between">
                    <span className="text-2xs font-medium text-muted-foreground">{gt`Speed`}</span>
                    <span className="font-mono text-2xs text-foreground">
                      {formatRateLabel(snapshot.rate)}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1" data-galaxy-tts-speed-presets="">
                    {GE_TTS_RATE_PRESETS.map((preset) => {
                      const active = Math.abs(snapshot.rate - preset) < 0.001;
                      return (
                        <Button
                          key={preset}
                          size="xs"
                          variant={active ? "secondary" : "outline"}
                          aria-pressed={active}
                          onClick={() => setTtsRate(preset)}
                        >
                          <span className="font-mono text-2xs">{formatRateLabel(preset)}</span>
                        </Button>
                      );
                    })}
                  </div>
                </div>

                {/* Actions: Test voice, Read latest, Stop */}
                <div className="flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-2">
                  <Button
                    size="xs"
                    variant="outline"
                    className="flex-1"
                    data-galaxy-tts-test=""
                    onClick={() => {
                      void speakText(gt`Voice check. Auto-read is ready.`, { force: true });
                    }}
                  >
                    <PlayIcon className="size-3" />
                    <span>{gt`Test voice`}</span>
                  </Button>

                  {hasLatestSpeakable ? (
                    <Button
                      size="xs"
                      variant="outline"
                      data-galaxy-tts-read-latest=""
                      onClick={() => {
                        if (latestAssistantText) {
                          void speakText(latestAssistantText, { force: true });
                        }
                      }}
                    >
                      <Volume2Icon className="size-3" />
                      <span>{gt`Read latest`}</span>
                    </Button>
                  ) : null}

                  {snapshot.speaking ? (
                    <Button
                      size="xs"
                      variant="destructive-outline"
                      data-galaxy-tts-popover-stop=""
                      onClick={() => stopSpeech()}
                    >
                      <SquareIcon className="size-2.5 fill-current" />
                      <span>{gt`Stop`}</span>
                    </Button>
                  ) : null}
                </div>
              </>
            )}
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
}
