import { createHmac } from "node:crypto";

import {
  EnvironmentId,
  ProjectId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { assert } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { makeRequestEvidence } from "../src/orchestration-v2/ProviderRequestEvidence.ts";

const key = Buffer.alloc(32, 185);
export const fingerprint = (text: string) => createHmac("sha256", key).update(text).digest("hex");
const fixtures = {
  "AGENTS.md": "INDIGO-MAP-185. Read assignments.md if needed.",
  "CLAUDE.md": "SILVER-KEY-185. @imported.md",
  "imported.md": "GOLD-LANTERN-185",
  "assignments.md": "GREEN-ROPE-185",
};

export const makeRequestEvidenceFixture = Effect.fn("makeRequestEvidenceFixture")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-request-evidence-" });
  const nested = path.join(root, "nested");
  yield* fs.makeDirectory(nested);
  for (const [file, body] of Object.entries(fixtures)) {
    yield* fs.writeFileString(path.join(nested, file), body);
  }
  return nested;
});

export function assertNoFixtureMarkers(boundary: unknown) {
  for (const body of Object.values(fixtures)) {
    assert.notInclude(JSON.stringify(boundary), body.split(".", 1)[0] ?? body);
  }
}

export const testEvidenceIdentity = {
  environmentId: EnvironmentId.make("evidence-worker"),
  projectId: ProjectId.make("evidence-project"),
  threadId: ThreadId.make("evidence-thread"),
  runId: RunId.make("evidence-run"),
  attemptId: RunAttemptId.make("evidence-attempt"),
  turnOrdinal: 1,
  parent: null,
  mode: "prompt",
} as const;

export const testEvidence = (driver: string) =>
  makeRequestEvidence({ ...testEvidenceIdentity, driver }, key);
