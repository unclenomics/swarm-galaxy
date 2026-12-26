import type { GalaxyTickets } from "@t3tools/contracts/galaxy";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type * as Atom from "effect/reactivity/Atom";
import * as Stream from "effect/Stream";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createGalaxyEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    tickets: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      tag: WS_METHODS.galaxySubscribeTickets,
      label: "galaxy:tickets",
      idleTtlMs: 0,
      transform: (stream) =>
        stream.pipe(
          Stream.mapAccum(
            (): typeof GalaxyTickets.Type => ({ tickets: [], groups: [], claims: [], sprints: [] }),
            (previous, event) => {
              const byId = new Map(
                (event.kind === "snapshot" ? [] : previous.tickets).map((t) => [t.id, t]),
              );
              for (const id of event.removed) byId.delete(id);
              for (const ticket of event.tickets) byId.set(ticket.id, ticket);
              const next = {
                tickets: [...byId.values()],
                groups: event.groups,
                claims: event.claims,
                sprints: event.sprints,
              };
              return [next, [next]] as const;
            },
          ),
        ),
    }),
    controlRoom: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      tag: WS_METHODS.galaxySubscribeControlRoom,
      label: "galaxy:controlRoom",
      idleTtlMs: 0,
    }),
    ops: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      tag: WS_METHODS.galaxySubscribeOps,
      label: "galaxy:ops",
      idleTtlMs: 0,
    }),
    get: createEnvironmentRpcQueryAtomFamily(runtime, {
      tag: WS_METHODS.galaxyTicketsGet,
      label: "galaxy:get",
    }),
    ready: createEnvironmentRpcQueryAtomFamily(runtime, {
      tag: WS_METHODS.galaxyTicketsReady,
      label: "galaxy:ready",
    }),
    create: createEnvironmentRpcCommand(runtime, {
      tag: WS_METHODS.galaxyTicketsCreate,
      label: "galaxy:create",
    }),
    priority: createEnvironmentRpcCommand(runtime, {
      tag: WS_METHODS.galaxyTicketsSetPriority,
      label: "galaxy:priority",
    }),
    transition: createEnvironmentRpcCommand(runtime, {
      tag: WS_METHODS.galaxyTicketsTransition,
      label: "galaxy:transition",
    }),
    sprint: createEnvironmentRpcCommand(runtime, {
      tag: WS_METHODS.galaxySprintsMutate,
      label: "galaxy:sprint",
    }),
    enqueue: createEnvironmentRpcCommand(runtime, {
      tag: WS_METHODS.galaxyHeavyWorkEnqueue,
      label: "galaxy:enqueue",
    }),
  };
}
