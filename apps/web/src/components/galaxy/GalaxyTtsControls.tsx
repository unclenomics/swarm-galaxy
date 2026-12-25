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
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { buildGalaxyThemeStyle, useGalaxyTheme } from "./galaxyTheme";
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

const GE_BEVEL_STYLE = {
  boxShadow: "inset 0 1px 0 color-mix(in srgb, var(--ink-primary) 7%, transparent)",
} as const;

const GE_ACTIVE_GLOW_STYLE = {
  boxShadow:
    "inset 0 1px 0 color-mix(in srgb, var(--accent-65) 28%, transparent), 0 0 6px color-mix(in srgb, var(--accent-65) 25%, transparent)",
} as const;

const GE_POPOVER_TITLE_STYLE = {
  fontFamily: "var(--ge-font-display, inherit)",
  fontSize: "11px",
  fontWeight: 700,
  letterSpacing: "0.08em",
  textTransform: "uppercase" as const,
  color: "var(--ink-primary, var(--foreground))",
} as const;

const GE_SELECT_TRIGGER_STYLE = {
  backgroundColor: "var(--bg-well, var(--background))",
  borderColor: "var(--line-default, var(--border))",
  borderRadius: "2px",
  color: "var(--ink-primary, var(--foreground))",
  fontFamily: "var(--ge-font-mono, var(--font-mono, monospace))",
  fontSize: "11px",
} as const;

