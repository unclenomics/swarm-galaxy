import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE provider_request_evidence (
      sequence INTEGER PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      capture_id TEXT NOT NULL UNIQUE,
      captured_at INTEGER NOT NULL,
      evidence TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX provider_request_evidence_run ON provider_request_evidence (thread_id, run_id, sequence)`;
});
