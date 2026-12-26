import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as GalaxyNode from "./GalaxyNode.ts";
import * as Redacted from "effect/Redacted";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import * as Schema from "effect/Schema";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";

import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as PeerLinks from "../peer/PeerLinks.ts";
import {
  descriptorOf,
  layerLinkingEnvironment,
  linkTo,
  servePeer,
} from "../peer/PeerLinks.testkit.ts";
import * as GalaxyBoard from "./GalaxyBoard.ts";
import { fixture } from "./GalaxyBoard.testkit.ts";
import * as GalaxyHttp from "./GalaxyHttp.ts";
import * as GalaxyPeerBridge from "./GalaxyPeerBridge.ts";

const desktop = descriptorOf("desktop", "PC1", { galaxyNativeBoard: true, galaxyWorkerNode: true });
const decodePath = Schema.decodeUnknownEffect(Schema.Struct({ path: Schema.String }));
const authority = Effect.gen(function* () {
  const { root, sql } = yield* fixture;
  const fs = yield* FileSystem.FileSystem,
    path = yield* Path.Path;
  const env = {
    SWARM_GALAXY_BOARD_ROLE: "authority",
    SWARM_GALAXY_DATA_DIR: root,
    FILM_QUEUE_DIR: path.join(root, "queue"),
    SWARM_GALAXY_MEDIA_DIR: path.join(root, "clips"),
  };
  const context = yield* GalaxyBoard.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(GalaxyNode.GalaxyNode, {
          status: Effect.succeed({
            environmentId: desktop.environmentId,
            workers: [],
            providers: [],
            resources: {
              sampledAt: 1,
              cpuCount: 1,
              cpuUtilization: null,
              totalMemoryBytes: 1,
              availableMemoryBytes: 1,
            },
          }),
        }),
        layerLinkingEnvironment(desktop),
        NodeCrypto.layer,
        ConfigProvider.layer(ConfigProvider.fromEnv({ env })),
        FetchHttpClient.layer,
      ),
    ),
    Layer.build,
  );
  const board = Context.get(context, GalaxyBoard.GalaxyBoard);
  const write = (name: string, data: unknown) =>
    fs.writeFileString(path.join(root, name), JSON.stringify(data));
  return { root, sql, board, write };
});

it.live("reads PC1 through an authenticated environment link and fences worker writes", () =>
  Effect.gen(function* () {
    const { board } = yield* authority;
    const peer = yield* servePeer(desktop, Layer.empty, GalaxyHttp.peerLayer).pipe(
      Effect.provideService(GalaxyBoard.GalaxyBoard, board),
    );
    const worker = Effect.fn("test.worker")(function* (access: "read-only" | "full-access") {
      const linking = yield* Layer.build(
        layerLinkingEnvironment(descriptorOf("deck-" + access, "SD2")),
      );
      const links = Context.get(linking, PeerLinks.PeerLinks);
      yield* linkTo(links, peer, access);
      return yield* GalaxyPeerBridge.make.pipe(
        Effect.provideService(PeerLinks.PeerLinks, links),
        Effect.provide(FetchHttpClient.layer),
      );
    });
    const reader = yield* worker("read-only");
    expect(yield* reader.status("desktop")).toMatchObject({ environmentId: "desktop" });
    expect(
      yield* reader.forward("desktop", { method: "todo-show", input: { id: "GE-A" } }),
    ).toMatchObject({ ticket: { title: "A" } });
    const claim = {
      method: "todo-act",
      input: { action: "claim", id: "GE-A", text: "SD2" },
    } as const;
    expect(yield* Effect.isFailure(reader.forward("desktop", claim))).toBe(true);
    const writer = yield* worker("full-access");
    expect(yield* writer.forward("desktop", claim)).toEqual({ id: "GE-A" });
    expect(yield* board.get({ id: "GE-A" })).toMatchObject({
      ticket: { state: "claimed", owner: "SD2" },
    });
    yield* writer.forward("desktop", {
      method: "tickets-submit",
      input: {
        cmd: "review",
        task: "GE-A",
        clip: ["one.mp4", "two.mp4"],
        change: "Details",
        look: ["Both"],
      },
    });
    expect(yield* reader.forward("desktop", { method: "tickets-status", input: {} })).toMatchObject(
      {
        review: [
          { task: "GE-A", clips: ["one.mp4", "two.mp4"], change: "Details", look: ["Both"] },
        ],
      },
    );
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(
        NodeServices.layer,
        NodeHttpServer.layerTest,
        FetchHttpClient.layer,
        NodeCrypto.layer,
      ),
    ),
  ),
);

