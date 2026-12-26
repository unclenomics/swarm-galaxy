import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as G from "@t3tools/contracts/galaxy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";

const fields = G.GalaxyCard.fields;
const submission = Schema.Union([
  Schema.Struct({
    cmd: Schema.Literal("review"),
    task: G.GalaxyTicketId.fields.id,
    thread: fields.thread,
    summary: G.GalaxyTransition.fields.note,
    sha: G.GalaxyTransition.fields.text,
    clip: fields.clips,
    look: fields.look,
    change: fields.change,
    live: fields.live,
  }),
  Schema.Struct({
    cmd: Schema.Literal("block"),
    task: G.GalaxyTicketId.fields.id,
    thread: fields.thread,
    ask: G.GalaxyTransition.fields.text,
    option: fields.options,
    wait_option: fields.waitOptions,
  }),
]);
export const CliRequest = Schema.Union([
  Schema.Struct({ method: Schema.Literal("tickets-submit"), input: submission }),
  Schema.Struct({ method: Schema.Literal("tickets-status"), input: Schema.Struct({}) }),
  Schema.Struct({ method: Schema.Literal("todo-show"), input: G.GalaxyTicketId }),
  Schema.Struct({ method: Schema.Literal("todo-ready"), input: G.GalaxyReady }),
  Schema.Struct({ method: Schema.Literal("todo-add"), input: G.GalaxyCreate }),
  Schema.Struct({ method: Schema.Literal("todo-act"), input: G.GalaxyTransition }),
  Schema.Struct({ method: Schema.Literal("todo-priority"), input: G.GalaxySetPriority }),
]);
export const CliResponse = Schema.Union([
  G.GalaxyTicketDetail,
  Schema.Struct({ review: G.GalaxyOps.fields.pending, blocks: G.GalaxyOps.fields.blocks }),
  Schema.Struct({ tickets: Schema.Array(G.GalaxyTicket) }),
  G.GalaxyTicketId,
]);
export const isRead = (request: typeof CliRequest.Type) =>
  request.method === "tickets-status" ||
  request.method === "todo-show" ||
  request.method === "todo-ready";
export const nodeRoute = "/api/links/galaxy/node-status";
export const cliRoute = "/api/links/galaxy/cli/todo";
const isGalaxyError = Schema.is(G.GalaxyOperationError);
const unavailable = new G.GalaxyOperationError({ reason: "unavailable" });

const decodeProblem = Schema.decodeUnknownEffect(
  Schema.Struct({ error: G.GalaxyOperationError.fields.reason }),
);
const decodeId = Schema.decodeEffect(EnvironmentId);
const decodeNode = Schema.decodeUnknownEffect(G.GalaxyNodeStatus);
const decodeResponse = Schema.decodeUnknownEffect(CliResponse);
export const make = Effect.gen(function* () {
  const links = yield* PeerLinks.PeerLinks;
  const client = yield* HttpClient.HttpClient;
  const call = Effect.fn("GalaxyPeerBridge.call")(
    function* (id: string, input?: typeof CliRequest.Type) {
      if (!id || links.disabled !== undefined) return yield* unavailable;
      const env = yield* decodeId(id);
      const peer = yield* links.resolve(env);
      if (
        input
          ? peer.capabilities.galaxyNativeBoard !== true
          : peer.capabilities.galaxyWorkerNode !== true
      )
        return yield* unavailable;
      const request = input
        ? HttpClientRequest.post(peer.url + cliRoute).pipe(HttpClientRequest.bodyJsonUnsafe(input))
        : HttpClientRequest.get(peer.url + nodeRoute);
      const response = yield* HttpClient.withScope(client).execute(
        request.pipe(HttpClientRequest.setHeaders({ authorization: "Bearer " + peer.token })),
      );
      const renewed = Option.flatMap(
        Option.fromNullishOr(response.headers[McpInvocationContext.LINK_EXPIRES_AT_HEADER]),
        DateTime.make,
      );
      if (Option.isSome(renewed)) yield* links.recordExpiry(env, renewed.value);
      const body = yield* response.json;
      if (response.status !== 200) {
        const problem = yield* decodeProblem(body);
        return yield* new G.GalaxyOperationError({ reason: problem.error });
      }
      return body;
    },
    Effect.scoped,
    Effect.timeout("10 seconds"),
    Effect.mapError((error) => (isGalaxyError(error) ? error : unavailable)),
  );
  const status = Effect.fn("GalaxyPeerBridge.status")(
    function* (id: string) {
      const node = yield* decodeNode(yield* call(id));
      return node.environmentId === id ? node : null;
    },
    Effect.orElseSucceed(() => null),
  );
  const forward = Effect.fn("GalaxyPeerBridge.forward")(
    function* (id: string, input: typeof CliRequest.Type) {
      return yield* decodeResponse(yield* call(id, input));
    },
    Effect.mapError((error) => (isGalaxyError(error) ? error : unavailable)),
  );
  return { status, forward };
});
