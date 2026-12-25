# Windows build of Swarm Galaxy (the Steam Deck twin)

Swarm Galaxy on Windows is the same two pieces as on the Steam Deck: this fork's desktop shell
(Electron app + the T3 server it starts) and the Gravity Engine webapp, which the shell loads
out-of-tree. This page records how the Windows build is produced and how the pieces fit together.

Status on 2026-12-25: the Windows x64 installer **builds** (cross-built on the Steam Deck from
`ef92e425e57`, payload validated at 79 files against the 90-file limit). **Install, launch and
sign-in on a Windows PC are not verified yet.** Steps marked "unverified on Windows" come from the
code and from the working Steam Deck setup, not from a Windows run.

## Why the shell must be this fork

Stock T3 Code can load a custom frontend (View → Use Custom Frontend…, see
[custom-frontends.md](../user/custom-frontends.md)), so it can load the GE webapp. It cannot show
the Galaxy view, though:

- The Galaxy view is offered only to servers that advertise `galaxyBoard`
  (`apps/web/src/components/galaxy/galaxyShell.ts`, `environmentSupportsGalaxyBoard`).
- Only this fork's server advertises it (`apps/server/src/environment/ServerEnvironment.ts`), and
  only when the board origin resolves (`SWARM_GALAXY_BOARD_URL`, default `http://127.0.0.1:8766`).
- The board itself is served through this fork's server at `/galaxy-board/*`
  (`apps/server/src/galaxy/GalaxyBoardProxy.ts`), which shares the T3 sign-in. The board has no
  sign-in of its own.

A build of this fork therefore ships the board proxy; a stock T3 install with the GE webapp as its
frontend shows the ordinary T3 UI without the Galaxy view.

## Serve the board (already running on the board host)

The board is the Swarm Galaxy tracker's `galaxy_server.py`, on the machine that hosts the tracker:

```sh
python -B galaxy_server.py --port 8766 --interval 5
```

It listens on `127.0.0.1:8766` by default, which is also the fork server's default
`SWARM_GALAXY_BOARD_URL`. A shell on another machine (the Steam Deck) reaches it over an SSH
reverse tunnel; nothing in the installer points at a board.

## Build the Windows x64 installer on the Steam Deck (verified)

Run inside the Debian distrobox used for the Linux AppImage (`gedeb`). Two one-time tools are
needed, because the Windows helper binary is compiled for Windows:

```sh
sudo apt-get install -y --no-install-recommends clang lld
rustup target add x86_64-pc-windows-msvc
cargo install cargo-xwin --locked
```

Then, from a clean checkout of this repository:

```sh
pnpm install --frozen-lockfile            # installs vp
vp install --filter=@t3tools/desktop... --filter=t3... --filter=@t3tools/scripts...
cargo xwin build --locked --release \
  --manifest-path native/resource-monitor/Cargo.toml --target x86_64-pc-windows-msvc
version="$(node -p "const [a,b,c]=require('./apps/desktop/package.json').version.split('.'); [a,b,Number(c)+1].join('.')")"
T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR=true \
  node scripts/build-desktop-artifact.ts \
  --platform win --target nsis --arch x64 \
  --build-version "$version-deckwin.$(date -u +%Y%m%d).1" --verbose
ls -lh release/*.exe
```

`cargo xwin` is the same route the release workflow uses on Windows runners; it cross-compiles
`t3-resource-monitor.exe` for the MSVC target with the C runtime linked statically.
`T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR=true` makes the desktop build use that binary instead of
calling `cargo` itself.

Result on 2026-12-25 (fork `ef92e425e57`, 8 cores, about 4 minutes after install):

- `release/Swarm-Galaxy-<version>-x64.exe`, an unsigned NSIS installer (one-click, per-user, no
  administrator prompt) and its `.blockmap`.
- `[desktop-artifact] Validated Windows payload (79 files, 38 sidecar files)`, under the 90-file
  limit in `WINDOWS_PACKAGED_PAYLOAD_FILE_LIMIT`.
- The bundle self-check and the packaged-runtime probe are skipped on a non-Windows host; they run
  when the same command is used on Windows.

## Build on Windows (unverified on Windows)

The same script runs on a Windows host with the usual Rust toolchain and no reuse flag; this is
what `.github/workflows/galaxy-desktop.yml` does when it is dispatched manually:

```sh
node scripts/build-desktop-artifact.ts --platform win --target nsis --arch x64 --build-version "<version>-preview.<YYYYMMDD>.<n>" --verbose
```

An earlier workflow run (51706877796, PR #3 head `0d4e2504f7`) failed on a Windows runner with
`Windows packaged payload contains 362 files; expected at most 90`. The Deck cross-build of
`ef92e425e57` passes at 79 files. The reason for the difference is not confirmed; compare
`release/win-unpacked` from a Windows build with the Deck's 79-file layout before changing the
packaging.

## Install and launch on Windows (unverified on Windows)

The installer is unsigned, so Windows shows an unknown-publisher warning: choose **More info → Run
anyway**. It installs as **Swarm Galaxy** with its own app id
(`io.github.unclenomics.swarmgalaxy`), install folder (under `%LOCALAPPDATA%\Programs\`), Start
menu entry and profile folder (`%APPDATA%\swarm-galaxy`). The Windows build config passes no link
scheme to the installer (`scripts/build-desktop-artifact.ts` sets `protocols` for macOS only), so
it should leave the `t3code://` links that T3 Code registers alone; check that on the first install.

To keep the everyday T3 Code install out of the picture, start Swarm Galaxy with its own T3 home
and port, the same way the Steam Deck tile starts it (put the two `set` lines in a shortcut to the
installed `Swarm Galaxy.exe`):

```bat
set T3CODE_HOME=%USERPROFILE%\swarm-galaxy-home
set T3CODE_PORT=3774
```

Without `T3CODE_HOME` the server state lives in the shared `%USERPROFILE%\.t3` folder that T3 Code
also uses (`resolveBaseDir` in `apps/server/src/os-jank.ts`). One thing is shared by design: on
first launch the app copies the `Local State` preferences file from the T3 Code profile
(`%APPDATA%\t3code-v2`, falling back to `t3code`) into its own profile
(`apps/desktop/src/app/DesktopUserData.ts`). It reads that file; it does not write to the T3 Code
profile. How the Windows build picks its T3 home when it runs its server through WSL has not been
checked.

## Load the GE webapp out-of-tree (unverified on Windows)

The installer already contains the webapp built from the same commit. To load a different build
without reinstalling, use **View → Use Custom Frontend…** and pick the folder that holds
`index.html` (an `apps/web/dist` from a fork checkout, or a deployed GE bundle), or write the
folder into `%APPDATA%\swarm-galaxy\desktop-settings.json`:

```json
{ "customFrontend": { "directory": "D:\\path\\to\\ge-webapp\\dist" } }
```

## What a Windows proof still needs to show

1. The installer finishes and Swarm Galaxy starts.
2. Sign-in completes in the Swarm Galaxy window.
3. The Galaxy view loads the board and the chat sidebar opens and sends messages.
4. The everyday T3 Code is unchanged: same version, still signed in, its threads intact.
