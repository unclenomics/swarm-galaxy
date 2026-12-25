import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  buildGalaxyThemeStyle,
  GE_THEME_KEYS,
  GE_THEME_STORAGE_KEY,
  GE_THEMES,
  getGalaxyThemeById,
  getStoredGalaxyThemeId,
  isTrustedGalaxyThemeEvent,
  isTrustedGalaxyThemeOrigin,
  parseGalaxyThemeMessage,
  setStoredGalaxyThemeId,
  type GalaxyThemeId,
} from "./galaxyTheme";

const HEX_6_RE = /^#[0-9a-f]{6}$/i;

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

const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");

function installMockWindow(storage?: Storage | null) {
  const mockWindow =
    storage === null
      ? ({} as Window)
      : ({
          localStorage: storage ?? createMemoryStorage(),
        } as unknown as Window);
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: mockWindow,
  });
  return mockWindow;
}

function uninstallMockWindow() {
  if (originalWindowDescriptor) {
    Object.defineProperty(globalThis, "window", originalWindowDescriptor);
  } else {
    Reflect.deleteProperty(globalThis, "window");
  }
}

afterEach(() => {
  uninstallMockWindow();
});

describe("GE_THEMES catalog", () => {
  it("contains all 10 Gravity Engine themes in order with valid 6-digit hex colors for all 20 keys", () => {
    const expectedIds: ReadonlyArray<GalaxyThemeId> = [
      "reactor",
      "siberia",
      "rust",
      "olive",
      "concrete",
      "oxblood",
      "desert",
      "deep",
      "fallout",
      "night",
    ];

    expect(GE_THEME_KEYS).toHaveLength(20);
    expect(GE_THEMES).toHaveLength(10);
    expect(GE_THEMES.map((theme) => theme.id)).toEqual(expectedIds);

    for (const theme of GE_THEMES) {
      expect(theme.name.length).toBeGreaterThan(0);
      expect(Object.keys(theme.colors)).toEqual([...GE_THEME_KEYS]);
      for (const key of GE_THEME_KEYS) {
        expect(theme.colors[key]).toMatch(HEX_6_RE);
      }
    }
  });

  it("matches key colors from theme.js for Reactor, Siberia, and Night Shift", () => {
    const reactor = getGalaxyThemeById("reactor");
    expect(reactor.name).toBe("Reactor");
    expect(reactor.colors.void).toBe("#07090d");
    expect(reactor.colors.accent).toBe("#ffb52e");
    expect(reactor.colors.alarm).toBe("#ff4a2b");
    expect(reactor.colors.chart7).toBe("#6f9dff");

    const siberia = getGalaxyThemeById("siberia");
    expect(siberia.name).toBe("Siberia");
    expect(siberia.colors.hull).toBe("#161c21");
    expect(siberia.colors.room3).toBe("#7f9d93");

    const night = getGalaxyThemeById("night");
    expect(night.name).toBe("Night Shift");
    expect(night.colors.void).toBe("#070707");
    expect(night.colors.chart7).toBe("#c9a464");
  });

  it("falls back to Reactor for unknown or missing theme IDs", () => {
    expect(getGalaxyThemeById(null).id).toBe("reactor");
    expect(getGalaxyThemeById(undefined).id).toBe("reactor");
    expect(getGalaxyThemeById("").id).toBe("reactor");
    expect(getGalaxyThemeById("nonexistent-theme").id).toBe("reactor");
  });
});

describe("buildGalaxyThemeStyle", () => {
  it("emits all 20 --th-* CSS custom properties matching the theme", () => {
    for (const theme of GE_THEMES) {
      const style = buildGalaxyThemeStyle(theme) as Record<string, string>;
      expect(Object.keys(style)).toHaveLength(20);
      for (const key of GE_THEME_KEYS) {
        expect(style[`--th-${key}`]).toBe(theme.colors[key]);
      }
    }
  });
});

