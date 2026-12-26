import { expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts/auth";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Mac from "effect/crypto/Mac";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { resolveBoardOrigin } from "./boardConfig.ts";
import * as GalaxyBoardProxy from "./GalaxyBoardProxy.ts";

const layerAuth = EnvironmentAuth.layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(ManagedPolicy.layerTest()),
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provide(ServerEnvironment.layerIdentity),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-galaxy-board-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const PAGE = `<html><head></head><body><script>fetch("/api/models")</script></body></html>`;

const makeFixture = Effect.fn("makeFixture")(function* (options?: {
  readonly env?: Readonly<Record<string, string>>;
  readonly boardDown?: boolean;
}) {
  const clock = yield* Clock.Clock;
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const sessions = yield* SessionStore.SessionStore;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const mac = yield* Mac.Mac;
  const requests: HttpClientRequest.HttpClientRequest[] = [];
  const client = HttpClient.make((request) => {
    requests.push(request);
    if (options?.boardDown) {
      return Effect.fail(
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request }),
        }),
      );
    }
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        new Response(PAGE, {
          headers: { "content-type": "text/html; charset=utf-8", "set-cookie": "board=1" },
        }),
      ),
    );
  });

  const { handler } = yield* Effect.acquireRelease(
    Effect.sync(() =>
      HttpRouter.toWebHandler(
        GalaxyBoardProxy.layer.pipe(
          Layer.provideMerge(Layer.succeed(Clock.Clock, clock)),
          Layer.provideMerge(Layer.succeed(EnvironmentAuth.EnvironmentAuth, auth)),
          Layer.provideMerge(Layer.succeed(SessionStore.SessionStore, sessions)),
          Layer.provideMerge(Layer.succeed(ServerSecretStore.ServerSecretStore, secrets)),
          Layer.provideMerge(Layer.succeed(Mac.Mac, mac)),
          Layer.provideMerge(Layer.succeed(HttpClient.HttpClient, client)),
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnv({ env: { SWARM_GALAXY_LEGACY_IFRAME: "1", ...options?.env } }),
            ),
          ),
        ),
        { disableLogger: true },
      ),
    ),
    ({ dispose }) => Effect.promise(dispose),
  );

  const send = (path: string, init?: RequestInit) =>
    Effect.promise(() => handler(new Request(`http://t3.test${path}`, init)));

  /** Signs in with `scopes` and asks for the board, the way the Galaxy view does. */
  const open = Effect.fn("open")(function* (scopes: ReadonlyArray<AuthEnvironmentScope>) {
    const session = yield* auth.issueSession({ scopes });
    const { ticket } = yield* auth.issueWebSocketTicket(session, { use: "media" });
    const response = yield* send(
      `/galaxy-board/?full&wsTicket=${encodeURIComponent(Redacted.value(ticket))}`,
    );
    return { session, response };
  });

  return { sessions, requests, send, open };
});

