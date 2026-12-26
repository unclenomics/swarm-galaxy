import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { withGalaxyEmbedQuery } from "../../state/galaxy";
import {
  applyGalaxyShellOpenMessage,
  environmentSupportsGalaxyBoard,
  hasGalaxyBoardCapability,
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

describe("Galaxy board capability and index landing", () => {
  it("checks environmentSupportsGalaxyBoard and hasGalaxyBoardCapability across connected peers", () => {
    const primaryNoBoard = makeEnv("env-1", "connected", false);
    const peerWithBoard = makeEnv("env-2", "connected", true);
    const disconnectedPeer = makeEnv("env-3", "disconnected", true);

    expect(environmentSupportsGalaxyBoard(peerWithBoard)).toBe(true);
    expect(environmentSupportsGalaxyBoard(primaryNoBoard)).toBe(false);
    expect(environmentSupportsGalaxyBoard(makeEnv("env-4", "connecting", null))).toBe(false);
    expect(environmentSupportsGalaxyBoard(null)).toBe(false);

    expect(
      hasGalaxyBoardCapability({
        environments: [primaryNoBoard, peerWithBoard],
        connectedEnvironmentIds: [primaryNoBoard.environmentId, peerWithBoard.environmentId],
        primary: primaryNoBoard,
      }),
    ).toBe(true);

    expect(
      hasGalaxyBoardCapability({
        environments: [primaryNoBoard, disconnectedPeer],
        connectedEnvironmentIds: [primaryNoBoard.environmentId],
        primary: primaryNoBoard,
      }),
    ).toBe(false);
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

  it("always lands on /galaxy while primary serverConfig is still loading, timed out, or empty", () => {
    const primary = makeEnv("env-1", "connecting", null);
    expect(
      resolveIndexGalaxyLanding({
        environments: [primary],
        connectedEnvironmentIds: [],
        primary,
        expectsPrimary: true,
        timedOut: false,
      }),
    ).toBe("galaxy");

    expect(
      resolveIndexGalaxyLanding({
        environments: [primary],
        connectedEnvironmentIds: [],
        primary,
        expectsPrimary: true,
        timedOut: true,
      }),
    ).toBe("galaxy");

    expect(
      resolveIndexGalaxyLanding({
        environments: [],
        connectedEnvironmentIds: [],
        primary: null,
        expectsPrimary: false,
        timedOut: false,
      }),
    ).toBe("galaxy");
  });

  it("always lands on /galaxy even when no connected environment reports galaxyBoard", () => {
    const primary = makeEnv("env-1", "connected", false);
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
});

describe("Galaxy postMessage parsing and trust checks", () => {
  it("parses valid sg-shell-open targets and rejects abandoned or unknown ones", () => {
    expect(parseGalaxyShellOpenMessage({ type: "sg-shell-open", target: "chat" })).toEqual({
      type: "sg-shell-open",
      target: "chat",
    });
    expect(
      parseGalaxyShellOpenMessage({ type: "sg-shell-open", target: "chat", open: true }),
    ).toEqual({
      type: "sg-shell-open",
      target: "chat",
      open: true,
    });
    expect(
      parseGalaxyShellOpenMessage({ type: "sg-shell-open", target: "chat", open: false }),
    ).toEqual({
      type: "sg-shell-open",
      target: "chat",
      open: false,
    });
    expect(
      parseGalaxyShellOpenMessage({ type: "sg-shell-open", target: "chat", open: "yes" }),
    ).toEqual({
      type: "sg-shell-open",
      target: "chat",
    });
    expect(parseGalaxyShellOpenMessage({ type: "sg-shell-open", target: "settings" })).toEqual({
      type: "sg-shell-open",
      target: "settings",
    });
    // Legacy T3 threads sidebar target is abandoned and rejected
    expect(
      parseGalaxyShellOpenMessage({ type: "sg-shell-open", target: "threads", open: true }),
    ).toBeNull();
    expect(parseGalaxyShellOpenMessage({ type: "sg-shell-open", target: "other" })).toBeNull();
    expect(parseGalaxyShellOpenMessage({ type: "sg-deck-state", target: "chat" })).toBeNull();
    expect(parseGalaxyShellOpenMessage(null)).toBeNull();
    expect(parseGalaxyShellOpenMessage("sg-shell-open")).toBeNull();
  });

  it("parses sg-board-status unreachable messages and normalizes optional origin", () => {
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
    expect(
      parseGalaxyBoardStatusMessage({
        type: "sg-board-status",
        status: "unreachable",
      }),
    ).toEqual({
      type: "sg-board-status",
      status: "unreachable",
    });
    expect(
      parseGalaxyBoardStatusMessage({
        type: "sg-board-status",
        status: "unreachable",
        origin: "",
      }),
    ).toEqual({
      type: "sg-board-status",
      status: "unreachable",
    });
    expect(parseGalaxyBoardStatusMessage({ type: "sg-board-status", status: "ok" })).toBeNull();
    expect(parseGalaxyBoardStatusMessage({ type: "other", status: "unreachable" })).toBeNull();
    expect(parseGalaxyBoardStatusMessage(null)).toBeNull();
  });

  it("verifies both iframe source window and expected origin across explicit, relative, and empty src", () => {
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
    expect(
      isTrustedGalaxyFrameEvent(
        { source: frameWindow, origin: "http://127.0.0.1:3774" },
        { contentWindow: null, src: iframe.src },
        "http://127.0.0.1:3774/galaxy",
      ),
    ).toBe(false);

    // Relative iframe src resolves against currentHref
    expect(
      isTrustedGalaxyFrameEvent(
        { source: frameWindow, origin: "http://127.0.0.1:3774" },
        { contentWindow: frameWindow, src: "/galaxy-board/?embed=t3" },
        "http://127.0.0.1:3774/galaxy",
      ),
    ).toBe(true);

    // Empty iframe src falls back to currentHref origin and rejects invalid/opaque origins
    expect(
      isTrustedGalaxyFrameEvent(
        { source: frameWindow, origin: "http://127.0.0.1:3774" },
        { contentWindow: frameWindow, src: "" },
        "http://127.0.0.1:3774/galaxy",
      ),
    ).toBe(true);
    expect(
      isTrustedGalaxyFrameEvent(
        { source: frameWindow, origin: "https://evil.example" },
        { contentWindow: frameWindow, src: "" },
        "http://127.0.0.1:3774/galaxy",
      ),
    ).toBe(false);
    expect(
      isTrustedGalaxyFrameEvent(
        { source: frameWindow, origin: "null" },
        { contentWindow: frameWindow, src: "" },
        "about:blank",
      ),
    ).toBe(false);
    expect(
      isTrustedGalaxyFrameEvent(
        { source: frameWindow, origin: "http://127.0.0.1:3774" },
        { contentWindow: frameWindow, src: "" },
        "not a valid url",
      ),
    ).toBe(false);
  });

  it("dispatches sg-shell-open targets to chat dock (toggle + explicit) and settings", () => {
    const calls: string[] = [];

    applyGalaxyShellOpenMessage(
      { type: "sg-shell-open", target: "chat" },
      {
        chatOpen: false,
        setChatOpen: (open) => calls.push(`chat:${open}`),
        openSettings: () => calls.push("settings"),
        openNewChat: () => calls.push("new-chat"),
      },
    );
    applyGalaxyShellOpenMessage(
      { type: "sg-shell-open", target: "chat" },
      {
        chatOpen: true,
        setChatOpen: (open) => calls.push(`chat:${open}`),
        openSettings: () => calls.push("settings"),
        openNewChat: () => calls.push("new-chat"),
      },
    );
    applyGalaxyShellOpenMessage(
      { type: "sg-shell-open", target: "chat", open: true },
      {
        chatOpen: true,
        setChatOpen: (open) => calls.push(`chat:${open}`),
        openSettings: () => calls.push("settings"),
        openNewChat: () => calls.push("new-chat"),
      },
    );
    applyGalaxyShellOpenMessage(
      { type: "sg-shell-open", target: "chat", open: false },
      {
        chatOpen: true,
        setChatOpen: (open) => calls.push(`chat:${open}`),
        openSettings: () => calls.push("settings"),
        openNewChat: () => calls.push("new-chat"),
      },
    );
    applyGalaxyShellOpenMessage(
      { type: "sg-shell-open", target: "settings" },
      {
        chatOpen: false,
        setChatOpen: () => calls.push("unexpected-chat"),
        openSettings: () => calls.push("settings"),
        openNewChat: () => calls.push("new-chat"),
      },
    );

    const message = parseGalaxyShellOpenMessage({ type: "sg-shell-open", target: "new-chat" });
    if (!message) throw new Error("Expected a valid new chat request");
    applyGalaxyShellOpenMessage(message, {
      chatOpen: true,
      setChatOpen: () => calls.push("unexpected-chat"),
      openSettings: () => calls.push("unexpected-settings"),
      openNewChat: () => calls.push("new-chat"),
    });

    expect(calls).toEqual([
      "chat:true",
      "chat:false",
      "chat:true",
      "chat:false",
      "settings",
      "new-chat",
    ]);
  });
});
