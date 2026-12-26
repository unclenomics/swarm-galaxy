import * as Schema from "effect/Schema";
import { EnvironmentId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { HostResourcesSnapshot } from "./resourceTelemetry.ts";
import { ServerProviderUsageWindow } from "./providerUsageLimits.ts";

export class GalaxyOperationError extends Schema.TaggedError<GalaxyOperationError>()(
  "GalaxyOperationError",
  {
    reason: Schema.Literals([
      "disabled",
      "unavailable",
      "invalid",
      "missing",
      "blocked",
      "conflict",
      "busy",
    ]),
  },
) {}

export const GalaxyMachineId = Schema.Literals(["desktop", "laptop", "deck"]);
export type GalaxyMachineId = typeof GalaxyMachineId.Type;
export const GalaxySlotMode = Schema.Literals(["unity", "headless", "both", "off"]);
export const GalaxyWorker = Schema.Struct({
  threadId: Schema.String,
  title: Schema.String,
  model: Schema.String,
  status: Schema.String,
  source: Schema.Literals(["t3", "claude-desktop", "external"]),
});
export const GalaxyNodeStatus = Schema.Struct({
  environmentId: EnvironmentId,
  resources: HostResourcesSnapshot,
  workers: Schema.Array(GalaxyWorker),
  providers: Schema.Array(
    Schema.Struct({
      instanceId: Schema.String,
      driver: Schema.String,
      status: Schema.String,
      enabled: Schema.Boolean,
      checkedAt: Schema.String,
      quotaCheckedAt: Schema.optional(Schema.String),
      unavailable: Schema.optional(Schema.String),
      windows: Schema.Array(ServerProviderUsageWindow),
    }),
  ),
});
export const GalaxyLease = Schema.Struct({
  slot_id: Schema.String,
  task_id: Schema.String,
  thread_id: Schema.String,
  owner: Schema.String,
  reserved_at: Schema.Number,
  expires_at: Schema.Number,
});
const RoutingModel = Schema.Struct({
  provider: Schema.String,
  model: Schema.String,
  effort: Schema.optional(Schema.String),
});
export const GalaxyModelTiers = Schema.Struct({
  tiers: Schema.Record(Schema.String, Schema.Array(RoutingModel)),
  tasks: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
const RoutingProvider = Schema.Struct({
  label: Schema.optional(Schema.String),
  usagePct: Schema.optional(Schema.Number),
  softCapPct: Schema.optional(Schema.Number),
  plannerModel: Schema.optional(Schema.String),
  orchestratorModel: Schema.optional(Schema.String),
  stepUpModel: Schema.optional(Schema.String),
  deepModel: Schema.optional(Schema.String),
  effort: Schema.optional(Schema.String),
  providerInstanceId: Schema.optional(Schema.String),
  state: Schema.optional(Schema.String),
  usageLeftPct: Schema.optional(Schema.Number),
  resetAt: Schema.optional(Schema.NullOr(Schema.String)),
  model: Schema.optional(Schema.String),
  workerModel: Schema.optional(Schema.String),
  deepWorkerModel: Schema.optional(Schema.String),
  fastModel: Schema.optional(Schema.String),
  heavyModel: Schema.optional(Schema.String),
  balancedModel: Schema.optional(Schema.String),
});
export const GalaxyRouting = Schema.Struct({
  lanes: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  providers: Schema.optional(Schema.Record(Schema.String, RoutingProvider)),
  pools: Schema.optional(
    Schema.Record(Schema.String, Schema.Union([RoutingProvider, Schema.String, Schema.Boolean])),
  ),
  projectWorkers: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Boolean])),
    ),
  ),
});
export const GalaxyControlRoom = Schema.Struct({
  machines: Schema.Array(
    Schema.Struct({
      id: GalaxyMachineId,
      online: Schema.Boolean,
      node: Schema.NullOr(GalaxyNodeStatus),
      slots: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          mode: GalaxySlotMode,
          leases: Schema.Array(GalaxyLease),
        }),
      ),
    }),
  ),
  modelTiers: GalaxyModelTiers,
  routing: GalaxyRouting,
});