it.layer(layerAuth)("galaxy board proxy", (it) => {
  it.effect("refuses anyone who is not signed in or may only read", () =>
    Effect.gen(function* () {
      const { send, open, requests } = yield* makeFixture();
      expect((yield* send("/galaxy-board/")).status).toBe(401);
      expect((yield* open([AuthOrchestrationReadScope])).response.status).toBe(403);
      expect(requests).toEqual([]);
    }),
  );

  it.effect("hands an operator a signed address that serves the board without their ticket", () =>
    Effect.gen(function* () {
      const { send, open, requests } = yield* makeFixture();
      const { response } = yield* open([AuthOrchestrationOperateScope]);
      expect(response.status).toBe(303);
      const location = response.headers.get("location") ?? "";
      expect(location).toMatch(/^\/galaxy-board\/[^/?]+\/\?full=$/);
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");

      const base = location.slice(0, location.indexOf("/?"));
      const page = yield* send(`${base}/api/pulse?since=1`, {
        headers: {
          cookie: "t3_session=secret",
          authorization: "Bearer secret",
          origin: "http://t3.test",
          "user-agent": "iPhone",
        },
      });

      expect(page.status).toBe(200);
      expect(page.headers.get("set-cookie")).toBeNull();
      expect(page.headers.get("referrer-policy")).toBe("no-referrer");
      const html = yield* Effect.promise(() => page.text());
      expect(html).toContain(`fetch("${base}/api/models")`);
      expect(requests[0]?.url).toBe("http://127.0.0.1:8766/api/pulse?since=1");
      expect(requests[0]?.headers).toMatchObject({
        origin: "http://127.0.0.1:8766",
        "user-agent": "iPhone",
      });
      expect(requests[0]?.headers).not.toHaveProperty("cookie");
      expect(requests[0]?.headers).not.toHaveProperty("authorization");
    }),
  );

  it.effect("stops working when the address is altered or the session ends", () =>
    Effect.gen(function* () {
      const { send, open, sessions, requests } = yield* makeFixture();
      const { session, response } = yield* open([AuthOrchestrationOperateScope]);
      const base = (response.headers.get("location") ?? "").split("/?")[0] ?? "";

      expect((yield* send(`${base}x/`)).status).toBe(403);
      yield* sessions.revoke(session.sessionId);
      expect((yield* send(`${base}/`)).status).toBe(403);
      expect(requests).toEqual([]);
    }),
  );

  it.effect("preserves embed=t3 and custom query params across the signed redirect", () =>
    Effect.gen(function* () {
      const { send, requests } = yield* makeFixture();
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      const session = yield* auth.issueSession({ scopes: [AuthOrchestrationOperateScope] });
      const { ticket } = yield* auth.issueWebSocketTicket(session, { use: "media" });
      const response = yield* send(
        `/galaxy-board/?embed=t3&tab=review&wsTicket=${encodeURIComponent(Redacted.value(ticket))}`,
      );
      expect(response.status).toBe(303);
      const location = response.headers.get("location") ?? "";
      expect(location).toMatch(/^\/galaxy-board\/[^/?]+\/\?embed=t3&tab=review$/);

      const page = yield* send(location);
      expect(page.status).toBe(200);
      expect(requests[0]?.url).toBe("http://127.0.0.1:8766/?embed=t3&tab=review");
    }),
  );

  it.effect(
    "says so when the board is not running and returns an HTML fallback for browser frames",
    () =>
      Effect.gen(function* () {
        const { send, open } = yield* makeFixture({ boardDown: true });
        const { response } = yield* open([AuthOrchestrationOperateScope]);
        const base = (response.headers.get("location") ?? "").split("/?")[0] ?? "";
        expect((yield* send(`${base}/`)).status).toBe(502);

        const htmlResponse = yield* send(`${base}/?embed=t3`, {
          headers: { accept: "text/html,application/xhtml+xml" },
        });
        expect(htmlResponse.status).toBe(502);
        expect(htmlResponse.headers.get("content-type")).toContain("text/html");
        const html = yield* Effect.promise(() => htmlResponse.text());
        expect(html).toContain('data-galaxy-board-status="unreachable"');
        expect(html).toContain('"type":"sg-board-status"');
        expect(html).toContain("http://127.0.0.1:8766");
      }),
  );

  it.effect(
    "supports custom loopback and LAN URLs, can be turned off, and blocks public hosts",
    () =>
      Effect.gen(function* () {
        const { send } = yield* makeFixture({ env: { SWARM_GALAXY_BOARD_URL: "off" } });
        expect((yield* send("/galaxy-board/")).status).toBe(404);
        expect(resolveBoardOrigin("http://localhost:9000/x")).toBe("http://localhost:9000");
        expect(resolveBoardOrigin("http://127.0.0.1:9999")).toBe("http://127.0.0.1:9999");
        expect(resolveBoardOrigin("http://192.168.1.4:8766")).toBe("http://192.168.1.4:8766");
        expect(resolveBoardOrigin("http://10.0.0.5:8766/board")).toBe("http://10.0.0.5:8766");
        expect(resolveBoardOrigin("https://desktop.local:8766")).toBe("https://desktop.local:8766");
        expect(resolveBoardOrigin("https://example.com:8766")).toBeUndefined();
        expect(resolveBoardOrigin("http://8.8.8.8:8766")).toBeUndefined();
        expect(resolveBoardOrigin("ftp://127.0.0.1:8766")).toBeUndefined();
      }),
  );
});
