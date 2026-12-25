import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_SMALL_SCREEN_PANEL_STATE,
  MAIN_SMALL_SCREEN_WINDOW_ID,
  SMALL_SCREEN_MAX_WIDTH_PX,
  SMALL_SCREEN_MEDIA_QUERY,
  type SmallScreenPanelStorage,
  readSmallScreenPanelState,
  resolveEffectivePanelOpen,
  resolveSidebarOpenForViewport,
  resolveSmallScreenWindowId,
  setSmallScreenPanelOpen,
  smallScreenPanelsStorageKey,
  writeSmallScreenPanelState,
} from "./smallScreenPanels";

function createTestStorage(): SmallScreenPanelStorage {
  const entries = new Map<string, string>();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value);
    },
    removeItem: (key) => {
      entries.delete(key);
    },
  };
}

describe("smallScreenPanels", () => {
  it("defaults all four panels to collapsed on first open at <=1280x800", () => {
    const storage = createTestStorage();
    expect(SMALL_SCREEN_MAX_WIDTH_PX).toBe(1280);
    expect(SMALL_SCREEN_MEDIA_QUERY).toBe("(max-width: 1280px)");
    expect(readSmallScreenPanelState(MAIN_SMALL_SCREEN_WINDOW_ID, storage)).toEqual({
      sidebar: false,
      rightPanel: false,
      threadDetails: false,
      terminal: false,
    });
  });

  it("persists panel visibility per window without leaking across windows", () => {
    const storage = createTestStorage();
    setSmallScreenPanelOpen("main", "sidebar", true, storage);
    setSmallScreenPanelOpen("main", "terminal", true, storage);
    setSmallScreenPanelOpen("popout-thread-2", "rightPanel", true, storage);
    setSmallScreenPanelOpen("popout-thread-2", "threadDetails", true, storage);

    expect(readSmallScreenPanelState("main", storage)).toEqual({
      sidebar: true,
      rightPanel: false,
      threadDetails: false,
      terminal: true,
    });
    expect(readSmallScreenPanelState("popout-thread-2", storage)).toEqual({
      sidebar: false,
      rightPanel: true,
      threadDetails: true,
      terminal: false,
    });
  });

  it("resolves main vs named pop-out window identifiers", () => {
    expect(resolveSmallScreenWindowId(undefined)).toBe("main");
    expect(resolveSmallScreenWindowId({ name: "" })).toBe("main");
    expect(resolveSmallScreenWindowId({ name: "  " })).toBe("main");
    expect(resolveSmallScreenWindowId({ name: "thread-popout-1" })).toBe("thread-popout-1");
    expect(smallScreenPanelsStorageKey("thread-popout-1")).toBe(
      "swarm-galaxy:small-screen-panels:v1:thread-popout-1",
    );
  });

  it("falls back safely when stored JSON is malformed or incomplete", () => {
    const storage = createTestStorage();
    storage.setItem(smallScreenPanelsStorageKey("main"), "{not json");
    expect(readSmallScreenPanelState("main", storage)).toEqual(DEFAULT_SMALL_SCREEN_PANEL_STATE);

    storage.setItem(smallScreenPanelsStorageKey("main"), JSON.stringify({ sidebar: true }));
    expect(readSmallScreenPanelState("main", storage)).toEqual(DEFAULT_SMALL_SCREEN_PANEL_STATE);
  });

  it("leaves desktop (>1280px) panel states unchanged regardless of small-screen prefs", () => {
    expect(
      resolveSidebarOpenForViewport({
        isSmallScreen: false,
        smallScreenOpen: false,
        desktopOpen: true,
      }),
    ).toBe(true);
    expect(
      resolveSidebarOpenForViewport({
        isSmallScreen: true,
        smallScreenOpen: false,
        desktopOpen: true,
      }),
    ).toBe(false);
    expect(
      resolveEffectivePanelOpen({
        isSmallScreen: false,
        smallScreenOpen: false,
        storeOpen: true,
      }),
    ).toBe(true);
    expect(
      resolveEffectivePanelOpen({
        isSmallScreen: true,
        smallScreenOpen: false,
        storeOpen: true,
      }),
    ).toBe(false);
    expect(
      resolveEffectivePanelOpen({
        isSmallScreen: true,
        smallScreenOpen: true,
        storeOpen: true,
      }),
    ).toBe(true);
  });

  it("restores saved small-screen state after a reload", () => {
    const storage = createTestStorage();
    writeSmallScreenPanelState(
      "main",
      { sidebar: false, rightPanel: true, threadDetails: true, terminal: false },
      storage,
    );
    expect(readSmallScreenPanelState("main", storage)).toEqual({
      sidebar: false,
      rightPanel: true,
      threadDetails: true,
      terminal: false,
    });
  });
});
