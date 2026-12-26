import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as GalaxyTicketService from "./GalaxyTicketService.ts";

import { fixture } from "./GalaxyBoard.testkit.ts";
it.live("never initializes an absent authority board", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem,
      path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped();
    yield* fs.makeDirectory(path.join(root, "todo"));
    yield* Effect.flip(GalaxyTicketService.make(root));
    expect(yield* fs.exists(path.join(root, "todo", "todo.db"))).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
it.live("locks claims against a second writer and keeps sprint order and group gates", () =>
  Effect.gen(function* () {
    const { service, sql, root } = yield* fixture;
    yield* service.sprint({ action: "new", name: "Sprint" });
    yield* service.sprint({ action: "add", itemId: "GE-B", sprintId: 1 });
    expect((yield* service.ready({ game: "ge" })).tickets.map((t) => t.id)).toEqual([
      "GE-B",
      "GE-A",
    ]);
    yield* sql`INSERT INTO groups(id,name,depends) VALUES('GE','group','["GE-A"]')`;
    yield* sql`UPDATE tickets SET grp='GE' WHERE id='GE-B'`;
    expect((yield* Effect.flip(service.transition({ id: "GE-B", action: "claim" }))).reason).toBe(
      "blocked",
    );
    const other = yield* GalaxyTicketService.make(root);
    const outcomes = yield* Effect.forEach(
      [service, other],
      (s, i) => Effect.result(s.transition({ id: "GE-A", action: "claim", text: "owner" + i })),
      { concurrency: 2 },
    );
    expect(outcomes.filter((o) => o._tag === "Success")).toHaveLength(1);
    expect(yield* sql`SELECT action FROM events WHERE action='claimed'`).toHaveLength(1);
    yield* other.transition({ id: "GE-A", action: "done", text: "abc123" });
    expect((yield* service.ready({ game: "ge" })).tickets.map((t) => t.id)).toEqual(["GE-B"]);
    expect(yield* service.get({ id: "ge-a" })).toMatchObject({
      ticket: { state: "done", sha: "abc123" },
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
it.live("streams deltas after external WAL commits and removes archived tickets", () =>
  Effect.gen(function* () {
    const { service, sql } = yield* fixture;
    const items = yield* service.tickets.pipe(
      Stream.take(3),
      Stream.tap((event) =>
        Effect.gen(function* () {
          if (event.kind === "snapshot")
            yield* sql`UPDATE tickets SET title='from CLI' WHERE id='GE-A'`;
          else if (!event.removed.length) yield* sql`UPDATE tickets SET archived=1 WHERE id='GE-A'`;
        }),
      ),
      Stream.runCollect,
    );
    expect(items[1]?.tickets).toMatchObject([{ id: "GE-A", title: "from CLI" }]);
    expect(items[2]?.removed).toEqual(["GE-A"]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
