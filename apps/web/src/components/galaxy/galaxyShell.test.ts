import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { withGalaxyEmbedQuery } from "../../state/galaxy";
import {
  applyGalaxyShellOpenMessage,
  isTrustedGalaxyFrameEvent,
  parseGalaxyBoardStatusMessage,
  parseGalaxyShellOpenMessage,
  resolveIndexGalaxyLanding,
  type GalaxyCapabilityEnvironment,
} from "./galaxyShell";

const makeEnv = (
  id: string,
  phase: string,
  galaxyBoard: boolean | null,
): GalaxyCapabilityEnvironment => ({
  environmentId: id as EnvironmentId,
  connection: { phase },
  serverConfig:
    galaxyBoard === null
      ? null
      : {
          environment: {
            capabilities: galaxyBoard ? { galaxyBoard: true } : {},
          },
        },
});

describe("withGalaxyEmbedQuery", () => {
  it("appends embed=t3 while preserving existing query parameters", () => {
    expect(withGalaxyEmbedQuery("http://127.0.0.1:3774/galaxy-board/")).toBe(
      "http://127.0.0.1:3774/galaxy-board/?embed=t3",
    );
    expect(withGalaxyEmbedQuery("http://127.0.0.1:3774/galaxy-board/?wsTicket=abc123")).toBe(
      "http://127.0.0.1:3774/galaxy-board/?wsTicket=abc123&embed=t3",
    );
    expect(withGalaxyEmbedQuery("/galaxy-board/?full=1&wsTicket=tok")).toBe(
      "/galaxy-board/?full=1&wsTicket=tok&embed=t3",
    );
    expect(withGalaxyEmbedQuery("http://127.0.0.1:3774/galaxy-board/?embed=custom")).toBe(
      "http://127.0.0.1:3774/galaxy-board/?embed=custom",
    );
  });
});

describe("resolveIndexGalaxyLanding", () => {
  it("lands on the native board when the authority has no legacy board", () => {
    const authority = {
      ...makeEnv("authority", "connected", false),
      serverConfig: { environment: { capabilities: { galaxyNativeBoard: true } } },
    };
    expect(
      resolveIndexGalaxyLanding({
        environments: [authority],
        connectedEnvironmentIds: [authority.environmentId],
        primary: null,
        expectsPrimary: false,
        timedOut: false,
      }),
    ).toBe("galaxy");
  });

  it("lands on /galaxy when the primary environment supports galaxyBoard", () => {
    const primary = makeEnv("env-1", "connected", true);
    expect(
      resolveIndexGalaxyLanding({
        environments: [primary],
        connectedEnvironmentIds: [primary.environmentId],
        primary,
        expectsPrimary: true,
        timedOut: false,
      }),
    ).toBe("galaxy");
  });

  it("lands on /galaxy when any connected environment supports galaxyBoard", () => {
    const primary = makeEnv("env-1", "connected", false);
    const peer = makeEnv("env-2", "connected", true);
    expect(
      resolveIndexGalaxyLanding({
        environments: [primary, peer],
        connectedEnvironmentIds: [primary.environmentId, peer.environmentId],
        primary,
        expectsPrimary: true,
        timedOut: false,
      }),
    ).toBe("galaxy");
  });

  it("waits while primary serverConfig is still loading, then falls back to draft on timeout", () => {
    const primary = makeEnv("env-1", "connecting", null);
    expect(
      resolveIndexGalaxyLanding({
        environments: [primary],
        connectedEnvironmentIds: [],
        primary,
        expectsPrimary: true,
        timedOut: false,
      }),
    ).toBe("wait");

    expect(
      resolveIndexGalaxyLanding({
        environments: [primary],
        connectedEnvironmentIds: [],
        primary,
        expectsPrimary: true,
        timedOut: true,
      }),
    ).toBe("draft");
  });

  it("falls back to draft when no connected environment supports galaxyBoard", () => {
    const primary = makeEnv("env-1", "connected", false);
    expect(
      resolveIndexGalaxyLanding({
        environments: [primary],
        connectedEnvironmentIds: [primary.environmentId],
        primary,
        expectsPrimary: true,
        timedOut: false,
      }),
    ).toBe("draft");
  });
});

