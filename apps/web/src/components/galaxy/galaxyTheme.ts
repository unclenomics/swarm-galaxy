import { type CSSProperties, useEffect, useState } from "react";

import { resolvePostMessageOrigin } from "../../lib/gamepadNav";
import { isTrustedGalaxyFrameEvent } from "./galaxyShell";

export const GE_THEME_STORAGE_KEY = "galaxy.theme" as const;

export const GE_THEME_KEYS = [
  "void",
  "hull",
  "steel",
  "bone",
  "ash",
  "accent",
  "alarm",
  "space1",
  "space2",
  "space3",
  "room1",
  "room2",
  "room3",
  "chart1",
  "chart2",
  "chart3",
  "chart4",
  "chart5",
  "chart6",
  "chart7",
] as const;

export type GalaxyThemeKey = (typeof GE_THEME_KEYS)[number];

export type GalaxyThemeId =
  | "reactor"
  | "siberia"
  | "rust"
  | "olive"
  | "concrete"
  | "oxblood"
  | "desert"
  | "deep"
  | "fallout"
  | "night";

export type GalaxyThemeColors = Readonly<Record<GalaxyThemeKey, string>>;

export interface GalaxyTheme {
  readonly id: GalaxyThemeId;
  readonly name: string;
  readonly colors: GalaxyThemeColors;
}

export interface GalaxyThemeMessage {
  readonly type: "sg-theme-changed";
  readonly id: GalaxyThemeId;
  readonly name: string;
  readonly colors: GalaxyThemeColors;
}

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const TRUSTED_CUSTOM_PROTOCOLS = new Set(["t3code:", "app:"]);

type RawThemeTuple = readonly [GalaxyThemeId, string, string];

const RAW_THEMES: ReadonlyArray<RawThemeTuple> = [
  [
    "reactor",
    "Reactor",
    "07090d 121722 232b3a fff4d9 bfb59d ffb52e ff4a2b ff8a2a c4925e 3fb8e0 8a4f12 4f6482 5fd873  ffb52e 3fb8e0 fff4d9 ff8a2a 8fe08a c795ff 6f9dff",
  ],
  [
    "siberia",
    "Siberia",
    "0d1114 161c21 26313a dfe6e8 85939b 8fb4c4 b4503c c9a27a 6f7f8a 4f6675 2f4a5a 3f4a52 7f9d93  8fb4c4 4f6675 dfe6e8 758893 c9a27a a38566 b9c9c6",
  ],
  [
    "rust",
    "Rust Belt",
    "120e0c 1e1714 33261f ead9c4 9d8672 c8743a b23a2a c0582b 8a5a3c 6b5a52 7a3f23 514239 93884f  c8743a ead9c4 d69c71 847369 9e8d80 cbb8a3 b7a696",
  ],
  [
    "olive",
    "Olive Drab",
    "0f110c 191c13 2b301f e2dfc4 8f9276 b7a443 b2492f b9822f 77794a 596355 565c2e 454a36 8ea35a  b7a443 e2dfc4 747c6b b8b69f 989784 958738 d1c790",
  ],
  [
    "concrete",
    "Bunker Concrete",
    "111111 1c1c1b 323230 e6e3da 918f87 c9c2ad b8432f b08a5e 7d7a72 62666a 55534d 474744 8d9484  c9c2ad 62666a 898476 bb9c77 e6e3da 979897 b1b1ad",
  ],
  [
    "oxblood",
    "Oxblood",
    "110c0c 1d1415 332224 ecdcc8 9e8581 c89a52 d0452f b4552e 80554c 66565f 6e2a28 4d393a 8b8c66  c89a52 66565f ecdcc8 9e8581 c5bca1 826d6a 9e9c7a",
  ],
  [
    "desert",
    "Desert Test Site",
    "14110c 201c14 373022 f0e3c2 a3957a dda23f b8462c d07f35 a88a5c 7a7b6a 8a6a2f 5a5140 96985c  dda23f 7a7b6a f0e3c2 a39a82 ccc599 d07f35 c5ae85",
  ],
  [
    "deep",
    "Submarine",
    "08100f 101c1b 1d302e d6e4d8 7e968d 5fae9b c2563f c58a48 6a7a6a 3f6b70 1f4d47 34494a 79a878  5fae9b d6e4d8 3f6b70 c58a48 cfc09e 688981 a6cec0",
  ],
  [
    "fallout",
    "Fallout",
    "0d0f08 161a0d 282f16 e4eab8 8d9566 c6c93a c4502a c99a2a 7f7a3c 55684a 5a5e12 3f4327 9fbd3f  c6c93a 8d9566 e4eab8 c99a2a abb68c c8d888 c1c897",
  ],
  [
    "night",
    "Night Shift",
    "070707 0f0e0c 1e1b16 cbb58a 7d6f55 c58a2c 9c3426 8f5a22 5f5240 45454a 4a3614 2c2a25 7a7040  c58a2c 605b57 cbb58a 8a7a5e a49270 9f7025 c9a464",
  ],
];