function formatRateLabel(rate: number): string {
  return `${Number.isInteger(rate) ? rate : Number(rate.toFixed(2))}×`;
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
  const theme = useGalaxyTheme();
  const themeStyle = buildGalaxyThemeStyle(theme);
  const popoverStyle = {
    ...themeStyle,
    backgroundColor: theme.colors.hull,
    border: `1px solid ${theme.colors.steel}`,
    borderRadius: "2px",
    color: theme.colors.bone,
    fontFamily: "var(--ge-font-ui, inherit)",
  };
  const selectPopupStyle = {
    ...themeStyle,
    backgroundColor: theme.colors.hull,
    border: `1px solid ${theme.colors.steel}`,
    borderRadius: "2px",
    color: theme.colors.bone,
  };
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
  const settingsTooltipLabel = snapshot.supported ? gt`Voice settings` : unavailableLabel;

  return (
    <div className="flex shrink-0 items-center gap-1" data-galaxy-tts-controls="">
      {/* Auto-read toggle */}
      <SharedTooltipTrigger
        render={
          <button
            type="button"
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
            style={snapshot.supported && snapshot.enabled ? GE_ACTIVE_GLOW_STYLE : GE_BEVEL_STYLE}
            className={cn(
              "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-xs border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--accent-65) disabled:cursor-not-allowed disabled:opacity-45",
              snapshot.supported && snapshot.enabled
                ? "border-(--accent-65) bg-(--accent-20) text-(--accent-65)"
                : "border-(--line-default) bg-(--bg-surface) text-(--ink-muted) hover:border-(--accent-65) hover:bg-(--bg-surface-2) hover:text-(--ink-primary)",
            )}
          >
            {snapshot.supported && snapshot.enabled ? (
              <Volume2Icon
                className={cn("size-3.5", snapshot.speaking && "animate-pulse text-(--good-65)")}
              />
            ) : (
              <VolumeXIcon className="size-3.5" />
            )}
          </button>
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
            <button
              type="button"
              aria-label={gt`Stop speaking`}
              data-galaxy-tts-stop=""
              onClick={() => stopSpeech()}
              style={GE_BEVEL_STYLE}
              className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-xs border border-(--alarm-55) bg-(--alarm-20) text-(--alarm-65) transition-colors hover:bg-(--alarm-55) hover:text-(--bg-void) focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--alarm-55)"
            >
              <SquareIcon className="size-3 fill-current" />
            </button>
          }
          label={gt`Stop speaking`}
          side="bottom"
        />
      ) : null}

      {/* Voice & speed settings popover */}
      <Popover>
        <SharedTooltipTrigger
          label={settingsTooltipLabel}
          side="bottom"
          render={
            <PopoverTrigger
              render={
                <button
                  type="button"
                  aria-label={gt`Voice settings`}
                  data-galaxy-tts-settings=""
                  style={GE_BEVEL_STYLE}
                  className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-xs border border-(--line-default) bg-(--bg-surface) text-(--ink-muted) transition-colors hover:border-(--accent-65) hover:bg-(--bg-surface-2) hover:text-(--accent-65) focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--accent-65)"
                >
                  <SlidersHorizontalIcon className="size-3.5" />
                </button>
              }
            />
          }
        />
        <PopoverPopup side="bottom" align="end" width="sm" padding="compact" style={popoverStyle}>
          <div
            // oxlint-disable-next-line shadcn/no-unknown-classes -- .ge-theme-root is defined in ./galaxyTheme.css
            className="ge-theme-root flex flex-col gap-3 font-(family-name:--ge-font-ui) text-xs text-(--ink-primary)"
            data-ge-theme={theme.id}
            style={themeStyle}
          >
            <div className="flex items-center justify-between gap-2 border-b border-(--line-default) pb-2">
              <PopoverTitle style={GE_POPOVER_TITLE_STYLE}>{gt`Voice & Auto-Read`}</PopoverTitle>
              <span
                className={cn(
                  "rounded-xs border px-1.5 py-0.5 font-(family-name:--ge-font-mono) text-3xs font-bold tracking-wider uppercase",
                  !snapshot.supported
                    ? "border-(--line-default) bg-(--bg-well) text-(--ink-muted)"
                    : snapshot.speaking
                      ? "border-(--good-65) bg-(--good-20) text-(--good-65)"
                      : snapshot.enabled
                        ? "border-(--accent-65) bg-(--accent-20) text-(--accent-65)"
                        : "border-(--line-default) bg-(--bg-well) text-(--ink-muted)",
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
                className="rounded-xs border border-(--line-default) bg-(--bg-well) px-2.5 py-2 font-(family-name:--ge-font-mono) text-3xs text-(--ink-muted)"
                data-galaxy-tts-unavailable=""
              >
                {unavailableLabel}
              </p>
            ) : (
              <>
                {/* Voice selector */}
                <div className="flex flex-col gap-1">
                  <span className="font-(family-name:--ge-font-display) text-3xs font-bold tracking-widest uppercase text-(--ink-muted)">
                    {gt`Voice`}
                  </span>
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
                      style={GE_SELECT_TRIGGER_STYLE}
                      aria-label={gt`Voice`}
                      data-galaxy-tts-voice-select=""
                    >
                      <SelectValue>{selectedVoiceDisplay}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup matchTriggerWidth style={selectPopupStyle}>
                      <SelectItem value={SYSTEM_DEFAULT_VOICE}>{gt`System default`}</SelectItem>
                      {snapshot.voices.map((voice) => (
                        <SelectItem key={voice.voiceURI} value={voice.voiceURI}>
                          {formatVoiceLabel(voice)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  {snapshot.voices.length === 0 ? (
                    <span className="font-(family-name:--ge-font-mono) text-3xs text-(--ink-muted)">
                      {gt`Using browser default voice`}
                    </span>
                  ) : null}
                </div>

                {/* Speed presets */}
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between">
                    <span className="font-(family-name:--ge-font-display) text-3xs font-bold tracking-widest uppercase text-(--ink-muted)">
                      {gt`Speed`}
                    </span>
                    <span className="font-(family-name:--ge-font-mono) text-2xs font-bold tabular-nums text-(--accent-65)">
                      {formatRateLabel(snapshot.rate)}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1" data-galaxy-tts-speed-presets="">
                    {GE_TTS_RATE_PRESETS.map((preset) => {
                      const active = Math.abs(snapshot.rate - preset) < 0.001;
                      return (
                        <button
                          key={preset}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setTtsRate(preset)}
                          style={active ? GE_ACTIVE_GLOW_STYLE : GE_BEVEL_STYLE}
                          className={cn(
                            "inline-flex h-6 cursor-pointer items-center justify-center rounded-xs border font-(family-name:--ge-font-mono) text-3xs font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--accent-65)",
                            active
                              ? "border-(--accent-65) bg-(--accent-20) text-(--accent-65)"
                              : "border-(--line-default) bg-(--bg-surface) text-(--ink-secondary) hover:border-(--line-strong) hover:bg-(--bg-surface-2) hover:text-(--ink-primary)",
                          )}
                        >
                          <span>{formatRateLabel(preset)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Actions: Test voice, Read latest, Stop */}
                <div className="flex flex-wrap items-center gap-1.5 border-t border-(--line-default) pt-2">
                  <button
                    type="button"
                    data-galaxy-tts-test=""
                    onClick={() => {
                      void speakText(gt`Voice check. Auto-read is ready.`, { force: true });
                    }}
                    style={GE_BEVEL_STYLE}
                    className="inline-flex h-6 flex-1 cursor-pointer items-center justify-center gap-1 rounded-xs border border-(--line-strong) bg-(--bg-surface) px-2 font-(family-name:--ge-font-mono) text-3xs font-bold tracking-wider uppercase text-(--ink-primary) transition-colors hover:border-(--accent-65) hover:bg-(--bg-surface-2) hover:text-(--accent-65) focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--accent-65)"
                  >
                    <PlayIcon className="size-3" />
                    <span>{gt`Test`}</span>
                  </button>

                  {hasLatestSpeakable ? (
                    <button
                      type="button"
                      data-galaxy-tts-read-latest=""
                      onClick={() => {
                        if (latestAssistantText) {
                          void speakText(latestAssistantText, { force: true });
                        }
                      }}
                      style={GE_BEVEL_STYLE}
                      className="inline-flex h-6 cursor-pointer items-center justify-center gap-1 rounded-xs border border-(--line-strong) bg-(--bg-surface) px-2 font-(family-name:--ge-font-mono) text-3xs font-bold tracking-wider uppercase text-(--ink-primary) transition-colors hover:border-(--accent-65) hover:bg-(--bg-surface-2) hover:text-(--accent-65) focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--accent-65)"
                    >
                      <Volume2Icon className="size-3" />
                      <span>{gt`Latest`}</span>
                    </button>
                  ) : null}

                  {snapshot.speaking ? (
                    <button
                      type="button"
                      data-galaxy-tts-popover-stop=""
                      onClick={() => stopSpeech()}
                      style={GE_BEVEL_STYLE}
                      className="inline-flex h-6 cursor-pointer items-center justify-center gap-1 rounded-xs border border-(--alarm-55) bg-(--alarm-20) px-2 font-(family-name:--ge-font-mono) text-3xs font-bold tracking-wider uppercase text-(--alarm-65) transition-colors hover:bg-(--alarm-55) hover:text-(--bg-void) focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--alarm-55)"
                    >
                      <SquareIcon className="size-2.5 fill-current" />
                      <span>{gt`Stop`}</span>
                    </button>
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
