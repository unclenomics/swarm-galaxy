import * as G from "@t3tools/contracts/galaxy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as GalaxyNode from "./GalaxyNode.ts";
import { galaxyConfig } from "./boardConfig.ts";
import * as GalaxyFiles from "./GalaxyFiles.ts";
import * as GalaxyPeerBridge from "./GalaxyPeerBridge.ts";
import * as GalaxyTicketService from "./GalaxyTicketService.ts";

type Result<A> = Effect.Effect<A, G.GalaxyOperationError>;
type Live<A> = Stream.Stream<A, G.GalaxyOperationError>;
type Id = typeof G.GalaxyTicketId.Type;
export class GalaxyBoard extends Context.Service<
  GalaxyBoard,
  {
    readonly nodeStatus: Result<typeof G.GalaxyNodeStatus.Type>;
    readonly controlRoom: Live<typeof G.GalaxyControlRoom.Type>;
    readonly tickets: Live<typeof G.GalaxyTicketsEvent.Type>;
    readonly ops: Live<typeof G.GalaxyOps.Type>;
    readonly get: (input: Id) => Result<typeof G.GalaxyTicketDetail.Type>;
    readonly ready: (
      input: typeof G.GalaxyReady.Type,
    ) => Result<{ tickets: ReadonlyArray<G.GalaxyTicket> }>;
    readonly create: (input: typeof G.GalaxyCreate.Type) => Result<Id>;
    readonly transition: (input: typeof G.GalaxyTransition.Type) => Result<Id>;
    readonly priority: (input: typeof G.GalaxySetPriority.Type) => Result<Id>;
    readonly sprint: (
      input: typeof G.GalaxySprintMutation.Type,
    ) => Result<ReadonlyArray<typeof G.GalaxySprint.Type>>;
    readonly enqueue: (input: typeof G.GalaxyEnqueue.Type) => Result<typeof G.GalaxyJob.Type>;
    readonly cli: (
      input: typeof GalaxyPeerBridge.CliRequest.Type,
      peer: boolean,
    ) => Result<typeof GalaxyPeerBridge.CliResponse.Type>;
    readonly clip: (task: string, index: number) => Result<string>;
  }
>()("t3/galaxy/GalaxyBoard") {}

const decodeCard = Schema.decodeEffect(Schema.fromJsonString(G.GalaxyCard));
const isGalaxyError = Schema.is(G.GalaxyOperationError);
const unavailable = new G.GalaxyOperationError({ reason: "unavailable" });
const disabled = new G.GalaxyOperationError({ reason: "disabled" });
const refuse = () => Effect.fail(disabled);
const off = GalaxyBoard.of({
  nodeStatus: refuse(),
  controlRoom: Stream.fail(disabled),
  tickets: Stream.fail(disabled),
  ops: Stream.fail(disabled),
  get: refuse,
  ready: refuse,
  create: refuse,
  transition: refuse,
  priority: refuse,
  sprint: refuse,
  enqueue: refuse,
  cli: refuse,
  clip: refuse,
});

const shared = <A>(sample: Result<A>, millis: number) =>
  Stream.fromEffectSchedule(sample, Schedule.spaced(millis)).pipe(
    Stream.changesWith((a, b) => JSON.stringify(a) === JSON.stringify(b)),
    Stream.share({ capacity: 1, strategy: "sliding", replay: 1 }),
  );

