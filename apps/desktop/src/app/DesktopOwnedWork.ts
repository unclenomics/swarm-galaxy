import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

interface DesktopOwnedWorkGate {
  readonly start: <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  readonly reserve: Effect.Effect<Option.Option<Effect.Effect<void>>>;
}

/** Serializes the decision to restart with starting work owned by this Electron process. */
export const DesktopOwnedWork = Context.Reference<DesktopOwnedWorkGate>(
  "desktop/DesktopOwnedWork",
  {
    defaultValue: () => ({ start: (work) => work, reserve: Effect.succeedNone }),
  },
);

export const layer = Layer.sync(DesktopOwnedWork, () => {
  let starting = 0;
  let reserved: Deferred.Deferred<void> | undefined;
  return {
    start: Effect.fn("DesktopOwnedWork.start")(function <A, E, R>(work: Effect.Effect<A, E, R>) {
      return Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          while (reserved !== undefined) yield* restore(Deferred.await(reserved));
          starting += 1;
          return yield* restore(work).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                starting -= 1;
              }),
            ),
          );
        }),
      );
    }),
    reserve: Effect.gen(function* () {
      const token = yield* Deferred.make<void>();
      if (starting > 0 || reserved !== undefined) return Option.none();
      reserved = token;
      return Option.some(
        Effect.sync(() => {
          if (reserved !== token) return;
          reserved = undefined;
          Deferred.doneUnsafe(token, Exit.void);
        }),
      );
    }),
  };
});
