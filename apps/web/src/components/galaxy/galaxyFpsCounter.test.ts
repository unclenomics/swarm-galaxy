import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  classifyFpsTone,
  computeFpsSample,
  GE_FPS_ENABLED_STORAGE_KEY,
  getFpsEnabled,
  setFpsEnabled,
  toggleFpsEnabled,
} from "./GalaxyFpsCounter";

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

describe("GalaxyFpsCounter storage & SSR safety", () => {
  it("defaults to true when unset in localStorage and persists toggles cleanly", () => {
    const storage = createMemoryStorage();
    installMockWindow(storage);

    expect(GE_FPS_ENABLED_STORAGE_KEY).toBe("ge.fps.enabled");
    expect(storage.getItem(GE_FPS_ENABLED_STORAGE_KEY)).toBeNull();
    expect(getFpsEnabled()).toBe(true);

    expect(toggleFpsEnabled()).toBe(false);
    expect(storage.getItem(GE_FPS_ENABLED_STORAGE_KEY)).toBe("false");
    expect(getFpsEnabled()).toBe(false);

    expect(toggleFpsEnabled()).toBe(true);
    expect(storage.getItem(GE_FPS_ENABLED_STORAGE_KEY)).toBe("true");
    expect(getFpsEnabled()).toBe(true);

    expect(setFpsEnabled(false)).toBe(false);
    expect(getFpsEnabled()).toBe(false);
    expect(setFpsEnabled(true)).toBe(true);
    expect(getFpsEnabled()).toBe(true);
  });

  it("treats unknown or corrupted stored values as enabled (only explicit 'false' disables)", () => {
    const storage = createMemoryStorage();
    installMockWindow(storage);

    storage.setItem(GE_FPS_ENABLED_STORAGE_KEY, "unexpected");
    expect(getFpsEnabled()).toBe(true);

    storage.setItem(GE_FPS_ENABLED_STORAGE_KEY, "false");
    expect(getFpsEnabled()).toBe(false);
  });

  it("is SSR safe when window is undefined and tolerates throwing storage", () => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: undefined,
    });

    expect(getFpsEnabled()).toBe(true);
    expect(() => setFpsEnabled(false)).not.toThrow();
    expect(setFpsEnabled(false)).toBe(false);
    expect(toggleFpsEnabled()).toBe(false);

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

    expect(getFpsEnabled()).toBe(true);
    expect(() => setFpsEnabled(false)).not.toThrow();
    expect(() => toggleFpsEnabled()).not.toThrow();
  });
});

describe("computeFpsSample", () => {
  it("returns zeroed sample for empty, zero, negative, or non-finite delta arrays", () => {
    expect(computeFpsSample([])).toEqual({ fps: 0, frameMs: 0 });
    expect(computeFpsSample([0, 0, 0])).toEqual({ fps: 0, frameMs: 0 });
    expect(computeFpsSample([-16, 0, Number.NaN, Number.POSITIVE_INFINITY])).toEqual({
      fps: 0,
      frameMs: 0,
    });
  });

  it("computes accurate rounded FPS and 1-decimal frame time across common frame rates", () => {
    expect(computeFpsSample([16.6667, 16.6667, 16.6667])).toEqual({ fps: 60, frameMs: 16.7 });
    expect(computeFpsSample([33.3333, 33.3333])).toEqual({ fps: 30, frameMs: 33.3 });
    expect(computeFpsSample([8.3333, 8.3333, 8.3333])).toEqual({ fps: 120, frameMs: 8.3 });
    expect(computeFpsSample([10, 20, 30])).toEqual({ fps: 50, frameMs: 20 });
  });

  it("ignores invalid entries mixed with valid frame deltas", () => {
    expect(computeFpsSample([0, -5, Number.NaN, 16, 17, Number.POSITIVE_INFINITY])).toEqual({
      fps: 61,
      frameMs: 16.5,
    });
  });
});

describe("classifyFpsTone", () => {
  it("classifies good (>= 55), warn (30..54), and alarm (< 30 or non-finite)", () => {
    expect(classifyFpsTone(120)).toBe("good");
    expect(classifyFpsTone(60)).toBe("good");
    expect(classifyFpsTone(55)).toBe("good");

    expect(classifyFpsTone(54.9)).toBe("warn");
    expect(classifyFpsTone(45)).toBe("warn");
    expect(classifyFpsTone(30)).toBe("warn");

    expect(classifyFpsTone(29.9)).toBe("alarm");
    expect(classifyFpsTone(15)).toBe("alarm");
    expect(classifyFpsTone(0)).toBe("alarm");
    expect(classifyFpsTone(-10)).toBe("alarm");
    expect(classifyFpsTone(Number.NaN)).toBe("alarm");
    expect(classifyFpsTone(Number.NEGATIVE_INFINITY)).toBe("alarm");
  });
});