describe("parseGalaxyThemeMessage", () => {
  it("accepts valid sg-theme-changed messages and strips extra fields", () => {
    const fallout = getGalaxyThemeById("fallout");
    const parsed = parseGalaxyThemeMessage({
      type: "sg-theme-changed",
      id: fallout.id,
      name: fallout.name,
      colors: { ...fallout.colors, extra: "#123456" },
      unrelated: true,
    });

    expect(parsed).toEqual({
      type: "sg-theme-changed",
      id: "fallout",
      name: "Fallout",
      colors: fallout.colors,
    });
    expect(Object.keys(parsed?.colors ?? {})).toHaveLength(20);
  });

  it("fills fallback theme name when message omits or blanks name", () => {
    const deep = getGalaxyThemeById("deep");
    const parsed = parseGalaxyThemeMessage({
      type: "sg-theme-changed",
      id: deep.id,
      name: "   ",
      colors: { ...deep.colors },
    });

    expect(parsed?.name).toBe("Submarine");
  });

  it("accepts valid 3-digit hex values in custom overrides", () => {
    const rust = getGalaxyThemeById("rust");
    const parsed = parseGalaxyThemeMessage({
      type: "sg-theme-changed",
      id: rust.id,
      name: rust.name,
      colors: { ...rust.colors, accent: "#f80" },
    });

    expect(parsed?.colors.accent).toBe("#f80");
  });

  it("rejects bogus types, unknown theme IDs, missing keys, and invalid/injected colors", () => {
    const reactor = getGalaxyThemeById("reactor");

    expect(parseGalaxyThemeMessage(null)).toBeNull();
    expect(parseGalaxyThemeMessage("sg-theme-changed")).toBeNull();
    expect(
      parseGalaxyThemeMessage({
        type: "sg-other",
        id: reactor.id,
        name: reactor.name,
        colors: reactor.colors,
      }),
    ).toBeNull();
    expect(
      parseGalaxyThemeMessage({
        type: "sg-theme-changed",
        id: "unknown",
        name: "Unknown",
        colors: reactor.colors,
      }),
    ).toBeNull();
    expect(
      parseGalaxyThemeMessage({
        type: "sg-theme-changed",
        id: reactor.id,
        name: reactor.name,
        colors: null,
      }),
    ).toBeNull();

    // Missing one required color key
    const missingKey: Record<string, string> = { ...reactor.colors };
    delete missingKey.chart7;
    expect(
      parseGalaxyThemeMessage({
        type: "sg-theme-changed",
        id: reactor.id,
        name: reactor.name,
        colors: missingKey,
      }),
    ).toBeNull();

    // Invalid hex / CSS injection payload
    for (const badColor of [
      "red",
      "rgb(0,0,0)",
      "#12",
      "#12345",
      "#gggggg",
      "#ffffff; background: url(https://evil.example)",
      "url(javascript:alert(1))",
    ]) {
      expect(
        parseGalaxyThemeMessage({
          type: "sg-theme-changed",
          id: reactor.id,
          name: reactor.name,
          colors: { ...reactor.colors, accent: badColor },
        }),
      ).toBeNull();
    }
  });
});

describe("localStorage persistence and SSR safety", () => {
  it("defaults safely to reactor when window is undefined (SSR)", () => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: undefined,
    });

    expect(getStoredGalaxyThemeId()).toBe("reactor");
    expect(() => setStoredGalaxyThemeId("oxblood")).not.toThrow();
  });

  it("reads, writes, and falls back safely with localStorage", () => {
    const storage = createMemoryStorage();
    installMockWindow(storage);

    expect(getStoredGalaxyThemeId()).toBe("reactor");

    setStoredGalaxyThemeId("desert");
    expect(storage.getItem(GE_THEME_STORAGE_KEY)).toBe("desert");
    expect(getStoredGalaxyThemeId()).toBe("desert");

    storage.setItem(GE_THEME_STORAGE_KEY, "corrupted-value");
    expect(getStoredGalaxyThemeId()).toBe("reactor");
  });

  it("tolerates throwing localStorage getters/setters", () => {
    const throwingStorage = {
      get length() {
        return 0;
      },
      clear() {},
      key() {
        return null;
      },
      removeItem() {},
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {
        throw new Error("QuotaExceededError");
      },
    } as unknown as Storage;
    installMockWindow(throwingStorage);

    expect(getStoredGalaxyThemeId()).toBe("reactor");
    expect(() => setStoredGalaxyThemeId("olive")).not.toThrow();
  });
});

describe("isTrustedGalaxyThemeOrigin and isTrustedGalaxyThemeEvent", () => {
  it("accepts same-origin, loopback, and t3code origins and rejects untrusted origins", () => {
    const href = "http://127.0.0.1:5733/galaxy";

    expect(isTrustedGalaxyThemeOrigin("http://127.0.0.1:5733", href)).toBe(true);
    expect(isTrustedGalaxyThemeOrigin("http://127.0.0.1:8766", href)).toBe(true);
    expect(isTrustedGalaxyThemeOrigin("http://localhost:3774", href)).toBe(true);
    expect(isTrustedGalaxyThemeOrigin("https://app.t3code.dev", href)).toBe(true);
    expect(isTrustedGalaxyThemeOrigin("t3code://app", href)).toBe(true);

    expect(isTrustedGalaxyThemeOrigin("https://evil.example", href)).toBe(false);
    expect(isTrustedGalaxyThemeOrigin("null", href)).toBe(false);
    expect(isTrustedGalaxyThemeOrigin("", href)).toBe(false);
    expect(isTrustedGalaxyThemeOrigin("not-a-url", href)).toBe(false);
  });

  it("enforces active iframe source window when a board iframe is present", () => {
    const frameWindow = {} as Window;
    const spoofWindow = {} as Window;
    const iframe = {
      contentWindow: frameWindow,
      src: "http://127.0.0.1:8766/galaxy-board/?embed=t3",
    };

    expect(
      isTrustedGalaxyThemeEvent(
        { source: frameWindow, origin: "http://127.0.0.1:8766" },
        "http://127.0.0.1:5733/galaxy",
        iframe,
      ),
    ).toBe(true);

    expect(
      isTrustedGalaxyThemeEvent(
        { source: spoofWindow, origin: "http://127.0.0.1:8766" },
        "http://127.0.0.1:5733/galaxy",
        iframe,
      ),
    ).toBe(false);

    expect(
      isTrustedGalaxyThemeEvent(
        { source: frameWindow, origin: "https://evil.example" },
        "http://127.0.0.1:5733/galaxy",
        iframe,
      ),
    ).toBe(false);
  });
});
