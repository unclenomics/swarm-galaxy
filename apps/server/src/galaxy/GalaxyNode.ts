import * as G from "@t3tools/contracts/galaxy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as HostResources from "../resourceTelemetry/HostResources.ts";
import { galaxyConfig } from "./boardConfig.ts";

const decodeWorkers = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(G.GalaxyWorker)));
export class GalaxyNode extends Context.Service<
  GalaxyNode,
  {
    readonly status: Effect.Effect<typeof G.GalaxyNodeStatus.Type, G.GalaxyOperationError>;
  }
>()("t3/galaxy/GalaxyNode") {}

const make = Effect.gen(function* () {
  const config = yield* galaxyConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const host = yield* HostResources.HostResources;
  const environmentId = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
  const nodeStatus = Effect.gen(function* () {
    const snapshot = yield* threads.getShellSnapshot({ activityCandidatesOnly: true });
    const workers: Array<typeof G.GalaxyWorker.Type> = [
      ...snapshot.threads,
      ...snapshot.archivedThreads,
    ].flatMap((t) =>
      t.activityRunStatus
        ? [
            {
              threadId: t.id,
              title: t.title,
              model: t.modelSelection.model,
              status: t.activityRunStatus,
              source: "t3" as const,
            },
          ]
        : [],
    );
    if (config.dataDir) {
      const filename = path.join(config.dataDir, "external-workers.json");
      if (yield* fs.exists(filename)) {
        const external = yield* decodeWorkers(yield* fs.readFileString(filename));
        workers.push(...external.filter((w) => w.source !== "t3"));
      }
    }
    const providers = (yield* registry.getProviders).map((p) => ({
      instanceId: p.instanceId,
      driver: p.driver,
      status: p.status,
      enabled: p.enabled,
      checkedAt: p.checkedAt,
      quotaCheckedAt: p.usageLimits?.checkedAt,
      windows: p.usageLimits?.windows ?? [],
      unavailable:
        p.usageLimits?.unavailable?.reason ??
        (p.usageLimits?.needsUsageAccess ? "needsAccess" : undefined),
    }));
    return { environmentId, workers, providers, resources: yield* host.read };
  }).pipe(
    Effect.tapError((cause) => Effect.logDebug("Galaxy node status unavailable", cause._tag)),
    Effect.mapError(() => new G.GalaxyOperationError({ reason: "unavailable" })),
  );
  return GalaxyNode.of({ status: nodeStatus });
});
export const layer = Layer.effect(GalaxyNode, make);
