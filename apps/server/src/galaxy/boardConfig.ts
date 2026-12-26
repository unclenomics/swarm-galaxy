import { isPrivateNetworkHost } from "@t3tools/shared/hostClassification";
import * as Config from "effect/Config";

const DEFAULT_BOARD_URL = "http://127.0.0.1:8766";

/**
 * Resolves the configured Swarm Galaxy board origin.
 * Allows loopback (including custom ports) and private LAN / tailnet origins over http(s)
 * while rejecting public internet hosts and non-web protocols.
 */
export const resolveBoardOrigin = (configured: string): string | undefined => {
  const trimmed = configured.trim();
  if (!URL.canParse(trimmed)) return undefined;
  const url = new URL(trimmed);
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  return isPrivateNetworkHost(url.hostname) ? url.origin : undefined;
};

/** The board this server serves; undefined when it is turned off. */
export const galaxyBoardOrigin = Config.all({
  legacy: Config.String("SWARM_GALAXY_LEGACY_IFRAME").pipe(Config.withDefault("0")),
  url: Config.String("SWARM_GALAXY_BOARD_URL").pipe(Config.withDefault(DEFAULT_BOARD_URL)),
}).pipe(Config.map(({ legacy, url }) => (legacy === "1" ? resolveBoardOrigin(url) : undefined)));

const setting = (name: string) => Config.String(name).pipe(Config.withDefault(""));
export const galaxyConfig = Config.all({
  role: setting("SWARM_GALAXY_BOARD_ROLE"),
  dataDir: setting("SWARM_GALAXY_DATA_DIR"),
  queueDir: setting("FILM_QUEUE_DIR"),
  leases: setting("SWARM_GALAXY_LEASES"),
  media: setting("SWARM_GALAXY_MEDIA_DIR"),
  authority: setting("SWARM_GALAXY_AUTHORITY_ENV_ID"),
  laptop: setting("SWARM_GALAXY_LAPTOP_ENV_ID"),
  deck: setting("SWARM_GALAXY_DECK_ENV_ID"),
});