const make = Effect.gen(function* () {
  const config = yield* galaxyConfig;
  if (config.role !== "authority" && config.role !== "worker") return off;
  const path = yield* Path.Path,
    fs = yield* FileSystem.FileSystem;
  const peers = yield* GalaxyPeerBridge.make;
  const nodeStatus = (yield* GalaxyNode.GalaxyNode).status;
  if (config.role === "worker")
    return GalaxyBoard.of({
      ...off,
      nodeStatus,
      cli: Effect.fn("GalaxyBoard.forwardCli")((input, peer) =>
        peer ? refuse() : peers.forward(config.authority, input),
      ),
    });
  if (!path.isAbsolute(config.dataDir)) return off;
  const store = yield* GalaxyTicketService.make(config.dataDir).pipe(Effect.option);
  if (store._tag === "None") {
    yield* Effect.logWarning("Galaxy authority cannot open the configured todo database.");
    return off;
  }
  const tickets = store.value;
  const files = yield* GalaxyFiles.make(config);
  const controlRoom = yield* shared(
    Effect.gen(function* () {
      const [{ slots, routing, modelTiers }, desktop, laptop, deck] = yield* Effect.all(
        [files.control, nodeStatus, peers.status(config.laptop), peers.status(config.deck)],
        { concurrency: 4 },
      );
      const nodes = { desktop, laptop, deck };
      return {
        routing,
        modelTiers,
        machines: G.GalaxyMachineId.literals.map((id) => {
          const node = nodes[id];
          return { id, online: node !== null, node, slots: slots(id) };
        }),
      };
    }),
    5000,
  );
  const operations = Effect.gen(function* () {
    const legacy = yield* files.ops;
    const rows = yield* tickets.reviews([
      ...legacy.pending.map((r) => r.task),
      ...legacy.blocks.map((b) => b.task),
    ]);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const pending = legacy.pending.filter((r) => {
      const row = byId.get(r.task);
      return !row || (row.state === "review" && !row.card) || row.ts < Math.floor(r.ts);
    });
    const blocks = legacy.blocks.filter(
      (b) =>
        !byId.has(b.task) || (byId.get(b.task)?.state === "waiting" && !byId.get(b.task)?.card),
    );
    for (const row of rows) {
      const card = row.card
        ? yield* decodeCard(row.card).pipe(Effect.mapError(() => unavailable))
        : undefined;
      if (row.state === "review" && !pending.some((r) => r.task === row.id))
        pending.push({
          task: row.id,
          summary: row.note,
          clips: card?.clips ?? (row.clip ? [row.clip] : []),
          look: card?.look,
          live: card?.live,
          change: card?.change,
          thread: card?.thread,
          status: "pending",
          ts: row.ts,
          sha: row.sha,
        });
      if (row.state === "waiting" && !blocks.some((b) => b.task === row.id))
        blocks.push({
          id: "AGT-" + row.id,
          task: row.id,
          ask: row.question,
          options: card?.options ?? [],
          wait_options: card?.waitOptions,
          thread: card?.thread,
          status: "open",
        });
    }
    return { ...legacy, pending, blocks };
  });
  const ops = yield* shared(operations, 3000);
  const clip = Effect.fn("GalaxyBoard.clip")(
    function* (task: string, index: number) {
      if (!path.isAbsolute(config.media)) return yield* disabled;
      const name = (yield* operations).pending.find((r) => r.task === task)?.clips[index];
      if (!name || !Number.isSafeInteger(index) || index < 0)
        return yield* new G.GalaxyOperationError({ reason: "missing" });
      const root = yield* fs.realPath(config.media);
      const candidate = path.resolve(root, name);
      const inside = (p: string) => {
        const relative = path.relative(root, p);
        return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
      };
      if (!inside(candidate) || !/\.(mp4|webm|png|jpe?g)$/i.test(candidate)) return yield* disabled;
      const real = yield* fs.realPath(candidate);
      if (!inside(real)) return yield* disabled;
      return real;
    },
    Effect.mapError((error) => (isGalaxyError(error) ? error : unavailable)),
  );
  return GalaxyBoard.of({
    ...tickets,
    nodeStatus,
    controlRoom,
    ops,
    enqueue: files.enqueue,
    clip,
    cli: Effect.fn("GalaxyBoard.cli")(
      (
        request: typeof GalaxyPeerBridge.CliRequest.Type,
      ): Result<typeof GalaxyPeerBridge.CliResponse.Type> => {
        switch (request.method) {
          case "tickets-status":
            return operations.pipe(
              Effect.map(({ pending, blocks }) => ({ review: pending, blocks })),
            );
          case "tickets-submit": {
            const item = request.input;
            return tickets.transition(
              item.cmd === "block"
                ? {
                    id: item.task,
                    action: "block",
                    text: item.ask,
                    who: item.thread,
                    card: {
                      options: item.option,
                      waitOptions: item.wait_option,
                      thread: item.thread,
                    },
                  }
                : {
                    id: item.task,
                    action: "review",
                    text: item.sha,
                    note: item.summary || item.change,
                    who: item.thread,
                    card: {
                      clips: item.clip,
                      look: item.look,
                      change: item.change,
                      live: item.live,
                      thread: item.thread,
                    },
                  },
            );
          }
          case "todo-show":
            return tickets.get(request.input);
          case "todo-ready":
            return tickets.ready(request.input);
          case "todo-add":
            return tickets.create(request.input);
          case "todo-act":
            return tickets.transition(request.input);
          case "todo-priority":
            return tickets.priority(request.input);
        }
      },
    ),
  });
});
export const layer = Layer.effect(GalaxyBoard, make);
