import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { buildGalaxyThemeStyle, useGalaxyTheme } from "./galaxyTheme";
import "./galaxyTheme.css";

export const GE_FPS_ENABLED_STORAGE_KEY = "ge.fps.enabled";

const FPS_FLUSH_INTERVAL_MS = 500;
const MAX_SAMPLE_DELTA_MS = 1000;
const INITIAL_READOUT = "-- FPS · --.-ms";

export type FpsTone = "good" | "warn" | "alarm";

export interface FpsSample {
  readonly fps: number;
  readonly frameMs: number;
}

type FpsChangeListener = () => void;

const fpsListeners = new Set<FpsChangeListener>();
let attachedStorageWindow: Window | null = null;

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function notifyFpsListeners(): void {
  for (const listener of Array.from(fpsListeners)) {
    try {
      listener();
    } catch {
      // Isolate subscriber errors so every listener receives updates.
    }
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key === null || event.key === GE_FPS_ENABLED_STORAGE_KEY) {
    notifyFpsListeners();
  }
}

function attachStorageListener(): void {
  if (typeof window === "undefined" || attachedStorageWindow === window) return;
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

function subscribeFpsEnabled(listener: FpsChangeListener): () => void {
  fpsListeners.add(listener);
  if (fpsListeners.size === 1) {
    attachStorageListener();
  }
  return () => {
    fpsListeners.delete(listener);
    if (fpsListeners.size === 0) {
      detachStorageListener();
    }
  };
}

function getFpsServerSnapshot(): boolean {
  return true;
}

/**
 * Returns whether the GE FPS counter is expanded. Defaults to `true` when unset or in SSR.
 */
export function getFpsEnabled(): boolean {
  const storage = getStorage();
  if (!storage) return true;
  try {
    return storage.getItem(GE_FPS_ENABLED_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

/**
 * Persists whether the GE FPS counter is expanded and notifies mounted subscribers.
 */
export function setFpsEnabled(on: boolean): boolean {
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(GE_FPS_ENABLED_STORAGE_KEY, on ? "true" : "false");
    } catch {
      // Ignore storage quota or privacy-mode errors.
    }
  }
  notifyFpsListeners();
  return on;
}

/**
 * Toggles the GE FPS counter visibility and persists the new state.
 */
export function toggleFpsEnabled(): boolean {
  return setFpsEnabled(!getFpsEnabled());
}

/**
 * Computes rounded FPS and average frame time (ms, 1 decimal place) from frame delta durations.
 * Safely handles empty arrays and non-finite / non-positive entries.
 */
export function computeFpsSample(frameDeltasMs: ReadonlyArray<number>): FpsSample {
  let sum = 0;
  let count = 0;
  for (const delta of frameDeltasMs) {
    if (typeof delta === "number" && Number.isFinite(delta) && delta > 0) {
      sum += delta;
      count += 1;
    }
  }
  if (count === 0) {
    return { fps: 0, frameMs: 0 };
  }
  const avgFrameMs = sum / count;
  return {
    fps: Math.round(1000 / avgFrameMs),
    frameMs: Math.round(avgFrameMs * 10) / 10,
  };
}

/**
 * Maps a measured FPS value to a Gravity Engine LED tone.
 */
export function classifyFpsTone(fps: number): FpsTone {
  if (typeof fps !== "number" || !Number.isFinite(fps) || fps < 30) {
    return "alarm";
  }
  if (fps >= 55) {
    return "good";
  }
  return "warn";
}

function formatFpsReadout(sample: FpsSample): string {
  return `${sample.fps} FPS · ${sample.frameMs.toFixed(1)}ms`;
}

export interface GalaxyFpsCounterProps {
  /** Optional pause flag (e.g. when a shell modal covers the board) to halt rAF sampling. */
  readonly paused?: boolean | undefined;
}

/**
 * Retro-console GE FPS telemetry badge pinned to the bottom-right corner.
 * Uses pure refs + direct DOM text writes at 2 Hz for zero per-frame React re-renders,
 * and pauses its rAF loop immediately when hidden, paused, or collapsed.
 */
export function GalaxyFpsCounter({ paused = false }: GalaxyFpsCounterProps) {
  const gt = useGT();
  const theme = useGalaxyTheme();
  const themeStyle = buildGalaxyThemeStyle(theme);
  const enabled = useSyncExternalStore(subscribeFpsEnabled, getFpsEnabled, getFpsServerSnapshot);
  const active = enabled && !paused;

  const readoutRef = useRef<HTMLSpanElement | null>(null);
  const ledRef = useRef<HTMLSpanElement | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const deltasRef = useRef<number[]>([]);
  const lastFrameTsRef = useRef<number | null>(null);
  const lastFlushTsRef = useRef<number | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- manages requestAnimationFrame sampling + visibilitychange pause/resume with direct DOM writes and zero React state updates
  useEffect(() => {
    if (!active || typeof window === "undefined" || typeof document === "undefined") {
      return;
    }

    const stopLoop = () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      lastFrameTsRef.current = null;
      lastFlushTsRef.current = null;
      deltasRef.current.length = 0;
    };

    const tick = (now: number) => {
      if (document.hidden) {
        stopLoop();
        return;
      }

      if (lastFrameTsRef.current !== null) {
        const delta = now - lastFrameTsRef.current;
        if (delta > 0 && delta < MAX_SAMPLE_DELTA_MS) {
          deltasRef.current.push(delta);
        }
      }
      lastFrameTsRef.current = now;

      if (lastFlushTsRef.current === null) {
        lastFlushTsRef.current = now;
      } else if (now - lastFlushTsRef.current >= FPS_FLUSH_INTERVAL_MS) {
        const sample = computeFpsSample(deltasRef.current);
        deltasRef.current.length = 0;
        lastFlushTsRef.current = now;
        if (sample.fps > 0) {
          if (readoutRef.current !== null) {
            readoutRef.current.textContent = formatFpsReadout(sample);
          }
          if (ledRef.current !== null) {
            ledRef.current.dataset.fpsTone = classifyFpsTone(sample.fps);
          }
        }
      }

      rafIdRef.current = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (document.hidden || rafIdRef.current !== null) return;
      lastFrameTsRef.current = null;
      lastFlushTsRef.current = null;
      deltasRef.current.length = 0;
      rafIdRef.current = window.requestAnimationFrame(tick);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startLoop();
      }
    };

    startLoop();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      stopLoop();
    };
  }, [active]);

  if (!enabled) {
    return (
      <SharedTooltipTrigger
        side="top"
        label={gt`Show FPS counter`}
        render={
          <button
            type="button"
            aria-label={gt`Show FPS counter`}
            aria-pressed={false}
            data-galaxy-fps-counter=""
            data-fps-expanded="false"
            data-ge-theme={theme.id}
            style={themeStyle}
            // oxlint-disable-next-line shadcn/no-unknown-classes -- GE FPS chip classes are defined in ./galaxyTheme.css
            className="ge-theme-root ge-fps-chip"
            onClick={() => toggleFpsEnabled()}
          >
            <span>{gt`FPS`}</span>
          </button>
        }
      />
    );
  }

  return (
    <SharedTooltipTrigger
      side="top"
      label={gt`Hide FPS counter`}
      render={
        <button
          type="button"
          aria-label={gt`Hide FPS counter`}
          aria-pressed={true}
          data-galaxy-fps-counter=""
          data-fps-expanded="true"
          data-ge-theme={theme.id}
          style={themeStyle}
          // oxlint-disable-next-line shadcn/no-unknown-classes -- GE FPS pill classes are defined in ./galaxyTheme.css
          className="ge-theme-root ge-fps-pill"
          onClick={() => toggleFpsEnabled()}
        >
          <span
            ref={ledRef}
            aria-hidden="true"
            // oxlint-disable-next-line shadcn/no-unknown-classes -- .ge-fps-led selector is defined in ./galaxyTheme.css
            className="ge-fps-led"
          />
          <span ref={readoutRef} data-galaxy-fps-readout="">
            {INITIAL_READOUT}
          </span>
          <span
            aria-hidden="true"
            // oxlint-disable-next-line shadcn/no-unknown-classes -- .ge-fps-dismiss selector is defined in ./galaxyTheme.css
            className="ge-fps-dismiss"
          >
            <XIcon className="size-3" />
          </span>
        </button>
      }
    />
  );
}
