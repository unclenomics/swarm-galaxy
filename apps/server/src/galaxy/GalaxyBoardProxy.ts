// Serves the Swarm Galaxy board, a separate web app on this computer, through this server so
// it shares the same connection and sign-in. The board has no sign-in of its own: a signed-in
// operator is redirected to an address carrying a signed token bound to their session.
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { GALAXY_BOARD_ROUTE_PREFIX } from "@t3tools/shared/devProxy";
import { isLoopbackHost } from "@t3tools/shared/preview";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { authenticateMediaRequest } from "../auth/http.ts";
import * as PayloadSigner from "../auth/PayloadSigner.ts";
import type * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import { base64UrlDecodeUtf8, base64UrlEncode } from "../auth/utils.ts";
import { requestUrl } from "../requestUrl.ts";
import { boardRewriter } from "./boardRewrite.ts";

const DEFAULT_BOARD_URL = "http://127.0.0.1:8766";
const TOKEN_LIFETIME_MS = 24 * 60 * 60 * 1000;
// The board caps its own uploads at 24 MB.
const MAX_BODY_BYTES = 25 * 1024 * 1024;

const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "accept-language",
  "content-type",
  "if-modified-since",
  "if-none-match",
  "if-range",
  "range",
  "user-agent",
];

const DROPPED_RESPONSE_HEADERS = new Set([
  "clear-site-data",
  "connection",
  "content-encoding",
  "content-security-policy",
  "keep-alive",
  "set-cookie",
  "transfer-encoding",
  "x-frame-options",
]);

// The address carries the token, so it must never travel as a referrer.
const PRIVATE_HEADERS = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

const BoardToken = Schema.fromJsonString(Schema.Struct({ sid: AuthSessionId, exp: Schema.Number }));
const encodeBoardToken = Schema.encodeSync(BoardToken);
const decodeBoardToken = Schema.decodeUnknownOption(BoardToken);

/** The board has no sign-in, so it is only ever reached on this computer. */
export const resolveBoardOrigin = (configured: string): string | undefined => {
  if (!URL.canParse(configured)) return undefined;
  const url = new URL(configured);
  return url.protocol === "http:" && isLoopbackHost(url.hostname) ? url.origin : undefined;
};