export const GalaxyGameKey = Schema.Literals(["bpd", "svd", "sv2d", "ge", "ops"]);
const Id = TrimmedNonEmptyString.check(Schema.isMaxLength(128));
const Text = Schema.String.check(Schema.isMaxLength(8192));
const Priority = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }));
export const GalaxyTicket = Schema.Struct({
  id: Schema.String,
  game: Schema.String,
  grp: Schema.String,
  title: Schema.String,
  state: Schema.Literals(["open", "claimed", "review", "waiting", "parked", "done", "dropped"]),
  owner: Schema.String,
  question: Schema.String,
  sha: Schema.String,
  updated: Schema.String,
  priority: Schema.Int,
  blockers: Schema.Array(Schema.String),
});
export type GalaxyTicket = typeof GalaxyTicket.Type;
export const GalaxySprint = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  state: Schema.String,
  items: Schema.Array(Schema.String),
});
export const GalaxyTickets = Schema.Struct({
  tickets: Schema.Array(GalaxyTicket),
  groups: Schema.Array(
    Schema.Struct({ id: Schema.String, name: Schema.String, game: Schema.String }),
  ),
  sprints: Schema.Array(GalaxySprint),
  claims: Schema.Array(
    Schema.Struct({
      ticket: Schema.String,
      owner: Schema.String,
      thread: Schema.String,
      slot: Schema.String,
      machine: Schema.String,
      at: Schema.Number,
    }),
  ),
});
export const GalaxyTicketsEvent = Schema.Struct({
  kind: Schema.Literals(["snapshot", "delta"]),
  removed: Schema.Array(Schema.String),
  ...GalaxyTickets.fields,
});
export const GalaxyTicketDetail = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ticket"),
    ticket: Schema.Struct({
      ...GalaxyTicket.fields,
      body: Schema.String,
      done_when: Schema.String,
      note: Schema.String,
      clip: Schema.String,
    }),
    bugs: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("group"),
    group: Schema.Struct({ id: Schema.String, name: Schema.String, body: Schema.String }),
    tickets: Schema.Array(GalaxyTicket),
  }),
]);
export const GalaxyTicketId = Schema.Struct({ id: Id });
export const GalaxyReady = Schema.Struct({ game: GalaxyGameKey });
export const GalaxyCreate = Schema.Struct({
  id: Id,
  game: GalaxyGameKey,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(512)),
  body: Schema.optional(Schema.String.check(Schema.isMaxLength(131072))),
  done_when: Schema.optional(Text),
  priority: Schema.optional(Priority),
  who: Schema.optional(Text),
});
export const GalaxySetPriority = Schema.Struct({
  id: Id,
  priority: Priority,
  who: Schema.optional(Text),
});
const Strings = Schema.Array(Text).check(Schema.isMaxLength(32));
export const GalaxyCard = Schema.Struct({
  clips: Schema.optional(Strings),
  look: Schema.optional(Strings),
  change: Schema.optional(Text),
  live: Schema.optional(Text),
  options: Schema.optional(Strings),
  waitOptions: Schema.optional(Strings),
  thread: Schema.optional(Text),
});
export const GalaxyTransition = Schema.Struct({
  id: Id,
  action: Schema.Literals([
    "claim",
    "unclaim",
    "done",
    "park",
    "drop",
    "back",
    "answer",
    "block",
    "review",
    "approve",
    "return",
  ]),
  text: Schema.optional(Text),
  note: Schema.optional(Text),
  who: Schema.optional(Text),
  clip: Schema.optional(Text),
  card: Schema.optional(GalaxyCard),
});
export const GalaxySprintMutation = Schema.Struct({
  action: Schema.Literals(["new", "start", "pause", "close", "add", "remove", "reorder"]),
  sprintId: Schema.optional(Schema.Int),
  itemId: Schema.optional(Id),
  beforeItemId: Schema.optional(Id),
  name: Schema.optional(Text),
});

export const GalaxyReview = Schema.Struct({
  task: Schema.String,
  summary: Schema.String,
  sha: Schema.optional(Schema.String),
  clips: Schema.Array(Schema.String),
  look: Schema.optional(Schema.Array(Schema.String)),
  change: Schema.optional(Schema.String),
  live: Schema.optional(Schema.String),
  thread: Schema.optional(Schema.String),
  status: Schema.String,
  ts: Schema.Number,
});
export const GalaxyBlocker = Schema.Struct({
  id: Schema.String,
  task: Schema.String,
  ask: Schema.String,
  options: Schema.Array(Schema.String),
  wait_options: Schema.optional(Schema.Array(Schema.String)),
  thread: Schema.optional(Schema.String),
  status: Schema.String,
});
export const GalaxyJob = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  sha: Schema.optional(Schema.String),
  label: Schema.optional(Schema.String),
  scenario: Schema.optional(Schema.String),
  target: Schema.optional(Schema.String),
  submitted: Schema.optional(Schema.Number),
});
export const GalaxyOps = Schema.Struct({
  pending: Schema.Array(GalaxyReview),
  blocks: Schema.Array(GalaxyBlocker),
  jobs: Schema.Array(Schema.Struct({ ...GalaxyJob.fields, state: Schema.String })),
});
const Revision = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/));
export const GalaxyEnqueue = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("film"),
    sha: Revision,
    before: Revision,
    scenarioPath: Schema.String.check(
      Schema.isPattern(/^Tools\/Scenarios\/(?:[a-zA-Z0-9_-]+\/)*[a-z0-9_]+\.json$/),
    ),
    who: Id,
  }),
  Schema.Struct({
    kind: Schema.Literal("build"),
    sha: Revision,
    target: Schema.Literals(["bpd", "svd"]),
    who: Id,
  }),
]);
