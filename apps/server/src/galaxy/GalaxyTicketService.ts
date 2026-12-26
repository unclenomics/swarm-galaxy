import * as G from "@t3tools/contracts/galaxy";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

const missing = new G.GalaxyOperationError({ reason: "missing" });
const conflict = new G.GalaxyOperationError({ reason: "conflict" });
const invalid = new G.GalaxyOperationError({ reason: "invalid" });

const failure = (error: SqlError.SqlError | Schema.SchemaError | G.GalaxyOperationError) =>
  error._tag === "GalaxyOperationError"
    ? error
    : new G.GalaxyOperationError({
        reason: error._tag === "SqlError" && error.isRetryable ? "busy" : "unavailable",
      });

type Ticket = G.GalaxyTicket;
type Snapshot = typeof G.GalaxyTickets.Type;
type Row = Omit<Ticket, "blockers"> & {
  depends: string;
  archived: number;
  release_id: number | null;
};
type Group = { id: string; name: string; game: string; depends: string };
const encodeCard = Schema.encodeEffect(Schema.fromJsonString(G.GalaxyCard));
const ids = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));

const transitions = {
  claim: [["open"], "claimed"],
  unclaim: [["claimed"], "open"],
  done: [["claimed", "review"], "done"],
  park: [["claimed", "open", "waiting"], "parked"],
  drop: [["open", "claimed", "waiting", "review", "parked"], "dropped"],
  back: [["parked", "dropped", "review", "done"], "open"],
  answer: [["waiting"], "open"],
  block: [["claimed", "open", "review", "waiting"], "waiting"],
  review: [["open", "claimed", "review"], "review"],
  approve: [["review"], "done"],
  return: [["review", "done"], "open"],
} satisfies Record<typeof G.GalaxyTransition.Type.action, [string[], Ticket["state"]]>;

const ticketEvents = (snapshots: Stream.Stream<Snapshot, G.GalaxyOperationError>) =>
  snapshots.pipe(
    Stream.mapAccum(
      (): Map<string, string> | undefined => undefined,
      (previous, snapshot) => {
        const current = new Map(snapshot.tickets.map((t) => [t.id, JSON.stringify(t)]));
        const event: typeof G.GalaxyTicketsEvent.Type = {
          ...snapshot,
          kind: previous ? "delta" : "snapshot",
          tickets: previous
            ? snapshot.tickets.filter((t) => current.get(t.id) !== previous.get(t.id))
            : snapshot.tickets,
          removed: previous ? [...previous.keys()].filter((id) => !current.has(id)) : [],
        };
        return [current, [event]] as const;
      },
    ),
  );

