import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../hooks/useLocalStorage";

const GalaxyViewState = Schema.Struct({
  /** Null follows the primary environment. */
  environmentId: Schema.NullOr(Schema.String),
  /** Null follows the screen size: open on wide screens, collapsed on small ones. */
  chatOpen: Schema.NullOr(Schema.Boolean),
  /** Null follows the last thread you had open. */
  chatThreadKey: Schema.NullOr(Schema.String),
});

const INITIAL: typeof GalaxyViewState.Type = {
  environmentId: null,
  chatOpen: null,
  chatThreadKey: null,
};

export function useGalaxyViewState() {
  const [state, setState] = useLocalStorage("swarm-galaxy:view", INITIAL, GalaxyViewState);
  return [
    state,
    (change: Partial<typeof GalaxyViewState.Type>) =>
      setState((current) => ({ ...current, ...change })),
  ] as const;
}
