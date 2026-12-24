<p align="center">
  <img src="./assets/galaxy/web-icon-192x192.png" width="96" height="96" alt="Swarm Galaxy icon" />
</p>

<h1 align="center">Swarm Galaxy</h1>

<p align="center">One app for your coding agents: the chats, and a board that shows the whole swarm.</p>

**Swarm Galaxy is an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code).** It is built from T3 Code's MIT-licensed source and is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.

Chats, agents, worktrees, remote machines, sign-in and the server connection work as they do in T3 Code. The fork adds a **Galaxy** view and its own name and icon.

## The Galaxy view

- Open it from **Galaxy** in the sidebar, or **Open Galaxy** in the command palette.
- It shows your board with the chat in a sidebar beside it. The sidebar starts closed on windows up to 1440 px wide, a Steam Deck included, and opens over the board. Pick any thread in it, or use the arrow button to open that thread in the full chat view.
- The board is **not** part of this repository. It is a separate local web app that you run on the same computer as the server. The server passes it on, to signed-in users only, at `/galaxy-board`.
- The server looks for the board at `http://127.0.0.1:8766`. Set `SWARM_GALAXY_BOARD_URL` to another `http://` address on the same computer, or to `off`.
- The view offers only the connected machines that serve a board.

Anyone who can run agents on the server can also use the board through it, including anything the board can change.

## Run it

Install [Vite+](https://viteplus.dev/guide/), then run `vp i` in the repository root.

| What                    | Command                                         | Also needs                                                             |
| ----------------------- | ----------------------------------------------- | ---------------------------------------------------------------------- |
| Web app and server      | `vp run --filter t3 build`, then `vp run start` |                                                                        |
| Windows installer       | `vp run dist:desktop:win`                       | Rust, Python, Visual Studio Build Tools with the Spectre libraries     |
| Linux AppImage and .deb | `vp run dist:desktop:linux`, on Linux           | Rust, a C compiler, make, `libsecret-1-dev`, `pkg-config`, ImageMagick |
| Development             | `vp run dev` or `vp run dev:desktop`            | See [development](./docs/operations/00_development.md)                 |

Desktop packages land in `release/`. The [desktop workflow](./.github/workflows/galaxy-desktop.yml) builds unsigned Windows and Linux packages for pull requests and `main`; download them from the run's page.

**Steam Deck:** run the Linux build inside a Distrobox container in your home folder, since SteamOS keeps its system partition read-only. The container needs the usual Electron libraries (NSS, NSPR, GTK 3).

**iPhone:** open the web app in Safari over your network or Tailscale and pick **Galaxy**. The T3 Code phone app can connect for chat, but it has no Galaxy view.

### Next to an existing T3 Code

Swarm Galaxy uses the same data folder as T3 Code (`~/.t3`), so your threads and projects carry over. On Linux you may have to pair saved machines again. Don't run both at once on that folder, and expect that an older T3 Code may not open it after Swarm Galaxy has upgraded its database. To keep them apart, set `T3CODE_HOME` to another folder before you start Swarm Galaxy.

## Add a Linux machine as a worker

Any Linux machine can take on work. It needs a server and the agent tools.

1. Install a server on it. A stock T3 Code server is enough, because a worker only runs agents: `curl -fsSL https://t3.codes/install.sh | sh`, then `t3 service install`. Keep it close to the version this fork was last synced to.
2. Install the agent tools you use (Claude Code, Codex, OpenCode) and sign each one in on that machine.
3. In Swarm Galaxy, add it under **Settings → Environments** with a pairing link from `t3 pair` (over your network or Tailscale), or link it so agents can hand work to it. See [remote access](./docs/user/remote-access.md).

Give a small machine one job at a time. On a Steam Deck, install inside a Distrobox container, keep the Deck awake and plugged in while it works, and don't queue work while someone is playing on it.

## Usage data, T3's online services and updates

- T3 Code's usage reporting is unchanged: at the default **Minimal** level, usage events (no prompts or file contents) go to **T3 Tools**. Turn it off in **Settings → General → Privacy & telemetry**. See [telemetry](./docs/user/telemetry.md).
- **T3 Connect**, T3's hosted relay and sign-in, is not set up in these builds. Pair over your network or Tailscale instead.
- There is no automatic update; install newer builds by hand. Don't update a Swarm Galaxy server with `t3 update` or `t3 service install`: both fetch T3's release, which has no Galaxy view.

## Not done yet

- The phone app has no Galaxy screen.
- Messages written by the server and the `t3` command line still say "T3 Code".
- The builds are unsigned, so Windows warns before running the installer.
- Upstream's phone app, marketing site, documentation and brand files are still in the source tree. This fork does not build or ship them; replace them before you publish anything built from them.

## Taking in upstream changes

See [syncing from upstream](./docs/galaxy/FORK-SURVEY.md#syncing-from-upstream).

## License

[MIT](./LICENSE), as for T3 Code, with its copyright notice kept. The T3 Code name and logos belong to T3 Tools, Inc. and are not covered by that license; see [TRADEMARK.md](./TRADEMARK.md).
