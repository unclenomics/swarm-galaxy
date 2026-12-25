# Fork survey

How the T3 Code repository is laid out, what Swarm Galaxy changes in it, and how to take in upstream work.

## Layout

| Path                               | What it is                                                                                     | This fork ships it   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------- |
| `apps/server`                      | Effect (TypeScript) server: agents, threads, sign-in, HTTP and WebSocket. Serves the web app.  | Yes                  |
| `apps/web`                         | React app (Vite, TanStack Router): the interface of both the browser and the desktop app.      | Yes                  |
| `apps/desktop`                     | Electron shell around the server and web app, packaged with electron-builder.                  | Windows and Linux    |
| `apps/mobile`, `apps/mobile-nitro` | React Native phone app.                                                                        | No                   |
| `apps/marketing`, `apps/docs`      | Websites.                                                                                      | No                   |
| `packages/*`                       | Shared contracts, client runtime, agent providers, source control, secrets.                    | As the apps use them |
| `native/*`                         | Rust and C helpers: resource monitor, Linux screen capture, browser secrets, terminal, speech. | As the build needs   |
| `infra/*`                          | T3's relay and build cache.                                                                    | No                   |
| `scripts/`                         | Dev runner, checks and desktop packaging (`build-desktop-artifact.ts`).                        | Build only           |

The workspace uses pnpm and [Vite+](https://viteplus.dev) (`vp`), with the Node version pinned in `package.json`. `vp pack` bundles the server and the desktop main process, Vite builds the web app, and `scripts/build-desktop-artifact.ts` stages the result and runs electron-builder.

Upstream's release workflow runs on T3's own runners with T3's signing secrets, so the fork has its own [`galaxy-desktop.yml`](../../.github/workflows/galaxy-desktop.yml). Upstream's release and publish jobs only run in T3's own repository. Its pull request jobs that would wait for T3's runners are turned off in the fork's Actions settings.

## What the fork changes

**The board on the server.** `apps/server/src/galaxy/` passes a local board through at `/galaxy-board` to users who may operate the server, and rewrites the board's addresses to match. It touches `server.ts`, adds the route prefix in `packages/shared/src/devProxy.ts`, and adds a `galaxyBoard` capability (`packages/contracts`, `ServerEnvironment.ts`) so the web app offers only servers that serve a board.

The board is passed through, not ported into React: it lives outside this public repository, keeps working on its own address, and reuses T3's sign-in. The cost is that the Galaxy view is a frame with the board's own look, and only computers that run the board have one.

**The view in the web app.** `apps/web/src/components/galaxy/`, `state/galaxy.ts`, `routes/_chat.galaxy.tsx`, a sidebar item, a command palette entry and their translations. The chat sidebar renders the thread's own chat view.

**Name and art.**

- `scripts/lib/galaxy-brand.ts` renames "T3 Code" to "Swarm Galaxy" while the web and desktop apps are built, so the source keeps upstream's strings and merges stay small. It rewrites bundled code and translation catalogs, and keeps sentences that mean T3's own phone app or GitHub App, or a name the server sets. Tests see upstream's strings.
- `assets/galaxy/`, `scripts/lib/brand-assets.ts`, `apps/web/public/` and `T3Wordmark.tsx` hold the fork's art.
- App ids, profile folders and package names are in `scripts/build-desktop-artifact.ts` and `apps/desktop/src/app/`. The `~/.t3` data folder, `T3CODE_*` variables, `t3code://` links and the `t3` command are unchanged.

## Syncing from upstream

For the complete patch inventory, conflict playbook, CI/OOT guardrails, and post-sync verification checklist (including Linux AppImage builds in `gedeb`), see [docs/upstream-sync.md](../upstream-sync.md). For the Windows installer (why it needs this fork's shell, how it is built, and what is not yet verified on Windows), see [WINDOWS-BUILD.md](./WINDOWS-BUILD.md).

The repository has two remotes: `origin` is this fork, `upstream` is `https://github.com/pingdotgg/t3code.git`.

```sh
git fetch upstream
git switch -c sync/upstream-YYYYMMDD origin/main
git merge upstream/main
vp i
vp run check:changed
vp run --filter t3 build
```

Then search `apps/web/dist` for `T3 Code`. Each remaining use should mean one of T3's own products; if one means this app, extend `galaxy-brand.ts`. Build a desktop package, open the Galaxy view, and open a pull request into `main`. Merge upstream in rather than rebasing the fork, so each conflict is settled once.

Where conflicts are likely:

- `README.md`, `apps/web/public/`, `T3Wordmark.tsx`, `brand-assets.ts`: keep the fork's version.
- `build-desktop-artifact.ts` and `apps/desktop/src/app/`: take upstream's change and keep the fork's names.
- `apps/web/src/routeTree.gen.ts`: take either side; the build regenerates it.
- Translation catalogs: merge, then run `vp run i18n:generate` and `vp run i18n:check`.

A sync can add new upstream workflows, which arrive turned on. Turn off any that wait for runners this fork does not have.
