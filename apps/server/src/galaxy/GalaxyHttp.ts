import * as SecureRandom from "effect/crypto/SecureRandom";
import { AuthOrchestrationReadScope, AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { GalaxyOperationError } from "@t3tools/contracts/galaxy";
import * as ByteSize from "effect/ByteSize";
import * as Cache from "effect/Cache";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Response from "effect/http/HttpServerResponse";

import { assetByteRange } from "../assets/assetByteRange.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { authenticateMediaRequest } from "../auth/http.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import { admitPeerLink, withLinkExpiry } from "../peer/linkThreadHttp.ts";
import { requestUrl } from "../requestUrl.ts";
import * as GalaxyBoard from "./GalaxyBoard.ts";
import * as Peer from "./GalaxyPeerBridge.ts";

const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
const json = (value: unknown, status = 200) => Response.jsonUnsafe(value, { status, headers });
const error = (problem: GalaxyOperationError) =>
  json(
    { error: problem.reason },
    {
      disabled: 404,
      missing: 404,
      invalid: 400,
      blocked: 409,
      conflict: 409,
      busy: 503,
      unavailable: 503,
    }[problem.reason],
  );
const invalid = json({ error: "invalid" }, 400);
const forbidden = json({ error: "forbidden" }, 403);
const unauthorized = json({ error: "unauthorized" }, 401);
const decode = Schema.decodeUnknownOption(Peer.CliRequest);
const body = (request: HttpServerRequest.HttpServerRequest) =>
  request.json.pipe(
    Effect.provideService(HttpServerRequest.MaxBodySize, ByteSize.bytes(256 * 1024)),
    Effect.orElseSucceed(() => null),
  );
const peer = Effect.fn("GalaxyHttp.peer")(function* (node: boolean) {
  const admitted = yield* admitPeerLink;
  if (Response.isHttpServerResponse(admitted)) return admitted;
  const { client, request } = admitted;
  const board = yield* GalaxyBoard.GalaxyBoard;
  const command = node ? undefined : decode(yield* body(request));
  if (command && Option.isNone(command)) return invalid;
  if (command && !Peer.isRead(command.value) && client.access !== "full-access") return forbidden;
  const result: Effect.Effect<unknown, GalaxyOperationError> = command
    ? board.cli(command.value, true)
    : board.nodeStatus;
  const response = yield* result.pipe(
    Effect.match({ onFailure: error, onSuccess: (value) => json(value) }),
  );
  return withLinkExpiry(response, client.linkExpiresAt);
});

const cliLayer = Layer.unwrap(
  Effect.gen(function* () {
    // todo_cli.py takes only a base URL. Issue a short-lived path scoped to its T3 session.
    const random = yield* SecureRandom.SecureRandom;
    const grants = yield* Cache.make({
      capacity: 128,
      timeToLive: "5 minutes",
      lookup: (_key: string): Effect.Effect<EnvironmentAuth.AuthenticatedSession | undefined> =>
        Effect.undefined,
    });
    const handler = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const url = requestUrl(request);
      if (Option.isNone(url)) return invalid;
      if (request.headers.origin !== undefined) return forbidden;
      const [, key, api, method, ...extra] = url.value.pathname
        .slice("/api/galaxy/cli".length)
        .split("/");
      const address = Option.getOrUndefined(request.remoteAddress);
      const local =
        (address === "::1" || address === "127.0.0.1" || address === "::ffff:127.0.0.1") &&
        request.headers["x-forwarded-for"] === undefined &&
        request.headers.forwarded === undefined &&
        request.headers["cf-ray"] === undefined;
      if (key !== "api" && !local) return forbidden;
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      const grant =
        key && key !== "session" && api === "api"
          ? yield* Cache.getOption(grants, key)
          : Option.none();
      if (Option.isNone(grant) && !request.headers.authorization) return unauthorized;
      const session = Option.isSome(grant)
        ? grant.value
        : yield* auth.authenticateHttpRequest(request).pipe(Effect.orElseSucceed(() => undefined));
      if (!session) return unauthorized;
      if (Option.isSome(grant)) {
        const sessions = yield* SessionStore.SessionStore;
        if (!(yield* Effect.isSuccess(sessions.verifyActive(session.sessionId))))
          return unauthorized;
      }
      if (key === "session" && !api && request.method === "POST") {
        if (!session.scopes.includes(AuthOrchestrationReadScope)) return forbidden;
        const token = yield* random.uuidV4();
        yield* Cache.set(grants, token, session);
        return json({ path: "/api/galaxy/cli/" + token });
      }
      if (
        (key !== "api" && api !== "api") ||
        (key === "api" && method !== undefined) ||
        extra.length ||
        (request.method !== "GET" && request.method !== "POST")
      )
        return invalid;
      const read = request.method === "GET";
      const command = decode({
        method: key === "api" ? api : method,
        input: read ? Object.fromEntries(url.value.searchParams) : yield* body(request),
      });
      if (Option.isNone(command) || Peer.isRead(command.value) !== read) return invalid;
      if (
        !session.scopes.includes(read ? AuthOrchestrationReadScope : AuthOrchestrationOperateScope)
      )
        return forbidden;
      const board = yield* GalaxyBoard.GalaxyBoard;
      return yield* board
        .cli(command.value, false)
        .pipe(Effect.match({ onFailure: error, onSuccess: (value) => json(value) }));
    });
    return HttpRouter.add("*", "/api/galaxy/cli/*", handler, { redactedParams: ["*"] });
  }),
);

const media = HttpRouter.add(
  "GET",
  "/api/galaxy/media/review-clip",
  Effect.gen(function* () {
    yield* authenticateMediaRequest(AuthOrchestrationReadScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = requestUrl(request);
    if (Option.isNone(url)) return invalid;
    const board = yield* GalaxyBoard.GalaxyBoard;
    const params = url.value.searchParams;
    const clip = yield* board
      .clip(params.get("task") ?? "", Number(params.get("i") ?? 0))
      .pipe(Effect.option);
    if (Option.isNone(clip)) return Response.empty({ status: 404 });
    const fs = yield* FileSystem.FileSystem;
    const info = yield* fs.stat(clip.value);
    if (info.type !== "File") return Response.empty({ status: 404 });
    const range = request.headers.range;
    const parsed = range ? assetByteRange(range, info.size) : null;
    const common = { ...headers, "accept-ranges": "bytes" };
    if (!range) return yield* Response.file(clip.value, { headers: common });
    if (parsed?._tag !== "Range")
      return Response.empty({
        status: 416,
        headers: { ...common, "content-range": "bytes */" + info.size },
      });
    const length =
      range.endsWith("-") && parsed.bytesToRead > 2097152n ? 2097152n : parsed.bytesToRead;
    return yield* Response.file(clip.value, {
      offset: parsed.offset,
      bytesToRead: length,
      status: 206,
      headers: {
        ...common,
        "content-range": `bytes ${parsed.offset}-${parsed.offset + length - 1n}/${info.size}`,
      },
    });
  }).pipe(
    Effect.catchTags({ PlatformError: () => Effect.succeed(Response.empty({ status: 404 })) }),
  ),
);

export const peerLayer = Layer.mergeAll(
  HttpRouter.add("GET", Peer.nodeRoute, peer(true)),
  HttpRouter.add("POST", Peer.cliRoute, peer(false)),
);
export const layer = Layer.unwrap(
  Effect.map(GalaxyBoard.GalaxyBoard, (board) =>
    Layer.mergeAll(peerLayer, cliLayer, media).pipe(
      HttpRouter.provideRequest(Layer.succeed(GalaxyBoard.GalaxyBoard, board)),
    ),
  ),
);
