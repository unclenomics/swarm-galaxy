import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { resolvePostMessageOrigin } from "../../lib/gamepadNav";

export interface GalaxyCapabilityEnvironment {
  readonly environmentId: EnvironmentId;
  readonly connection: { readonly phase: string };
  readonly serverConfig: {
    readonly environment: {
      readonly capabilities: {
        readonly galaxyNativeBoard?: boolean | undefined;
        readonly galaxyBoard?: boolean | undefined;
      };
    };
  } | null;
}

export type IndexGalaxyLandingDecision = "galaxy" | "wait" | "draft";

export type GalaxyShellOpenTarget = "chat" | "settings" | "threads";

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
  const capabilities = environment?.serverConfig?.environment.capabilities;
  return capabilities?.galaxyNativeBoard === true || capabilities?.galaxyBoard === true;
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
 * Decides whether `/` should land on `/galaxy`, wait for server capabilities, or fall back to
 * the stock T3 draft landing.
 */
export function resolveIndexGalaxyLanding(input: {
  readonly environments: ReadonlyArray<GalaxyCapabilityEnvironment>;
  readonly connectedEnvironmentIds: ReadonlyArray<EnvironmentId>;
  readonly primary: GalaxyCapabilityEnvironment | null;
  readonly expectsPrimary: boolean;
  readonly timedOut: boolean;
}): IndexGalaxyLandingDecision {
  if (hasGalaxyBoardCapability(input)) {
    return "galaxy";
  }
  if (input.timedOut) {
    return "draft";
  }
  if (input.primary === null && input.expectsPrimary) {
    return "wait";
  }
  if (
    input.primary !== null &&
    input.primary.serverConfig === null &&
    (input.primary.connection.phase === "available" ||
      input.primary.connection.phase === "connecting" ||
      input.primary.connection.phase === "connected")
  ) {
    return "wait";
  }
  const anyConnectedAwaitingConfig = input.environments.some(
    (entry) =>
      input.connectedEnvironmentIds.includes(entry.environmentId) && entry.serverConfig === null,
  );
  if (anyConnectedAwaitingConfig) {
    return "wait";
  }
  return "draft";
}

export function parseGalaxyShellOpenMessage(data: unknown): GalaxyShellOpenMessage | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (record.type !== "sg-shell-open") return null;
  if (record.target !== "chat" && record.target !== "settings" && record.target !== "threads") {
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
  readonly sidebar: {
    readonly isMobile: boolean;
    readonly setOpen: (open: boolean) => void;
    readonly setOpenMobile: (open: boolean) => void;
    readonly toggleSidebar: () => void;
  } | null;
  readonly openSettings: () => void;
}

/** Dispatches a validated `sg-shell-open` message onto the native T3 shell controls. */
export function applyGalaxyShellOpenMessage(
  message: GalaxyShellOpenMessage,
  handlers: GalaxyShellHandlers,
): void {
  switch (message.target) {
    case "chat":
      handlers.setChatOpen(message.open ?? !handlers.chatOpen);
      break;
    case "threads":
      if (!handlers.sidebar) break;
      if (typeof message.open === "boolean") {
        if (handlers.sidebar.isMobile) {
          handlers.sidebar.setOpenMobile(message.open);
        } else {
          handlers.sidebar.setOpen(message.open);
        }
      } else {
        handlers.sidebar.toggleSidebar();
      }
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
    return event.origin === new URL(currentHref).origin;
  } catch {
    return false;
  }
}
