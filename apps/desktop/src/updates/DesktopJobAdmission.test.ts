import * as NodeAssert from "node:assert/strict";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The tracker protocol is exercised against the native filesystem.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The tracker protocol is exercised against the native filesystem.
import * as NodePath from "node:path";
import { it as test } from "@effect/vitest";

import { releaseIdleInstall, reserveIdleInstall } from "./DesktopJobAdmission.ts";

test("reserves only after all job authorities agree and releases after failure", async () => {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "swarm-update-admission-"));
  const jobs = NodePath.join(root, "jobs");
  const job = NodePath.join(jobs, "test-job");
  const installing = NodePath.join(root, "installing");
  try {
    NodeAssert.deepEqual(
      await reserveIdleInstall(root, async () => NodeAssert.fail("the tracker status is unknown")),
      { status: "unknown" },
    );
    await NodeFSP.mkdir(jobs);
    await NodeFSP.mkdir(job);
    NodeAssert.deepEqual(
      await reserveIdleInstall(root, async () => NodeAssert.fail("a tracker job is still running")),
      { status: "busy" },
    );
    await NodeFSP.rmdir(job);

    NodeAssert.deepEqual(await reserveIdleInstall(root, async () => ({ status: "unknown" })), {
      status: "unknown",
    });

    let serverReleased = false;
    const admission = await reserveIdleInstall(root, async () => ({
      status: "idle",
      release: async () => {
        serverReleased = true;
      },
    }));
    if (admission.status !== "reserved") NodeAssert.fail("both authorities reported idle");
    NodeAssert.deepEqual(
      await reserveIdleInstall(root, async () => NodeAssert.fail("another install has the fence")),
      { status: "unknown" },
    );
    await NodeAssert.rejects(NodeFSP.mkdir(installing), { code: "EEXIST" });
    await admission.release();
    NodeAssert.equal(serverReleased, true);

    const retry = await reserveIdleInstall(root, async () => ({
      status: "idle",
      release: async () => {},
    }));
    if (retry.status !== "reserved") NodeAssert.fail("recovery should reopen admission");
    await retry.release();
  } finally {
    await NodeFSP.rm(root, { force: true, recursive: true });
  }
});

test("a replacement app can release its own reservation without removing another install", async () => {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "swarm-update-handoff-"));
  try {
    await NodeFSP.mkdir(NodePath.join(root, "jobs"));
    const idle = async () => ({ status: "idle", release: async () => {} }) as const;
    const first = await reserveIdleInstall(root, idle);
    if (first.status !== "reserved") NodeAssert.fail("could not reserve");
    await releaseIdleInstall(root, "stale");
    NodeAssert.deepEqual(await reserveIdleInstall(root, idle), { status: "unknown" });
    await releaseIdleInstall(root, first.token);
    const retry = await reserveIdleInstall(root, idle);
    if (retry.status !== "reserved") NodeAssert.fail("replacement did not reopen admission");
    await releaseIdleInstall(root, first.token);
    await retry.release();
  } finally {
    await NodeFSP.rm(root, { force: true, recursive: true });
  }
});
