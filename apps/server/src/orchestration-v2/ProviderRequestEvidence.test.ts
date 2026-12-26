import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import {
  fingerprint,
  makeRequestEvidenceFixture,
  testEvidenceIdentity,
} from "../../testkit/requestEvidenceFixture.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import {
  makeRequestEvidence,
  readRequestEvidence,
  writeRequestEvidence,
} from "./ProviderRequestEvidence.ts";

it.effect(
  "preserves redacted evidence for resumed, compacted, delegated, and failed operations",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* makeRequestEvidenceFixture();
      const file = path.join(cwd, "imported.md");
      const original = yield* fs.readFileString(file);
      const plantedSecret = "synthetic-secret-not-for-storage-185-FERN";
      const history = `Tool output ORANGE-LOCK-185: ${original} ${plantedSecret}`;
      const identity = {
        ...testEvidenceIdentity,
        driver: "codex",
        mode: "resume",
        parent: {
          environmentId: EnvironmentId.make("parent-environment"),
          threadId: ThreadId.make("parent-thread"),
        },
      } as const;
      const resumed = makeRequestEvidence(identity, Buffer.alloc(32, 185));
      resumed.observe("codex.thread/inject_items", [{ source: "t3-history", text: history }], 0);
      resumed.observe("codex.turn/start", [], 0);
      const historical = resumed.snapshot("adapter-returned");

      const failed = makeRequestEvidence({ ...identity, mode: "compact" });
      failed.observe("codex.thread/compact/start", [], 0);
      const opaque = makeRequestEvidence({ ...identity, driver: "opaque-fixture" });
      const now = 10_000;
      yield* writeRequestEvidence(sql, historical, now);
      yield* writeRequestEvidence(sql, failed.snapshot("pending"), now);
      yield* writeRequestEvidence(sql, failed.snapshot("failed"), now);
      yield* writeRequestEvidence(sql, opaque.snapshot("adapter-returned"), now);
      yield* fs.writeFileString(file, "REPLACEMENT-MARKER-185");

      const records = yield* readRequestEvidence(sql, identity, now);
      assert.deepEqual(records, [
        historical,
        failed.snapshot("failed"),
        opaque.snapshot("adapter-returned"),
      ]);
      assert.equal(records[0]?.observations[0]?.text[0]?.fingerprint, fingerprint(history));
      assert.equal(records[2]?.coverage, "unavailable");
      assert.isEmpty(
        yield* readRequestEvidence(
          sql,
          {
            ...identity,
            projectId: ProjectId.make("other-project"),
          },
          now,
        ),
      );
      assert.isEmpty(yield* readRequestEvidence(sql, identity, now + 8 * 24 * 60 * 60 * 1000));

      const stored = yield* sql<{
        evidence: string;
      }>`SELECT evidence FROM provider_request_evidence`;
      for (const surface of [JSON.stringify(stored), JSON.stringify(records)]) {
        assert.notInclude(surface, plantedSecret);
        assert.notInclude(surface, original);
        assert.notInclude(surface, "ORANGE-LOCK-185");
        assert.notInclude(surface, "REPLACEMENT-MARKER-185");
      }
    }).pipe(Effect.scoped, Effect.provide(Sqlite.layerMemory), Effect.provide(NodeServices.layer)),
);
