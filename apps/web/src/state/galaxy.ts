import { createGalaxyEnvironmentAtoms } from "@t3tools/client-runtime/state/galaxy";
import { useAtomValue } from "@effect/atom-react";
import { resolveDeviceHubAccess } from "@t3tools/client-runtime/state/deviceHubAccess";
import { withDeviceHubQuery } from "@t3tools/client-runtime/state/deviceHubAccess";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { GALAXY_BOARD_ROUTE_PREFIX } from "@t3tools/shared/devProxy";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSession } from "./session";

/** The product's name for the board view; it stays English in every language. */
export const GALAXY_VIEW_NAME = "Galaxy";

// A frame cannot send authorization headers. The device hub's recipe (the cookie, or a media
// ticket in the address) opens any page the server serves.
const boardAccessAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime
    .atom((get) => {
      const prepared = Option.getOrNull(
        get(environmentSession.preparedConnectionValueAtom(environmentId)),
      );
      if (prepared === null) return Effect.never;
      return resolveDeviceHubAccess({ prepared, hubBasePath: `${GALAXY_BOARD_ROUTE_PREFIX}/` });
    })
    .pipe(Atom.withLabel(`galaxy-board-access:${environmentId}`)),
);

export type GalaxyBoardAddress =
  | { readonly status: "loading" }
  | { readonly status: "failed" }
  | { readonly status: "ready"; readonly url: string };

/** Ensures the embedded Galaxy board receives `embed=t3` while preserving existing query params. */
export function withGalaxyEmbedQuery(url: string): string {
  const isAbsolute = /^https?:\/\//i.test(url);
  try {
    const parsed = new URL(url, "http://t3.local");
    if (!parsed.searchParams.has("embed")) {
      parsed.searchParams.set("embed", "t3");
    }
    return isAbsolute ? parsed.toString() : `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    const separator = url.includes("?") ? "&" : "?";
    return `${url}${separator}embed=t3`;
  }
}

/** Where to load the board of `environmentId` from. Waits out a refresh, whose old ticket is stale. */
export function useGalaxyBoardAddress(environmentId: EnvironmentId): GalaxyBoardAddress {
  const result = useAtomValue(boardAccessAtom(environmentId));
  if (result.waiting) return { status: "loading" };
  if (AsyncResult.isSuccess(result)) {
    return {
      status: "ready",
      url: withGalaxyEmbedQuery(withDeviceHubQuery(result.value.httpBase, result.value)),
    };
  }
  return { status: AsyncResult.isFailure(result) ? "failed" : "loading" };
}

export function refreshGalaxyBoardAddress(environmentId: EnvironmentId): void {
  appAtomRegistry.refresh(boardAccessAtom(environmentId));
}

export const galaxyAtoms = createGalaxyEnvironmentAtoms(connectionAtomRuntime);

const reviewAccessAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime.atom((get) => {
    const prepared = Option.getOrNull(
      get(environmentSession.preparedConnectionValueAtom(environmentId)),
    );
    if (prepared === null) return Effect.never;
    return resolveDeviceHubAccess({ prepared, hubBasePath: "/api/galaxy/media/review-clip" });
  }),
);

export function useGalaxyReviewAccess(environmentId: EnvironmentId) {
  return useAtomValue(reviewAccessAtom(environmentId));
}
