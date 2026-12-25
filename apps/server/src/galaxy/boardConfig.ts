import { isPrivateNetworkHost, isWildcardHost } from "@t3tools/shared/hostClassification";
import * as Config from "effect/Config";

const DEFAULT_BOARD_URL = "http://127.0.0.1:8766";

/**
 * Resolves the configured Swarm Galaxy board origin.
 * Allows loopback (including custom ports) and private LAN / tailnet origins over http(s)
 * while rejecting public internet hosts, wildcard bind addresses, and non-web protocols.
 */
export const resolveBoardOrigin = (configured: string): string | undefined => {
  const trimmed = configured.trim();
  if (!URL.canParse(trimmed)) return undefined;
  const url = new URL(trimmed);
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  if (isWildcardHost(url.hostname)) return undefined;
  return isPrivateNetworkHost(url.hostname) ? url.origin : undefined;
};

/** The board this server serves; undefined when it is turned off. */
export const galaxyBoardOrigin = Config.String("SWARM_GALAXY_BOARD_URL").pipe(
  Config.withDefault(DEFAULT_BOARD_URL),
  Config.map(resolveBoardOrigin),
);