describe("Galaxy postMessage parsing and trust checks", () => {
  it("parses valid sg-shell-open targets and rejects unknown ones", () => {
    expect(parseGalaxyShellOpenMessage({ type: "sg-shell-open", target: "chat" })).toEqual({
      type: "sg-shell-open",
      target: "chat",
    });
    expect(
      parseGalaxyShellOpenMessage({ type: "sg-shell-open", target: "threads", open: true }),
    ).toEqual({
      type: "sg-shell-open",
      target: "threads",
      open: true,
    });
    expect(parseGalaxyShellOpenMessage({ type: "sg-shell-open", target: "settings" })).toEqual({
      type: "sg-shell-open",
      target: "settings",
    });
    expect(parseGalaxyShellOpenMessage({ type: "sg-shell-open", target: "other" })).toBeNull();
    expect(parseGalaxyShellOpenMessage({ type: "sg-deck-state", target: "chat" })).toBeNull();
    expect(parseGalaxyShellOpenMessage(null)).toBeNull();
  });

  it("parses sg-board-status unreachable messages", () => {
    expect(
      parseGalaxyBoardStatusMessage({
        type: "sg-board-status",
        status: "unreachable",
        origin: "http://127.0.0.1:8766",
      }),
    ).toEqual({
      type: "sg-board-status",
      status: "unreachable",
      origin: "http://127.0.0.1:8766",
    });
    expect(parseGalaxyBoardStatusMessage({ type: "sg-board-status", status: "ok" })).toBeNull();
  });

  it("verifies both iframe source window and expected origin", () => {
    const frameWindow = {} as Window;
    const otherWindow = {} as Window;
    const iframe = {
      contentWindow: frameWindow,
      src: "http://127.0.0.1:3774/galaxy-board/tok/?embed=t3",
    };

    expect(
      isTrustedGalaxyFrameEvent(
        { source: frameWindow, origin: "http://127.0.0.1:3774" },
        iframe,
        "http://127.0.0.1:3774/galaxy",
      ),
    ).toBe(true);
    expect(
      isTrustedGalaxyFrameEvent(
        { source: otherWindow, origin: "http://127.0.0.1:3774" },
        iframe,
        "http://127.0.0.1:3774/galaxy",
      ),
    ).toBe(false);
    expect(
      isTrustedGalaxyFrameEvent(
        { source: frameWindow, origin: "https://evil.example" },
        iframe,
        "http://127.0.0.1:3774/galaxy",
      ),
    ).toBe(false);
    expect(
      isTrustedGalaxyFrameEvent(
        { source: frameWindow, origin: "http://127.0.0.1:3774" },
        null,
        "http://127.0.0.1:3774/galaxy",
      ),
    ).toBe(false);
  });

  it("dispatches sg-shell-open targets to chat dock, threads sidebar, and settings", () => {
    const calls: string[] = [];
    const sidebar = {
      isMobile: false,
      setOpen: (open: boolean) => calls.push(`sidebar:${open}`),
      setOpenMobile: (open: boolean) => calls.push(`sidebar-mobile:${open}`),
      toggleSidebar: () => calls.push("sidebar:toggle"),
    };

    applyGalaxyShellOpenMessage(
      { type: "sg-shell-open", target: "chat" },
      {
        chatOpen: false,
        setChatOpen: (open) => calls.push(`chat:${open}`),
        sidebar,
        openSettings: () => calls.push("settings"),
      },
    );
    applyGalaxyShellOpenMessage(
      { type: "sg-shell-open", target: "chat", open: false },
      {
        chatOpen: true,
        setChatOpen: (open) => calls.push(`chat:${open}`),
        sidebar,
        openSettings: () => calls.push("settings"),
      },
    );
    applyGalaxyShellOpenMessage(
      { type: "sg-shell-open", target: "threads" },
      {
        chatOpen: false,
        setChatOpen: () => {},
        sidebar,
        openSettings: () => calls.push("settings"),
      },
    );
    applyGalaxyShellOpenMessage(
      { type: "sg-shell-open", target: "threads", open: true },
      {
        chatOpen: false,
        setChatOpen: () => {},
        sidebar: { ...sidebar, isMobile: true },
        openSettings: () => calls.push("settings"),
      },
    );
    applyGalaxyShellOpenMessage(
      { type: "sg-shell-open", target: "settings" },
      {
        chatOpen: false,
        setChatOpen: () => {},
        sidebar,
        openSettings: () => calls.push("settings"),
      },
    );

    expect(calls).toEqual([
      "chat:true",
      "chat:false",
      "sidebar:toggle",
      "sidebar-mobile:true",
      "settings",
    ]);
  });
});