it.live(
  "projects only routing fields, clamps Deck slots, and publishes queue manifests without executing jobs",
  () =>
    Effect.gen(function* () {
      const { board, write } = yield* authority;
      yield* write("slot-types.json", { deck: { "1": "unity" } });
      yield* write("routing-config.json", {
        providers: { demo: { state: "active", privateValue: "hidden" } },
      });
      yield* write("model-tiers.json", { tiers: { code: [{ provider: "demo", model: "model" }] } });
      yield* write("slot-leases.json", {
        leases: {
          SD1: {
            slot_id: "SD1",
            owner: "A",
            thread_id: "tid",
            task_id: "GE-A",
            reserved_at: 0,
            expires_at: 9999999999,
          },
        },
      });
      const room = yield* Stream.runHead(board.controlRoom);
      expect(room).toMatchObject({
        value: { routing: { providers: { demo: { state: "active" } } } },
      });
      if (room._tag === "None") return yield* Effect.die("no snapshot");
      expect(room.value.routing.providers?.demo).not.toHaveProperty("privateValue");
      expect(room.value.machines[2]?.slots[0]).toMatchObject({
        mode: "headless",
        leases: [{ thread_id: "tid" }],
      });
      yield* write("build-targets.json", { bpd: { configs: ["Debug"] } });
      const build = { kind: "build", who: "demo", target: "bpd", sha: "a".repeat(40) } as const;
      yield* board.enqueue(build);
      expect((yield* Effect.flip(board.enqueue(build))).reason).toBe("conflict");
      yield* board.enqueue({
        kind: "film",
        who: "demo",
        sha: "a".repeat(40),
        before: "b".repeat(40),
        scenarioPath: "Tools/Scenarios/demo.json",
      });
      yield* board.transition({ id: "GE-B", action: "block", text: "Decision?" });
      yield* board.transition({
        id: "GE-A",
        action: "review",
        text: "abc",
        note: "Check",
        clip: "../todo/todo.db",
      });
      const ops = yield* Stream.runHead(board.ops);
      expect(ops).toMatchObject({
        value: {
          pending: [{ task: "GE-A" }],
          blocks: [{ task: "GE-B" }],
          jobs: [{ state: "pending" }, { state: "pending" }],
        },
      });
      expect(yield* Effect.isFailure(board.clip("GE-A", 0))).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("checks CLI scope and revocation and serves only authenticated review ranges", () =>
  Effect.gen(function* () {
    const { root, board } = yield* authority;
    const fs = yield* FileSystem.FileSystem,
      path = yield* Path.Path;
    yield* fs.makeDirectory(path.join(root, "clips"));
    yield* fs.writeFileString(path.join(root, "clips", "demo.mp4"), "0123456789");
    yield* board.transition({ action: "review", id: "GE-A", clip: "demo.mp4", note: "check" });
    const peer = yield* servePeer(desktop, Layer.empty, GalaxyHttp.layer).pipe(
      Effect.provideService(GalaxyBoard.GalaxyBoard, board),
    );
    const client = yield* HttpClient.HttpClient;
    const request = (
      route: string,
      init?: { method?: "POST"; headers?: Record<string, string>; body?: string },
    ) => {
      const req =
        init?.method === "POST"
          ? HttpClientRequest.post(peer.url + route)
          : HttpClientRequest.get(peer.url + route);
      const withBody = init?.body
        ? HttpClientRequest.bodyText(req, init.body, "application/json")
        : req;
      return client.execute(HttpClientRequest.setHeaders(withBody, init?.headers ?? {}));
    };
    const session = yield* peer.auth.issueSession({ scopes: [AuthOrchestrationReadScope] });
    const start = yield* request("/api/galaxy/cli/session", {
      method: "POST",
      headers: { authorization: "Bearer " + session.token },
    });
    expect(start.status).toBe(200);
    const { path: base } = yield* decodePath(yield* start.json);
    const show = base + "/api/todo-show?id=GE-A";
    const res = yield* request(show);
    expect(res.status).toBe(200);
    expect(yield* res.json).toMatchObject({ ticket: { id: "GE-A" } });
    expect(
      (yield* request(base + "/api/todo-act", {
        method: "POST",
        body: JSON.stringify({ id: "GE-A", action: "approve" }),
      })).status,
    ).toBe(403);
    const { ticket } = yield* peer.auth.issueWebSocketTicket(session, { use: "media" });
    const clip = yield* request(
      "/api/galaxy/media/review-clip?task=GE-A&i=0&wsTicket=" +
        encodeURIComponent(Redacted.value(ticket)),
      { headers: { range: "bytes=2-4" } },
    );
    expect(clip.status).toBe(206);
    expect(clip.headers["content-range"]).toBe("bytes 2-4/10");
    expect(yield* clip.text).toBe("234");
    yield* peer.auth.revokeSession(session.sessionId);
    expect((yield* request(show)).status).toBe(401);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(
        NodeServices.layer,
        NodeHttpServer.layerTest,
        FetchHttpClient.layer,
        NodeCrypto.layer,
      ),
    ),
  ),
);
