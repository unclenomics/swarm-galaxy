import * as SecureRandom from "effect/crypto/SecureRandom";
import * as G from "@t3tools/contracts/galaxy";
import * as Clock from "effect/Clock";
import type * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type { galaxyConfig } from "./boardConfig.ts";

const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const Slots = Schema.Record(Schema.String, G.GalaxySlotMode);
const SlotTypes = Schema.Struct({
  desktop: Schema.optional(Slots),
  laptop: Schema.optional(Slots),
  deck: Schema.optional(Slots),
});
const Leases = Schema.Struct({ leases: Schema.Record(Schema.String, G.GalaxyLease) });
const Reviews = Schema.Struct({
  review: Schema.Array(G.GalaxyReview),
  blocks: Schema.Array(G.GalaxyBlocker),
});
const Targets = Schema.Record(
  Schema.String,
  Schema.Struct({
    configs: Schema.optional(Schema.Array(Schema.String)),
    platform: Schema.optional(Schema.String),
  }),
);
const Counter = Schema.Struct({ last: Schema.Int });
const isGalaxyError = Schema.is(G.GalaxyOperationError);
const unavailable = new G.GalaxyOperationError({ reason: "unavailable" });

export const make = Effect.fn("GalaxyFiles.open")(function* (
  config: Config.Success<typeof galaxyConfig>,
) {
  const fs = yield* FileSystem.FileSystem,
    path = yield* Path.Path;
  const file = (name: string) => path.join(config.dataDir, name);
  const queue = config.queueDir || file("film-queue");
  const random = yield* SecureRandom.SecureRandom;
  const lock = yield* Semaphore.make(1);
  const read = <A>(filename: string, schema: Schema.Codec<A, unknown>, fallback: A) =>
    fs.readFileString(filename).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(schema))),
      Effect.catch((e) =>
        e._tag === "PlatformError" && e.reason._tag === "NotFound"
          ? Effect.succeed(fallback)
          : Effect.fail(unavailable),
      ),
    );
  const atomic = Effect.fn("GalaxyFiles.publish")(function* (filename: string, record: unknown) {
    const staging = yield* fs.makeTempFileScoped({
      directory: path.dirname(filename),
      prefix: ".galaxy-",
    });
    yield* fs.writeFileString(staging, yield* encode(record));
    yield* fs.rename(staging, filename);
  }, Effect.scoped);

  const control = Effect.gen(function* () {
    const [types, { leases }, routing, modelTiers] = yield* Effect.all(
      [
        read(file("slot-types.json"), SlotTypes, {}),
        read(config.leases || file("slot-leases.json"), Leases, { leases: {} }),
        read(file("routing-config.json"), G.GalaxyRouting, {}),
        read(file("model-tiers.json"), G.GalaxyModelTiers, { tiers: {} }),
      ],
      { concurrency: 4 },
    );
    const now = (yield* Clock.currentTimeMillis) / 1000;
    const slots = (id: G.GalaxyMachineId) =>
      Array.from({ length: id === "deck" ? 2 : 10 }, (_, i) => {
        const slotId = { desktop: "D", laptop: "L", deck: "SD" }[id] + (i + 1);
        const mode = types[id]?.[String(i + 1)] ?? (i >= 6 ? "off" : i < 3 ? "unity" : "headless");
        return {
          id: slotId,
          mode: id === "deck" && mode !== "off" ? ("headless" as const) : mode,
          leases: Object.values(leases).filter((l) => l.slot_id === slotId && l.expires_at > now),
        };
      });
    return { slots, routing, modelTiers };
  });
  const jobs = Effect.fn("GalaxyFiles.jobs")(function* (state: string) {
    const dir = path.join(queue, state);
    const files = yield* fs.readDirectory(dir).pipe(
      Effect.catchIf(
        (e) => e.reason._tag === "NotFound",
        () => Effect.succeed([] as string[]),
      ),
    );
    const names = files.filter((f) => f.endsWith(".json")).sort();
    const entries = yield* Effect.forEach(
      state === "running" || state === "pending" ? names : names.slice(-32),
      (name) => read(path.join(dir, name), Schema.NullOr(G.GalaxyJob), null),
      { concurrency: 4 },
    );
    return entries.flatMap((job) => (job ? [{ ...job, state }] : []));
  });
  const manifest = read(file("tickets.json"), Reviews, { review: [], blocks: [] });
  const ops = Effect.gen(function* () {
    const { review, blocks } = yield* manifest;
    const entries = yield* Effect.forEach(["running", "pending", "done", "failed"], jobs, {
      concurrency: 2,
    });
    return {
      pending: review.filter((r) => r.status === "pending"),
      blocks: blocks.filter((b) => b.status === "open"),
      jobs: entries.flat(),
    };
  }).pipe(Effect.mapError(() => unavailable));

  const enqueue = Effect.fn("GalaxyHeavyWork.enqueue")(
    function* (input: typeof G.GalaxyEnqueue.Type) {
      if (!config.queueDir || !path.isAbsolute(queue))
        return yield* new G.GalaxyOperationError({ reason: "disabled" });
      const submitted = (yield* Clock.currentTimeMillis) / 1000;
      const { kind, who, sha } = input;
      const common = {
        id: Math.floor(submitted * 1000) + "-" + (yield* random.uuidV4()),
        kind,
        who,
        sha,
        submitted,
        attempts: 0,
        thread: "",
        note: "",
      };
      const dir = path.join(queue, "pending");
      yield* fs.makeDirectory(dir, { recursive: true });
      const pending = [...(yield* jobs("pending")), ...(yield* jobs("running"))];
      if (kind === "film") {
        const scenario = path.basename(input.scenarioPath, ".json");
        if (pending.some((j) => j.sha === sha && j.scenario === scenario))
          return yield* new G.GalaxyOperationError({ reason: "conflict" });
        const job = {
          ...common,
          scenario,
          scenario_path: input.scenarioPath,
          before: input.before,
          label: "FILM - " + scenario,
        };
        yield* atomic(path.join(dir, common.id + ".json"), job);
        return job;
      }
      const { target } = input;
      const spec = (yield* read(file("build-targets.json"), Targets, {}))[target];
      if (!spec) return yield* new G.GalaxyOperationError({ reason: "invalid" });
      if (pending.some((j) => j.sha === sha && j.target === target))
        return yield* new G.GalaxyOperationError({ reason: "conflict" });
      const counter = file("build-counter.json");
      const number = (yield* read(counter, Counter, { last: 0 })).last + 1;
      const version = "v0.0." + number;
      const job = {
        ...common,
        target,
        release: false,
        destination: "",
        machine: "desktop",
        build_no: number,
        config: spec.configs?.[0] ?? "",
        before: "",
        platform: spec.platform ?? "",
        scenario: "build " + target,
        clean: true,
        tests: true,
        asked: submitted,
        version,
        label: "BUILD - " + target,
        build_name: target.toUpperCase() + " " + version + " · " + sha.slice(0, 9),
      };
      yield* atomic(counter, { last: number });
      yield* atomic(path.join(dir, common.id + ".json"), job);
      return job;
    },
    lock.withPermits(1),
    Effect.mapError((e) => (isGalaxyError(e) ? e : unavailable)),
  );
  return { control, ops, enqueue };
});