function buildThemeColors(hexList: string): GalaxyThemeColors {
  const parts = hexList.trim().split(/\s+/);
  const colors = {} as Record<GalaxyThemeKey, string>;
  for (let i = 0; i < GE_THEME_KEYS.length; i++) {
    const key = GE_THEME_KEYS[i]!;
    colors[key] = `#${parts[i] ?? "000000"}`;
  }
  return Object.freeze(colors);
}

export const GE_THEMES: ReadonlyArray<GalaxyTheme> = Object.freeze(
  RAW_THEMES.map(([id, name, hex]) =>
    Object.freeze({
      id,
      name,
      colors: buildThemeColors(hex),
    }),
  ),
);

const DEFAULT_THEME: GalaxyTheme = GE_THEMES[0]!;
const THEME_BY_ID = new Map<GalaxyThemeId, GalaxyTheme>(
  GE_THEMES.map((theme) => [theme.id, theme]),
);

const themeChangeListeners = new Set<(theme: GalaxyTheme) => void>();

function isGalaxyThemeId(value: unknown): value is GalaxyThemeId {
  return typeof value === "string" && THEME_BY_ID.has(value as GalaxyThemeId);
}

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function getGalaxyThemeById(id: string | null | undefined): GalaxyTheme {
  if (!id) return DEFAULT_THEME;
  return THEME_BY_ID.get(id as GalaxyThemeId) ?? DEFAULT_THEME;
}

export function getStoredGalaxyThemeId(): GalaxyThemeId {
  const storage = getStorage();
  if (!storage) return DEFAULT_THEME.id;
  try {
    const raw = storage.getItem(GE_THEME_STORAGE_KEY);
    return isGalaxyThemeId(raw) ? raw : DEFAULT_THEME.id;
  } catch {
    return DEFAULT_THEME.id;
  }
}

export function setStoredGalaxyThemeId(id: GalaxyThemeId): void {
  const resolved = getGalaxyThemeById(id);
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(GE_THEME_STORAGE_KEY, resolved.id);
    } catch {
      // Ignore storage quota or disabled-storage errors.
    }
  }
  for (const listener of themeChangeListeners) {
    listener(resolved);
  }
}

export function parseGalaxyThemeMessage(data: unknown): GalaxyThemeMessage | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (record.type !== "sg-theme-changed") return null;
  if (!isGalaxyThemeId(record.id)) return null;

  const rawColors = record.colors;
  if (!rawColors || typeof rawColors !== "object") return null;
  const colorRecord = rawColors as Record<string, unknown>;
  const colors = {} as Record<GalaxyThemeKey, string>;

  for (const key of GE_THEME_KEYS) {
    const value = colorRecord[key];
    if (typeof value !== "string" || !HEX_COLOR_RE.test(value)) {
      return null;
    }
    colors[key] = value;
  }

  const fallbackName = getGalaxyThemeById(record.id).name;
  const name =
    typeof record.name === "string" && record.name.trim().length > 0
      ? record.name.trim()
      : fallbackName;

  return {
    type: "sg-theme-changed",
    id: record.id,
    name,
    colors: Object.freeze(colors),
  };
}

