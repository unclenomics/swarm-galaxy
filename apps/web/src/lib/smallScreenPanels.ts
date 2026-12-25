import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import { useMediaQuery } from "../hooks/useMediaQuery";
import { useOwnerWindow } from "./ownerWindow";

export interface SmallScreenPanelStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const SMALL_SCREEN_MAX_WIDTH_PX = 1280;
export const SMALL_SCREEN_MEDIA_QUERY = `(max-width: ${SMALL_SCREEN_MAX_WIDTH_PX}px)`;

const SMALL_SCREEN_PANELS_STORAGE_PREFIX = "swarm-galaxy:small-screen-panels:v1:";
export const MAIN_SMALL_SCREEN_WINDOW_ID = "main";

export type SmallScreenPanelId = "sidebar" | "rightPanel" | "threadDetails" | "terminal";

export interface SmallScreenPanelState {
  readonly sidebar: boolean;
  readonly rightPanel: boolean;
  readonly threadDetails: boolean;
  readonly terminal: boolean;
}

export const DEFAULT_SMALL_SCREEN_PANEL_STATE: SmallScreenPanelState = Object.freeze({
  sidebar: false,
  rightPanel: false,
  threadDetails: false,
  terminal: false,
});

const SmallScreenPanelStateSchema = Schema.Struct({
  sidebar: Schema.Boolean,
  rightPanel: Schema.Boolean,
  threadDetails: Schema.Boolean,
  terminal: Schema.Boolean,
});
const decodeSmallScreenPanelState = Schema.decodeUnknownSync(
  Schema.fromJsonString(SmallScreenPanelStateSchema),
);
const encodeSmallScreenPanelState = Schema.encodeSync(
  Schema.fromJsonString(SmallScreenPanelStateSchema),
);

const fallbackEntries = new Map<string, string>();
const fallbackStorage: SmallScreenPanelStorage = {
  getItem: (key) => fallbackEntries.get(key) ?? null,
  setItem: (key, value) => {
    fallbackEntries.set(key, value);
  },
  removeItem: (key) => {
    fallbackEntries.delete(key);
  },
};
const cachedStateByKey = new Map<string, SmallScreenPanelState>();
const listenersByKey = new Map<string, Set<() => void>>();

function browserStorage(): SmallScreenPanelStorage | null {
  if (typeof window === "undefined") return null;
  try {
    const storage = window.localStorage;
    return typeof storage?.getItem === "function" &&
      typeof storage?.setItem === "function" &&
      typeof storage?.removeItem === "function"
      ? storage
      : null;
  } catch {
    return null;
  }
}

export function resolveSmallScreenWindowId(view: Pick<Window, "name"> | null | undefined): string {
  const name = view?.name?.trim() ?? "";
  return name.length > 0 ? name : MAIN_SMALL_SCREEN_WINDOW_ID;
}

export function smallScreenPanelsStorageKey(windowId: string): string {
  const normalized = windowId.trim();
  return `${SMALL_SCREEN_PANELS_STORAGE_PREFIX}${normalized.length > 0 ? normalized : MAIN_SMALL_SCREEN_WINDOW_ID}`;
}

function panelStateEqual(left: SmallScreenPanelState, right: SmallScreenPanelState): boolean {
  return (
    left.sidebar === right.sidebar &&
    left.rightPanel === right.rightPanel &&
    left.threadDetails === right.threadDetails &&
    left.terminal === right.terminal
  );
}

function notifyKey(key: string): void {
  const listeners = listenersByKey.get(key);
  if (!listeners) return;
  for (const listener of listeners) listener();
}

export function readSmallScreenPanelState(
  windowId: string,
  storage?: SmallScreenPanelStorage | null,
): SmallScreenPanelState {
  const key = smallScreenPanelsStorageKey(windowId);
  const resolvedStorage = storage === undefined ? browserStorage() : storage;
  let raw: string | null = null;
  try {
    raw = (resolvedStorage ?? fallbackStorage).getItem(key);
  } catch {
    return cachedStateByKey.get(key) ?? DEFAULT_SMALL_SCREEN_PANEL_STATE;
  }
  if (raw === null) {
    if (storage === undefined) {
      cachedStateByKey.set(key, DEFAULT_SMALL_SCREEN_PANEL_STATE);
    }
    return DEFAULT_SMALL_SCREEN_PANEL_STATE;
  }
  try {
    const parsed = decodeSmallScreenPanelState(raw);
    const cached = cachedStateByKey.get(key);
    if (storage === undefined && cached && panelStateEqual(cached, parsed)) {
      return cached;
    }
    const frozen = Object.freeze(parsed);
    if (storage === undefined) {
      cachedStateByKey.set(key, frozen);
    }
    return frozen;
  } catch {
    return DEFAULT_SMALL_SCREEN_PANEL_STATE;
  }
}

