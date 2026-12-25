// Serves the Swarm Galaxy board, a separate web app on this computer, through this server so
// it shares the same connection and sign-in. The board has no sign-in of its own: a signed-in
// operator is redirected to an address carrying a signed token bound to their session.
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { GALAXY_BOARD_ROUTE_PREFIX } from "@t3tools/shared/devProxy";
import * as Clock from "effect/Clock";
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
import { galaxyBoardOrigin } from "./boardConfig.ts";
import { boardRewriter } from "./boardRewrite.ts";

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
  "permissions-policy",
  "set-cookie",
  "transfer-encoding",
  "x-frame-options",
]);

// The address carries the token, so it must never travel as a referrer.
const PRIVATE_HEADERS = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
// Allow microphone and autoplay only for the proxied board origin (never wildcard).
const BOARD_PERMISSIONS_POLICY = "microphone=(self), autoplay=(self)";
const FRAME_SECURITY_HEADERS = {
  ...PRIVATE_HEADERS,
  "x-content-type-options": "nosniff",
  // Only this app's own windows may frame the board.
  "content-security-policy": "frame-ancestors 'self' t3code: t3code-dev:",
  "permissions-policy": BOARD_PERMISSIONS_POLICY,
};

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const escapeScriptJson = (value: unknown): string =>
  JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");

const unreachableBoardHtml = (boardOrigin: string): string => {
  const safeOrigin = escapeHtml(boardOrigin);
  const statusPayload = escapeScriptJson({
    type: "sg-board-status",
    status: "unreachable",
    origin: boardOrigin,
  });
  return `<!doctype html>
<html lang="en" data-galaxy-board-status="unreachable" data-galaxy-board-origin="${safeOrigin}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Galaxy board unreachable</title>
<style>
  :root { color-scheme: dark light; font-family: system-ui, -apple-system, sans-serif; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0f1115; color: #e5e7eb; }
  @media (prefers-color-scheme: light) { body { background: #f8fafc; color: #0f172a; } .card { background: #ffffff; border-color: #e2e8f0; } code { background: #f1f5f9; } }
  .card { max-width: 28rem; padding: 1.5rem; border-radius: 0.75rem; border: 1px solid #27272a; background: #18181b; text-align: center; }
  h1 { margin: 0 0 0.5rem; font-size: 1rem; font-weight: 600; }
  p { margin: 0 0 1rem; font-size: 0.875rem; opacity: 0.8; line-height: 1.5; }
  code { padding: 0.125rem 0.375rem; border-radius: 0.25rem; background: #27272a; font-size: 0.8125rem; }
  button { padding: 0.5rem 1rem; border-radius: 0.5rem; border: 1px solid currentColor; background: transparent; color: inherit; cursor: pointer; font-size: 0.875rem; }
</style>
</head>
<body>
<div class="card">
  <h1>Could not reach the Galaxy board</h1>
  <p>The board server at <code>${safeOrigin}</code> is not responding. Start the board or configure <code>SWARM_GALAXY_BOARD_URL</code>, then retry.</p>
  <button type="button" onclick="window.location.reload()">Retry</button>
</div>
<script>
try {
  if (window.parent && window.parent !== window) {
    window.parent.postMessage(${statusPayload}, "*");
  }
} catch {}
</script>
</body>
</html>`;
};

const acceptsHtmlDocument = (request: HttpServerRequest.HttpServerRequest): boolean =>
  request.method === "GET" && (request.headers.accept ?? "").toLowerCase().includes("text/html");

/** Keeps upstream board redirects inside the signed proxy prefix so they cannot escape to `/` or `/settings`. */
export const rewriteBoardLocation = (
  location: string,
  boardOrigin: string,
  base: string,
): string => {
  if (location === base || location.startsWith(`${base}/`)) {
    return location;
  }
  if (location.startsWith("/") && !location.startsWith("//")) {
    return `${base}${location}`;
  }
  if (URL.canParse(location)) {
    const parsed = new URL(location);
    if (parsed.origin === boardOrigin) {
      return `${base}${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
  }
  return location;
};

const BoardToken = Schema.fromJsonString(Schema.Struct({ sid: AuthSessionId, exp: Schema.Number }));
const encodeBoardToken = Schema.encodeSync(BoardToken);
const decodeBoardToken = Schema.decodeUnknownOption(BoardToken);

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

  const tokenParts = token.split(".");
  const [payload = "", signature = ""] = tokenParts;
  const claims =
    tokenParts.length === 2 && (yield* signer.verify(payload, signature))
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
  const base = `${GALAXY_BOARD_ROUTE_PREFIX}/${token}`;
  if (rest.length === 0 && (method === "GET" || method === "HEAD")) {
    return HttpServerResponse.redirect(`${base}/${url.value.search}`, {
      status: 307,
      headers: PRIVATE_HEADERS,
    });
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
    if (acceptsHtmlDocument(request)) {
      return HttpServerResponse.text(unreachableBoardHtml(board), {
        status: 502,
        headers: FRAME_SECURITY_HEADERS,
        contentType: "text/html; charset=utf-8",
      });
    }
    return HttpServerResponse.text("The Galaxy board is not running or is unreachable.", {
      status: 502,
      headers: PRIVATE_HEADERS,
    });
  }
  const response = result.value;

  const outgoing: Record<string, string> = {};
  for (const [name, value] of Object.entries(response.headers)) {
    if (value !== undefined && !DROPPED_RESPONSE_HEADERS.has(name)) outgoing[name] = value;
  }
  if (outgoing.location !== undefined) {
    outgoing.location = rewriteBoardLocation(outgoing.location, board, base);
  }
  if (response.headers["content-encoding"] !== undefined) delete outgoing["content-length"];
  outgoing["referrer-policy"] = "no-referrer";
  outgoing["x-content-type-options"] = "nosniff";
  // Only this app's own windows may frame the board.
  outgoing["content-security-policy"] = "frame-ancestors 'self' t3code: t3code-dev:";
  outgoing["permissions-policy"] = BOARD_PERMISSIONS_POLICY;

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
    return HttpServerResponse.text(rewrite(yield* response.text, base), {
      status,
      headers: outgoing,
      contentType,
    });
  }
  return HttpServerResponse.stream(response.stream, {
    status,
    headers: outgoing,
    ...(contentType === undefined ? {} : { contentType }),
  });
});

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const board = yield* galaxyBoardOrigin;
    const signer = yield* PayloadSigner.make("galaxy-board-signing-key");
    const handler = handleBoardRequest(board, signer);
    // The token is the wildcard part; keep it out of traces and request logs.
    const options = { redactedParams: ["*"] };
    return Layer.mergeAll(
      HttpRouter.add("*", GALAXY_BOARD_ROUTE_PREFIX, handler, options),
      HttpRouter.add("*", `${GALAXY_BOARD_ROUTE_PREFIX}/*`, handler, options),
    );
  }),
);
