import { isLoopbackHost } from "@t3tools/shared/preview";
import * as Config from "effect/Config";

const DEFAULT_BOARD_URL = "http://127.0.0.1:8766";

/** The board has no sign-in, so it is only ever reached on this computer. */
export const resolveBoardOrigin = (configured: string): string | undefined => {
  if (!URL.canParse(configured)) return undefined;
  const url = new URL(configured);
  return url.protocol === "http:" && isLoopbackHost(url.hostname) ? url.origin : undefined;
};

/** The board this server serves; undefined when it is turned off. */
export const galaxyBoardOrigin = Config.String("SWARM_GALAXY_BOARD_URL").pipe(
  Config.withDefault(DEFAULT_BOARD_URL),
  Config.map(resolveBoardOrigin),
);
