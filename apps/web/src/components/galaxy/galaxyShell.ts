import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { resolvePostMessageOrigin } from "../../lib/gamepadNav";

export interface GalaxyCapabilityEnvironment {
  readonly environmentId: EnvironmentId;
  readonly connection: { readonly phase: string };
  readonly serverConfig: {
    readonly environment: {
      readonly capabilities: {
        readonly galaxyBoard?: boolean | undefined;
      };
    };
  } | null;
}

export type IndexGalaxyLandingDecision = "galaxy";

export type GalaxyShellOpenTarget = "chat" | "new-chat" | "settings";

export interface GalaxyShellOpenMessage {
  readonly type: "sg-shell-open";
  readonly target: GalaxyShellOpenTarget;
  readonly open?: boolean;
}

export interface GalaxyBoardStatusMessage {
  readonly type: "sg-board-status";
  readonly status: "unreachable";
  readonly origin?: string;
}

export function environmentSupportsGalaxyBoard(
  environment: GalaxyCapabilityEnvironment | null | undefined,
): boolean {
  return environment?.serverConfig?.environment.capabilities.galaxyBoard === true;
}

export function hasGalaxyBoardCapability(input: {
  readonly environments: ReadonlyArray<GalaxyCapabilityEnvironment>;
  readonly connectedEnvironmentIds: ReadonlyArray<EnvironmentId>;
  readonly primary: GalaxyCapabilityEnvironment | null;
}): boolean {
  if (environmentSupportsGalaxyBoard(input.primary)) return true;
  return input.environments.some(
    (entry) =>
      input.connectedEnvironmentIds.includes(entry.environmentId) &&
      environmentSupportsGalaxyBoard(entry),
  );
}

/**
 * In the GE-first shell, `/` always lands on `/galaxy` instead of falling back to legacy T3 chat
 * drafts.
 */
export function resolveIndexGalaxyLanding(_input: {
  readonly environments: ReadonlyArray<GalaxyCapabilityEnvironment>;
  readonly connectedEnvironmentIds: ReadonlyArray<EnvironmentId>;
  readonly primary: GalaxyCapabilityEnvironment | null;
  readonly expectsPrimary: boolean;
  readonly timedOut: boolean;
}): IndexGalaxyLandingDecision {
  return "galaxy";
}

export function parseGalaxyShellOpenMessage(data: unknown): GalaxyShellOpenMessage | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (record.type !== "sg-shell-open") return null;
  if (record.target !== "chat" && record.target !== "new-chat" && record.target !== "settings") {
    return null;
  }
  return typeof record.open === "boolean"
    ? { type: "sg-shell-open", target: record.target, open: record.open }
    : { type: "sg-shell-open", target: record.target };
}

export function parseGalaxyBoardStatusMessage(data: unknown): GalaxyBoardStatusMessage | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (record.type !== "sg-board-status" || record.status !== "unreachable") return null;
  return typeof record.origin === "string" && record.origin.length > 0
    ? { type: "sg-board-status", status: "unreachable", origin: record.origin }
    : { type: "sg-board-status", status: "unreachable" };
}

export interface GalaxyShellHandlers {
  readonly chatOpen: boolean;
  readonly setChatOpen: (open: boolean) => void;
  readonly openSettings: () => void;
  readonly openNewChat: () => void;
}

/** Dispatches a validated `sg-shell-open` message onto the GE-first shell controls. */
export function applyGalaxyShellOpenMessage(
  message: GalaxyShellOpenMessage,
  handlers: GalaxyShellHandlers,
): void {
  switch (message.target) {
    case "chat":
      handlers.setChatOpen(message.open ?? !handlers.chatOpen);
      break;
    case "new-chat":
      handlers.openNewChat();
      break;
    case "settings":
      handlers.openSettings();
      break;
  }
}

/**
 * Verifies an inbound postMessage came directly from the active Galaxy board iframe and matches
 * the iframe's expected origin (or the current window's origin when the iframe has no explicit src).
 */
export function isTrustedGalaxyFrameEvent(
  event: Pick<MessageEvent, "origin" | "source">,
  iframe: Pick<HTMLIFrameElement, "contentWindow" | "src"> | null,
  currentHref: string,
): boolean {
  if (!iframe || !iframe.contentWindow) return false;
  if (event.source !== iframe.contentWindow) return false;
  const expectedOrigin = resolvePostMessageOrigin(iframe.src, currentHref);
  if (expectedOrigin !== "*") {
    return event.origin === expectedOrigin;
  }
  try {
    const currentOrigin = new URL(currentHref).origin;
    return currentOrigin !== "null" && event.origin === currentOrigin;
  } catch {
    return false;
  }
}