export const make = Effect.fn("GalaxyTicketService.open")(function* (root: string) {
  const path = yield* Path.Path;
  const file = yield* path.toFileUrl(path.join(root, "todo", "todo.db"));
  // SQLite's mode=rw also closes the race between an existence check and opening the worker.
  file.searchParams.set("mode", "rw");
  const context = yield* Layer.build(
    NodeSqliteClient.layer({ filename: file.href, writerWorker: true, readerWorker: true }),
  );
  const sql = Context.get(context, SqlClient.SqlClient);
  yield* sql`PRAGMA busy_timeout=5000`;
  yield* sql`PRAGMA journal_mode=WAL`;
  yield* sql`PRAGMA synchronous=NORMAL`;
  yield* sql`PRAGMA foreign_keys=ON`;
  yield* sql`SELECT id,priority FROM tickets LIMIT 0`;

  const write = <A>(
    operation: Effect.Effect<A, SqlError.SqlError | Schema.SchemaError | G.GalaxyOperationError>,
  ) =>
    sql.withTransaction(operation).pipe(
      Effect.retry({
        while: (e) => e._tag === "SqlError" && e.isRetryable,
        schedule: Schedule.exponential("50 millis").pipe(Schedule.jittered),
        times: 4,
      }),
      Effect.mapError(failure),
    );
  const read = <A>(
    operation: Effect.Effect<A, SqlError.SqlError | Schema.SchemaError | G.GalaxyOperationError>,
  ) => NodeSqliteClient.readOnly(sql.withTransaction(operation)).pipe(Effect.mapError(failure));

  const sprints = Effect.gen(function* () {
    const rows = yield* sql<{
      id: number;
      name: string;
      state: string;
    }>`SELECT id,name,state FROM sprints WHERE state!='closed' ORDER BY state!='active',id`;
    const items = yield* sql<{
      sprint: number;
      item: string;
    }>`SELECT sprint,item FROM sprint_items ORDER BY sprint,pos`;
    return rows.map((row) => ({
      ...row,
      items: items.filter((i) => i.sprint === row.id).map((i) => i.item),
    }));
  });

  const catalog = Effect.gen(function* () {
    const groups = yield* sql<Group>`SELECT id,name,game,depends FROM groups ORDER BY id`;
    const rows =
      yield* sql<Row>`SELECT t.id,t.game,t.grp,t.title,t.state,t.owner,t.question,t.sha,t.updated,
    coalesce(nullif(t.priority,0),nullif(g.priority,0),3) AS priority,t.depends,t.archived,t.release_id
    FROM tickets t LEFT JOIN groups g ON g.id=t.grp ORDER BY t.id`;
    const done = new Map<string, boolean>();
    const dependencies = new Map<string, readonly string[]>();
    for (const group of groups) dependencies.set(group.id, yield* ids(group.depends));
    for (const t of rows) {
      const finished = t.state === "done" || t.state === "dropped";
      if (t.grp) done.set(t.grp, finished && (done.get(t.grp) ?? true));
    }
    for (const t of rows) done.set(t.id, t.state === "done" || t.state === "dropped");
    const tickets: Ticket[] = [];
    for (const { depends, archived, release_id: _, ...row } of rows) {
      if (archived) continue;
      const deps = new Set([...(yield* ids(depends)), ...(dependencies.get(row.grp) ?? [])]);
      tickets.push({ ...row, blockers: [...deps].filter((id) => !done.get(id)) });
    }
    return { groups: groups.map(({ id, name, game }) => ({ id, name, game })), tickets };
  });

  const snapshot = read(
    Effect.gen(function* () {
      const claims = yield* sql<
        Snapshot["claims"][number]
      >`SELECT ticket,owner,thread,slot,machine,at FROM claims ORDER BY ticket`;
      return { ...(yield* catalog), sprints: yield* sprints, claims };
    }),
  );
  // data_version covers independent CLI connections. total_changes covers this writer.
  const revision = sql<{ data_version: number }>`PRAGMA data_version`.pipe(
    Effect.flatMap(([version]) =>
      sql<{ n: number }>`SELECT total_changes() AS n`.pipe(
        Effect.map(([row]) => [version?.data_version, row?.n] as const),
      ),
    ),
    Effect.mapError(failure),
  );
  const live = yield* Stream.fromEffectSchedule(revision, Schedule.spaced("500 millis")).pipe(
    Stream.changesWith(([v, n], [v2, n2]) => v === v2 && n === n2),
    Stream.mapEffect(() => snapshot),
    Stream.share({ capacity: 1, strategy: "sliding", replay: 1 }),
  );

  const get = Effect.fn("GalaxyTicketService.get")(function* ({
    id,
  }: typeof G.GalaxyTicketId.Type) {
    const [group] = yield* sql<{
      id: string;
      name: string;
      body: string;
    }>`SELECT id,name,body FROM groups WHERE id=${id} COLLATE NOCASE`;
    const { tickets } = yield* catalog;
    if (group)
      return { kind: "group" as const, group, tickets: tickets.filter((t) => t.grp === group.id) };
    const [row] = yield* sql<
      Omit<Extract<typeof G.GalaxyTicketDetail.Type, { kind: "ticket" }>["ticket"], "blockers">
    >`
     SELECT t.id,t.game,t.grp,t.title,t.body,t.done_when,t.state,t.owner,t.question,t.sha,t.updated,t.note,t.clip,
     coalesce(nullif(t.priority,0),nullif(g.priority,0),3) AS priority FROM tickets t LEFT JOIN groups g ON g.id=t.grp
     WHERE t.id=${id} COLLATE NOCASE`;
    if (!row) return yield* missing;
    const hasBugs = yield* sql`SELECT 1 FROM sqlite_master WHERE type='table' AND name='bugs'`;
    const bugs = hasBugs.length
      ? yield* sql<{
          label: string;
        }>`SELECT 'BUG-'||id||' '||sev||' '||title AS label FROM bugs WHERE ticket=${row.id} AND state='open' ORDER BY sev,id`
      : [];
    return {
      kind: "ticket" as const,
      ticket: { ...row, blockers: tickets.find((t) => t.id === row.id)?.blockers ?? [] },
      bugs: bugs.map((b) => b.label),
    };
  }, read);

  const ready = Effect.fn("GalaxyTicketService.ready")(function* ({
    game,
  }: typeof G.GalaxyReady.Type) {
    const { tickets } = yield* catalog;
    const order = (yield* sprints).filter((s) => s.state === "active").flatMap((s) => s.items);
    const ranks = new Map(order.map((id, i) => [id.toUpperCase(), i]));
    const rank = (t: Ticket) =>
      ranks.get(t.id.toUpperCase()) ?? ranks.get(t.grp.toUpperCase()) ?? order.length;
    return {
      tickets: tickets
        .filter((t) => t.game === game && t.state === "open" && !t.blockers.length)
        .sort((a, b) => rank(a) - rank(b) || a.priority - b.priority),
    };
  }, read);
  const log = (id: string, action: string, who: string, text: string) =>
    sql`INSERT INTO events(ticket,at,action,who,text) VALUES(${id},strftime('%Y-%m-%dT%H:%M:%S','now','localtime'),${action},${who},${text})`;
  const create = Effect.fn("GalaxyTicketService.create")(function* (
    input: typeof G.GalaxyCreate.Type,
  ) {
    const id = input.id.toUpperCase(),
      who = input.who || "worker";
    if (
      (yield* sql`SELECT id FROM tickets WHERE id=${id} COLLATE NOCASE UNION ALL SELECT id FROM groups WHERE id=${id} COLLATE NOCASE`)
        .length
    )
      return yield* conflict;
    yield* sql`INSERT INTO tickets(id,game,grp,title,body,done_when,priority,priority_by,created,updated)
    VALUES(${id},${input.game},${id.includes(".") ? id.split(".")[0] : ""},${input.title},${input.body ?? ""},${input.done_when ?? ""},${input.priority ?? 0},${input.priority ? who : ""},strftime('%Y-%m-%dT%H:%M:%S','now','localtime'),strftime('%Y-%m-%dT%H:%M:%S','now','localtime'))`;
    yield* log(id, "add", who, "");
    return { id };
  }, write);
  const priority = Effect.fn("GalaxyTicketService.priority")(function* (
    input: typeof G.GalaxySetPriority.Type,
  ) {
    const who = input.who || "worker";
    const [item] = yield* sql<{
      id: string;
      priority_by: string;
      is_group: number;
    }>`SELECT id,priority_by,1 AS is_group FROM groups WHERE id=${input.id} COLLATE NOCASE UNION ALL SELECT id,priority_by,0 FROM tickets WHERE id=${input.id} COLLATE NOCASE`;
    if (!item) return yield* missing;
    if (item.priority_by === "Brendan" && who !== "Brendan") return yield* conflict;
    const table = item.is_group ? "groups" : "tickets";
    yield* sql`UPDATE ${sql(table)} SET priority=${input.priority},priority_by=${input.priority ? who : ""} WHERE id=${item.id}`;
    yield* log(item.id, "priority", who, String(input.priority));
    return { id: item.id };
  }, write);
  const transition = Effect.fn("GalaxyTicketService.transition")(function* (
    input: typeof G.GalaxyTransition.Type,
  ) {
    const { action } = input,
      text = input.text?.trim() ?? "",
      note = input.note?.trim() ?? "";
    const [row] =
      yield* sql<Row>`SELECT id,state,owner,release_id,sha FROM tickets WHERE id=${input.id} COLLATE NOCASE`;
    if (!row) return yield* missing;
    const { id } = row;
    const [allowed, next] = transitions[action];
    if (!allowed.some((state) => state === row.state) || row.release_id !== null)
      return yield* conflict;
    if (["done", "block", "answer"].includes(action) && !text) return yield* invalid;
    if (
      action === "claim" &&
      (yield* catalog).tickets.find((t) => t.id === id)?.blockers.length !== 0
    )
      return yield* new G.GalaxyOperationError({ reason: "blocked" });
    const who = (action === "claim" ? text : "") || input.who || "worker";
    const owner = action === "claim" ? who : next === "done" || next === "review" ? row.owner : "";
    const changes =
      yield* sql`UPDATE tickets SET state=${next},owner=${owner},question=${next === "waiting" ? text : ""},
     archived=${next === "done" ? 1 : 0},updated=strftime('%Y-%m-%dT%H:%M:%S','now','localtime'),
     sha=${action === "done" || action === "review" ? text : row.sha},
     note=coalesce(${action === "done" || action === "review" ? note : null},note),
     clip=coalesce(${action === "review" ? (input.card?.clips?.[0] ?? input.clip ?? "") : null},clip)
     WHERE id=${id} AND state=${row.state} RETURNING id`;
    if (!changes.length) return yield* conflict;
    if (next !== "claimed") yield* sql`DELETE FROM claims WHERE ticket=${id}`;
    yield* log(id, next, who, note || text);
    if (next === "review" || next === "waiting") {
      yield* sql`INSERT INTO events(ticket,at,action,who,text) SELECT id,updated,'galaxy.card',${who},${yield* encodeCard(input.card ?? {})} FROM tickets WHERE id=${id}`;
    }
    return { id };
  }, write);
  const sprint = Effect.fn("GalaxyTicketService.sprint")(function* (
    input: typeof G.GalaxySprintMutation.Type,
  ) {
    const { action, sprintId } = input,
      item = input.itemId?.toUpperCase();
    const all = yield* sprints;
    if (action === "new") {
      yield* sql`INSERT INTO sprints(name,state,created) VALUES(${input.name?.trim() || "Sprint " + (all.length + 1)},${all.some((s) => s.state === "active") ? "planned" : "active"},strftime('%Y-%m-%dT%H:%M:%S','now','localtime'))`;
    } else if (action === "remove" && item) {
      yield* sql`DELETE FROM sprint_items WHERE item=${item}`;
    } else {
      const target = all.find((s) => s.id === sprintId);
      if (!target) return yield* invalid;
      if (action === "add" || action === "reorder") {
        if (
          !item ||
          !(yield* sql`SELECT id FROM tickets WHERE id=${item} COLLATE NOCASE UNION ALL SELECT id FROM groups WHERE id=${item} COLLATE NOCASE`)
            .length
        )
          return yield* missing;
        const items = target.items.filter((i) => i !== item);
        const pos = items.indexOf(input.beforeItemId?.toUpperCase() ?? "");
        items.splice(pos < 0 ? items.length : pos, 0, item);
        for (const [index, id] of items.entries())
          yield* sql`INSERT INTO sprint_items(item,sprint,pos) VALUES(${id},${target.id},${index}) ON CONFLICT(item) DO UPDATE SET sprint=excluded.sprint,pos=excluded.pos`;
      } else {
        if (action === "remove") return yield* invalid;
        if (action === "close") yield* sql`DELETE FROM sprint_items WHERE sprint=${target.id}`;
        yield* sql`UPDATE sprints SET state=${action === "close" ? "closed" : action === "start" ? "active" : "planned"} WHERE id=${target.id}`;
      }
    }
    return yield* sprints;
  }, write);
  const reviews = (legacyIds: readonly string[]) =>
    read(sql<{
      id: string;
      state: string;
      question: string;
      note: string;
      clip: string;
      sha: string;
      ts: number;
      card: string | null;
    }>`
   WITH latest AS (SELECT ticket,max(id) AS event FROM events WHERE action='galaxy.card' GROUP BY ticket)
   SELECT t.id,t.state,t.question,t.note,t.clip,t.sha,coalesce(unixepoch(t.updated,'utc'),0) AS ts,e.text AS card
   FROM tickets t LEFT JOIN latest l ON l.ticket=t.id
   LEFT JOIN events e ON e.id=l.event AND e.at=t.updated
   WHERE t.state IN ('review','waiting') OR t.id IN (SELECT value FROM json_each(${JSON.stringify(legacyIds)}))`);
  return { reviews, tickets: ticketEvents(live), get, ready, create, priority, transition, sprint };
});
