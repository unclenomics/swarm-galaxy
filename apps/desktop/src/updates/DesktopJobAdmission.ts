// oxlint-disable-next-line effecttsgo/node-builtin-import -- The tracker protocol is exercised against the native filesystem.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The tracker protocol is exercised against the native filesystem.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The tracker protocol is exercised against the native filesystem.
import * as NodePath from "node:path";

type InstallAdmission =
  | { readonly status: "busy" | "unknown" }
  | { readonly status: "reserved"; readonly token: string; readonly release: () => Promise<void> };

export async function releaseIdleInstall(root: string, token: string): Promise<void> {
  if (!NodePath.isAbsolute(root) || !/^[a-f0-9-]{36}$/.test(token)) return;
  const install = NodePath.join(root, "installing");
  try {
    await NodeFSP.unlink(NodePath.join(install, token));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  await NodeFSP.rmdir(install);
}

/** Excludes new tracker jobs until recovery or the replacement app releases the same token. */
export async function reserveIdleInstall(
  root: string,
  reserveServer: () => Promise<
    | { readonly status: "busy" | "unknown" }
    | { readonly status: "idle"; readonly release: () => Promise<void> }
  >,
): Promise<InstallAdmission> {
  if (!NodePath.isAbsolute(root)) return { status: "unknown" };
  const mutex = NodePath.join(root, "admission");
  const install = NodePath.join(root, "installing");
  const token = NodeCrypto.randomUUID();
  let ownsFence = false;
  try {
    await NodeFSP.mkdir(mutex);
    try {
      const jobs = NodePath.join(root, "jobs");
      if (!(await NodeFSP.lstat(jobs)).isDirectory()) return { status: "unknown" };
      if ((await NodeFSP.readdir(jobs)).length > 0) return { status: "busy" };
      await NodeFSP.mkdir(install);
      try {
        await NodeFSP.writeFile(NodePath.join(install, token), "", { flag: "wx" });
      } catch (error) {
        await NodeFSP.rmdir(install).catch(() => undefined);
        throw error;
      }
      ownsFence = true;
    } finally {
      await NodeFSP.rmdir(mutex);
    }
    const server = await reserveServer();
    if (server.status !== "idle") {
      await releaseIdleInstall(root, token);
      return { status: server.status };
    }
    let release: Promise<void> | undefined;
    return {
      status: "reserved",
      token,
      release: () => (release ??= server.release().then(() => releaseIdleInstall(root, token))),
    };
  } catch {
    if (ownsFence) await releaseIdleInstall(root, token).catch(() => undefined);
    return { status: "unknown" };
  }
}