const handleBoardRequest = Effect.fn("GalaxyBoardProxy.handle")(function* (
  board: string | undefined,
  signer: PayloadSigner.PayloadSigner<ServerSecretStore.SecretStoreError>,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const url = requestUrl(request);
  if (Option.isNone(url)) {
    return HttpServerResponse.text("Bad Request", { status: 400 });
  }
  if (board === undefined) {
    return HttpServerResponse.text("The Galaxy board is turned off on this server.", {
      status: 404,
    });
  }
  const [, token, ...rest] = url.value.pathname.slice(GALAXY_BOARD_ROUTE_PREFIX.length).split("/");

  if (!token) {
    const session = yield* authenticateMediaRequest(AuthOrchestrationOperateScope);
    const expires = (yield* Clock.currentTimeMillis) + TOKEN_LIFETIME_MS;
    const payload = base64UrlEncode(encodeBoardToken({ sid: session.sessionId, exp: expires }));
    const query = new URLSearchParams(url.value.search);
    query.delete("wsTicket");
    const search = query.size > 0 ? `?${query.toString()}` : "";
    return HttpServerResponse.redirect(
      `${GALAXY_BOARD_ROUTE_PREFIX}/${payload}.${yield* signer.sign(payload)}/${search}`,
      { status: 303, headers: PRIVATE_HEADERS },
    );
  }

  const [payload = "", signature = ""] = token.split(".");
  const claims = (yield* signer.verify(payload, signature))
    ? decodeBoardToken(base64UrlDecodeUtf8(payload))
    : Option.none();
  const sessions = yield* SessionStore.SessionStore;
  const active =
    Option.isSome(claims) &&
    claims.value.exp > (yield* Clock.currentTimeMillis) &&
    (yield* Effect.isSuccess(sessions.verifyActive(claims.value.sid)));
  if (!active) {
    return HttpServerResponse.text("This board link has expired. Reload the Galaxy view.", {
      status: 403,
      headers: PRIVATE_HEADERS,
    });
  }

  const method = request.method;
  if (method !== "GET" && method !== "HEAD" && method !== "POST") {
    return HttpServerResponse.text("Method Not Allowed", { status: 405 });
  }
  const headers: Record<string, string> = {};
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers[name];
    if (value !== undefined) headers[name] = value;
  }
  // The board only takes writes from its own origin.
  if (request.headers.origin !== undefined) headers.origin = board;

  let upstream = HttpClientRequest.make(method)(
    `${board}/${rest.join("/")}${url.value.search}`,
  ).pipe(HttpClientRequest.setHeaders(headers));
  if (method === "POST") {
    const tooLarge = HttpServerResponse.text("Upload is too large.", { status: 413 });
    if (Number(request.headers["content-length"] ?? 0) > MAX_BODY_BYTES) return tooLarge;
    // Sent whole: the board reads a body by its Content-Length.
    const body = new Uint8Array(yield* request.arrayBuffer);
    if (body.byteLength > MAX_BODY_BYTES) return tooLarge;
    upstream = HttpClientRequest.bodyUint8Array(upstream, body, request.headers["content-type"]);
  }

  const client = HttpClient.withScope(yield* HttpClient.HttpClient);
  const result = yield* client.execute(upstream).pipe(Effect.option);
  if (Option.isNone(result)) {
    return HttpServerResponse.text("The Galaxy board is not running on this computer.", {
      status: 502,
      headers: PRIVATE_HEADERS,
    });
  }
  const response = result.value;

  const outgoing: Record<string, string> = {};
  for (const [name, value] of Object.entries(response.headers)) {
    if (value !== undefined && !DROPPED_RESPONSE_HEADERS.has(name)) outgoing[name] = value;
  }
  if (response.headers["content-encoding"] !== undefined) delete outgoing["content-length"];
  outgoing["referrer-policy"] = "no-referrer";
  outgoing["x-content-type-options"] = "nosniff";
  // Only this app's own windows may frame the board.
  outgoing["content-security-policy"] = "frame-ancestors 'self' t3code: t3code-dev:";

  const status = response.status;
  if (method === "HEAD" || status === 204 || status === 304) {
    return HttpServerResponse.empty({ status, headers: outgoing });
  }
  const contentType = response.headers["content-type"];
  const rewrite = contentType === undefined ? undefined : boardRewriter(contentType);
  if (rewrite) {
    delete outgoing["content-length"];
    delete outgoing.etag;
    delete outgoing["last-modified"];
    outgoing["cache-control"] = "no-store";
    return HttpServerResponse.text(
      rewrite(yield* response.text, `${GALAXY_BOARD_ROUTE_PREFIX}/${token}`),
      { status, headers: outgoing, contentType },
    );
  }
  return HttpServerResponse.stream(response.stream, {
    status,
    headers: outgoing,
    ...(contentType === undefined ? {} : { contentType }),
  });
});

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const configured = yield* Config.String("SWARM_GALAXY_BOARD_URL").pipe(
      Config.withDefault(DEFAULT_BOARD_URL),
    );
    const signer = yield* PayloadSigner.make("galaxy-board-signing-key");
    const handler = handleBoardRequest(resolveBoardOrigin(configured), signer);
    // The token is the wildcard part; keep it out of traces and request logs.
    const options = { redactedParams: ["*"] };
    return Layer.mergeAll(
      HttpRouter.add("*", GALAXY_BOARD_ROUTE_PREFIX, handler, options),
      HttpRouter.add("*", `${GALAXY_BOARD_ROUTE_PREFIX}/*`, handler, options),
    );
  }),
);
