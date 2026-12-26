import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { registry } from "./contracts.js";
import { workspaces } from "./fixtures.js";
import { legacyFilmTransport } from "./film.js";
import { movePost, rowsFor, seedMonth, totals } from "./marketing/month.js";

NodeTest.test("workspace fixtures keep the blank workspace empty and the example read-only", () => {
  const [blank, fictional, example] = workspaces;
  NodeAssert.deepEqual(blank.projects, []);
  NodeAssert.equal(fictional.kind, "fictional");
  NodeAssert.equal(example.kind, "read-only");
  NodeAssert.equal(example.projects.length, 4);
  NodeAssert.ok(
    workspaces.every(
      (workspace) =>
        new Set(workspace.projects.map((project) => project.id)).size === workspace.projects.length,
    ),
  );
});

NodeTest.test("each extension family rejects duplicate IDs", () => {
  for (const family of ["screens", "sources", "actions", "recipes"]) {
    NodeAssert.throws(
      () => registry([{ [family]: [{ id: "an-id" }, { id: "an-id" }] }]),
      /duplicate/,
    );
  }
});

NodeTest.test(
  "native film input and legacy receipts translate through injected routes",
  async () => {
    const sha = "a".repeat(40);
    const before = "b".repeat(40);
    const path = "Tools/Scenarios/preview_test.json";
    const adapter = legacyFilmTransport(
      {
        enqueue: async (job) => {
          NodeAssert.deepEqual(job, {
            kind: "film",
            sha,
            before,
            scenarioPath: path,
            who: "fixture",
          });
          return { id: "one", state: "pending" };
        },
        lookup: async (id) => ({
          id,
          state: "done",
          artifact: id === "one" ? "review-123" : "C:/private/film.mp4",
        }),
      },
      new Map([["demo", path]]),
      "fixture",
    );
    NodeAssert.deepEqual(
      await adapter.submit({ scenario: "demo", revision: sha, baseRevision: before }),
      { id: "one", state: "queued" },
    );
    NodeAssert.deepEqual(await adapter.status("one"), {
      id: "one",
      state: "ready",
      artifact: "review-123",
    });
    NodeAssert.equal((await adapter.status("other")).state, "failed");
    await NodeAssert.rejects(
      adapter.submit({ scenario: "missing", revision: sha, baseRevision: before }),
    );
    await NodeAssert.rejects(adapter.submit({ scenario: "demo", revision: sha }));
  },
);

NodeTest.test(
  "schedule changes preserve siblings and reject conflicts, holds and published items",
  () => {
    const month = seedMonth();
    const posts = rowsFor(month, "posts");
    const scheduled = posts.find((row) => row.post.at === "2026-09-13T08:00");
    const held = posts.find((row) => row.cut.hold === "Stalled");
    const snapshot = JSON.stringify(month);
    for (const row of [posts[0], held]) NodeAssert.ok(movePost(month, row, "2026-09-25T10:00"));
    for (const at of ["2026-09-14T08:00", "2026-09-12T12:00", "2026-09-31T25:00", ""]) {
      NodeAssert.ok(movePost(month, scheduled, at));
    }
    NodeAssert.equal(JSON.stringify(month), snapshot);
    const original = scheduled.post.at;
    NodeAssert.equal(movePost(month, scheduled, "2026-09-19T18:30"), "");
    NodeAssert.deepEqual(
      scheduled.cut.posts.map((p) => p.at),
      ["2026-09-19T18:30", "2026-09-13T08:35", "2026-09-13T09:10"],
    );
    NodeAssert.equal(movePost(month, scheduled, original), "");
    NodeAssert.equal(JSON.stringify(month), snapshot);
  },
);

NodeTest.test("both month sizes have complete lineages and no channel double bookings", () => {
  for (const n of [30, 1000]) {
    const month = seedMonth(n);
    const posts = rowsFor(month, "posts");
    NodeAssert.equal(new Set(month.map((s) => s.product)).size, 4);
    NodeAssert.equal(new Set(rowsFor(month, "cuts").map((r) => r.cut.id)).size, n * 4);
    NodeAssert.equal(totals(month).posts, n * 12);
    NodeAssert.equal(new Set(posts.map((r) => r.post.at + r.post.channel)).size, n * 12);
    NodeAssert.ok(
      month.every((s) => s.cuts.every((c) => new Set(c.posts.map((p) => p.channel)).size === 3)),
    );
  }
});