export function buildGalaxyThemeStyle(theme: GalaxyTheme): CSSProperties {
  const style: Record<string, string> = {};
  for (const key of GE_THEME_KEYS) {
    style[`--th-${key}`] = theme.colors[key];
  }
  return style as CSSProperties;
}

export function isTrustedGalaxyThemeOrigin(origin: string, currentHref: string): boolean {
  if (!origin || origin === "null") return false;
  try {
    const currentOrigin = new URL(currentHref).origin;
    if (currentOrigin && currentOrigin !== "null" && origin === currentOrigin) {
      return true;
    }
  } catch {
    // Fall through to protocol/host checks.
  }

  try {
    const parsed = new URL(origin);
    if (TRUSTED_CUSTOM_PROTOCOLS.has(parsed.protocol)) {
      return true;
    }
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      if (LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
        return true;
      }
      if (
        parsed.protocol === "https:" &&
        (parsed.hostname.toLowerCase() === "t3code.dev" ||
          parsed.hostname.toLowerCase().endsWith(".t3code.dev"))
      ) {
        return true;
      }
    }
  } catch {
    return false;
  }

  return false;
}

export function isTrustedGalaxyThemeEvent(
  event: Pick<MessageEvent, "origin" | "source">,
  currentHref: string,
  iframe?: Pick<HTMLIFrameElement, "contentWindow" | "src"> | null,
): boolean {
  if (iframe && iframe.contentWindow) {
    if (isTrustedGalaxyFrameEvent(event, iframe, currentHref)) {
      return true;
    }
    if (event.source !== iframe.contentWindow) {
      return false;
    }
  }
  return isTrustedGalaxyThemeOrigin(event.origin, currentHref);
}

function findGalaxyBoardIframe(): HTMLIFrameElement | null {
  if (typeof document === "undefined") return null;
  return document.querySelector<HTMLIFrameElement>("iframe[data-galaxy-board-frame]");
}

function requestThemeFromBoardIframe(): void {
  if (typeof window === "undefined") return;
  const iframe = findGalaxyBoardIframe();
  const targetWindow = iframe?.contentWindow;
  if (!iframe || !targetWindow) return;
  try {
    const targetOrigin = resolvePostMessageOrigin(iframe.src, window.location.href);
    targetWindow.postMessage({ type: "sg-theme-request" }, targetOrigin);
  } catch {
    // Ignore cross-origin or detached iframe errors.
  }
}

export function useGalaxyTheme(): GalaxyTheme {
  const [theme, setTheme] = useState<GalaxyTheme>(() =>
    getGalaxyThemeById(getStoredGalaxyThemeId()),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to Gravity Engine iframe postMessage bridge and cross-tab theme storage updates
  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleLocalChange = (next: GalaxyTheme) => {
      setTheme(next);
    };
    themeChangeListeners.add(handleLocalChange);

    const handleMessage = (event: MessageEvent) => {
      const iframe = findGalaxyBoardIframe();
      if (!isTrustedGalaxyThemeEvent(event, window.location.href, iframe)) return;
      const parsed = parseGalaxyThemeMessage(event.data);
      if (!parsed) return;
      const nextTheme: GalaxyTheme = {
        id: parsed.id,
        name: parsed.name,
        colors: parsed.colors,
      };
      setTheme(nextTheme);
      const storage = getStorage();
      if (storage) {
        try {
          storage.setItem(GE_THEME_STORAGE_KEY, parsed.id);
        } catch {
          // Ignore storage errors.
        }
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== GE_THEME_STORAGE_KEY) return;
      setTheme(getGalaxyThemeById(event.newValue));
    };

    window.addEventListener("message", handleMessage);
    window.addEventListener("storage", handleStorage);
    requestThemeFromBoardIframe();

    return () => {
      themeChangeListeners.delete(handleLocalChange);
      window.removeEventListener("message", handleMessage);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  return theme;
}