export function writeSmallScreenPanelState(
  windowId: string,
  state: SmallScreenPanelState,
  storage?: SmallScreenPanelStorage | null,
): SmallScreenPanelState {
  const key = smallScreenPanelsStorageKey(windowId);
  const frozen = Object.freeze({ ...state });
  const resolvedStorage = storage === undefined ? browserStorage() : storage;
  try {
    (resolvedStorage ?? fallbackStorage).setItem(key, encodeSmallScreenPanelState(frozen));
  } catch {
    // Keep the in-memory snapshot when storage is unavailable or full.
  }
  if (storage === undefined) {
    cachedStateByKey.set(key, frozen);
    notifyKey(key);
  }
  return frozen;
}

export function setSmallScreenPanelOpen(
  windowId: string,
  panel: SmallScreenPanelId,
  open: boolean,
  storage?: SmallScreenPanelStorage | null,
): SmallScreenPanelState {
  const current = readSmallScreenPanelState(windowId, storage);
  if (current[panel] === open) {
    // Persist explicit state on first interaction even when matching the default.
    const key = smallScreenPanelsStorageKey(windowId);
    const resolvedStorage = storage === undefined ? browserStorage() : storage;
    try {
      if ((resolvedStorage ?? fallbackStorage).getItem(key) !== null) return current;
    } catch {
      return current;
    }
  }
  return writeSmallScreenPanelState(windowId, { ...current, [panel]: open }, storage);
}

export function setSmallScreenPanelOpenForWindow(
  view: Pick<Window, "name"> | null | undefined,
  panel: SmallScreenPanelId,
  open: boolean,
): SmallScreenPanelState {
  return setSmallScreenPanelOpen(resolveSmallScreenWindowId(view), panel, open);
}

export function resolveEffectivePanelOpen(input: {
  readonly isSmallScreen: boolean;
  readonly smallScreenOpen: boolean;
  readonly storeOpen: boolean;
}): boolean {
  return input.isSmallScreen ? input.smallScreenOpen && input.storeOpen : input.storeOpen;
}

export function resolveSidebarOpenForViewport(input: {
  readonly isSmallScreen: boolean;
  readonly smallScreenOpen: boolean;
  readonly desktopOpen: boolean;
}): boolean {
  return input.isSmallScreen ? input.smallScreenOpen : input.desktopOpen;
}

function subscribeKey(key: string, listener: () => void): () => void {
  let listeners = listenersByKey.get(key);
  if (!listeners) {
    listeners = new Set();
    listenersByKey.set(key, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) listenersByKey.delete(key);
  };
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  const handleStorage = (event: StorageEvent) => {
    if (event.key === null) {
      cachedStateByKey.clear();
      for (const listeners of listenersByKey.values()) {
        for (const listener of listeners) listener();
      }
      return;
    }
    if (!event.key.startsWith(SMALL_SCREEN_PANELS_STORAGE_PREFIX)) return;
    cachedStateByKey.delete(event.key);
    notifyKey(event.key);
  };
  window.addEventListener("storage", handleStorage);
  import.meta.hot?.dispose(() => window.removeEventListener("storage", handleStorage));
}

export function useIsSmallScreen(): boolean {
  return useMediaQuery(SMALL_SCREEN_MEDIA_QUERY);
}

export function useSmallScreenPanelState(): readonly [
  SmallScreenPanelState,
  (panel: SmallScreenPanelId, open: boolean) => void,
] {
  const view = useOwnerWindow();
  const windowId = resolveSmallScreenWindowId(view);
  const key = smallScreenPanelsStorageKey(windowId);
  const state = useSyncExternalStore(
    (onStoreChange) => subscribeKey(key, onStoreChange),
    () => readSmallScreenPanelState(windowId),
    () => DEFAULT_SMALL_SCREEN_PANEL_STATE,
  );
  return [state, (panel, open) => void setSmallScreenPanelOpen(windowId, panel, open)] as const;
}
