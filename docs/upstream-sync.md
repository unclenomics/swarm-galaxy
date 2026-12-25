# Upstream sync runbook (`pingdotgg/t3code` → `unclenomics/swarm-galaxy`)

How Swarm Galaxy stays synchronized with upstream [T3 Code](https://github.com/pingdotgg/t3code) without losing fork features, branding, CI safeguards, or Steam Deck / Linux stability.

See also [docs/galaxy/FORK-SURVEY.md](./galaxy/FORK-SURVEY.md) for the high-level repository map, [docs/galaxy/STEAM-DECK-CONTROLS.md](./galaxy/STEAM-DECK-CONTROLS.md) for controller specifics, and [docs/galaxy/WINDOWS-BUILD.md](./galaxy/WINDOWS-BUILD.md) for the Windows x64 installer.

---

## 1. Patch inventory vs upstream `pingdotgg/t3code`

Current upstream base on `main`: `dd490d9190` (`v0.1.18-nightly.20261224.6720` + 10 commits).

| PR / Branch                                             | Ticket(s)                      | Status                | Commits                                           | Summary & owned paths                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------- | ------------------------------ | --------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR #5 (`ge082/ci-cleanup` → `main`)                     | GE-082                         | Merged (`22ac5ec1a2`) | 1                                                 | Converts 23 upstream PR/push/schedule/compile/preview/policy workflows under `.github/workflows/` to `workflow_dispatch`-only, leaving only `Agent context budget` (~11 s) on PRs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| PR #1 (`galaxy/fork-skeleton-1224` → `main`)            | GE-063 (base), Galaxy skeleton | Open (draft)          | `1b7cf890e2`..`257cc4d726` + PR #6 (`f132d2992d`) | **Server board proxy:** `apps/server/src/galaxy/*`, `apps/server/src/server.ts`, `apps/server/src/environment/ServerEnvironment.ts`, `packages/contracts/src/environment.ts`, `packages/shared/src/devProxy.ts` (`/galaxy-board` pass-through + `galaxyBoard` capability). **Web Galaxy view:** `apps/web/src/components/galaxy/*`, `apps/web/src/state/galaxy.ts`, `apps/web/src/routes/_chat.galaxy.tsx`, `apps/web/src/components/CommandPalette.tsx`, `SidebarChrome.tsx`, `mainAppLocation.ts`, i18n catalogs. **Branding (`ddde143666`):** `scripts/lib/galaxy-brand.ts`, `scripts/lib/brand-assets.ts`, `scripts/build-desktop-artifact.ts`, `assets/galaxy/*`, `apps/web/public/*`, `T3Wordmark.tsx`, `standalone-page.tsx`, `apps/desktop/package.json`, `apps/desktop/resources/linux/io.github.unclenomics.swarmgalaxy.metainfo.xml`, `apps/desktop/src/app/{DesktopEarlyElectronStartup,DesktopEnvironment,DesktopUserData}.ts`, `apps/desktop/gnome-extension/metadata.json`. **Desktop workflow:** `.github/workflows/galaxy-desktop.yml` (set manual-only in PR #6). **Initial gamepad nav:** `apps/web/src/lib/gamepadNav.ts`, `apps/web/src/appInit.tsx`. **Docs:** `README.md`, `docs/galaxy/FORK-SURVEY.md`. |
| PR #2 (`claude/ge058-gamepad-1224` → PR #1)             | GE-058                         | Open (draft)          | `4cdce3da66`, `fdd4377e4f`                        | Steam Deck gamepad browser tests (`apps/web/src/lib/gamepadNav.browser.test.ts`), standard-mapping pad preference over raw Steam Controller (`gamepadNav.ts`), and `docs/galaxy/STEAM-DECK-CONTROLS.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| PR #3 (`ge072/antigravity-steam-ld-preload` → PR #2)    | GE-072                         | Open (draft)          | `0d4e2504f7`                                      | Strips Steam's `gameoverlayrenderer.so` from `LD_PRELOAD` before spawning Antigravity helpers/usage probes (`apps/server/src/provider/antigravityAuthSupport.ts` + `.test.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| PR #4 (`helium/ge086-opencode-provider-filter` → PR #3) | GE-086                         | Open (ready)          | `d2927c2a9d`                                      | Adds optional `allowedProviders: string[]` on `OpenCodeSettings`, filters v1/v2 catalogs and usage limits, enforces refusal on `ensureThread`/`startTurn`, and exposes `subProvider` in `orchestrator_capabilities` (`packages/provider-opencode/*`, `packages/contracts/src/orchestratorMcp.ts`, `apps/server/src/mcp/OrchestratorMcpService.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| PR #7 (`neon/ge059-ge062-ge063-linux` → PR #4)          | GE-059, GE-062, GE-063         | Open (draft)          | Stacked on `d2927c2a9d`                           | **GE-059:** Collapsible small-screen panels (`<=1280x800`) with per-window `localStorage` persistence, docked one-click/gamepad-focusable panel rail, and gamepad Select reopen (`smallScreenPanels.ts`, `SmallScreenPanelRail.tsx`, `ui/sidebar.tsx`, `AppSidebarLayout.tsx`, `PanelLayoutControls.tsx`, `ChatView.tsx`, `ChatCanvas.tsx`, `ThreadDetailsCard.tsx`, `useRightPanelActions.ts`, `useChatTerminalActions.ts`, `ChatTerminalDrawers.tsx`, `PersistentThreadTerminals.tsx`, `gamepadNav.ts`). **GE-063:** Fixes translation brand leak in `scripts/lib/galaxy-brand.ts` + test, sets default desktop window bounds to `1200x800` in `DesktopAppSettings.ts`, keeps `LICENSE` and upstream copyright notices intact. **GE-062:** This runbook (`docs/upstream-sync.md`).                                                                                                                                                                                                                                                                                                                                                                                                                                            |

### Stack hygiene note

PR #6 (`f132d2992d`) merged into `galaxy/fork-skeleton-1224` after PRs #2–#4 branched from `257cc4d726`. When landing the stack into `main`, merge bottom-up (PR #1 → #2 → #3 → #4 → #7) without force-pushing; any branch carrying the pre-PR-#6 `.github/workflows/galaxy-desktop.yml` must keep PR #6's `workflow_dispatch`-only triggers.

---

## 2. Deliberate sync cadence & branch strategy

- **Remotes:** `origin` is `https://github.com/unclenomics/swarm-galaxy.git`; `upstream` is `https://github.com/pingdotgg/t3code.git`.
- **Cadence:** Sync on a **deliberate weekly cadence** (or out-of-band for a targeted security/provider/Linux fix). Never sync opportunistically inside a feature PR.
- **Merge, never rebase the fork:** Always merge `upstream/main` into a dedicated sync branch (`sync/upstream-YYYYMMDD`) cut from `origin/main` so each conflict is resolved once and open stacked branches do not need history rewrites.
- **Target platform priority:** Linux `x86_64` AppImage (Steam Deck Desktop Mode & Game Mode at `1280x800`) is the primary verification target.

Standard sync sequence:

```sh
git fetch upstream main
git fetch origin main
git switch -c sync/upstream-$(date -u +%Y%m%d) origin/main
git merge --no-ff upstream/main
```

After resolving conflicts (Section 3) and passing the post-sync checklist (Section 4), open a PR from `sync/upstream-YYYYMMDD` into `main` on `unclenomics/swarm-galaxy`.

---

## 3. Conflict playbook & what never to merge blindly

### Never merge blindly

1. **CI workflows (`.github/workflows/**`, GE-082).**
   - All compile, desktop build, preview deploy, and upstream PR-policy workflows are **`workflow_dispatch`-only** in this fork. Only `Agent context budget` runs on pull requests.
   - Upstream syncs frequently add or edit `.github/workflows/*.yml` files, which arrive with `pull_request` / `push` / `schedule` triggers enabled and depend on T3's Blacksmith runners or secrets.
   - **Rule:** After merging `upstream/main`, audit `git diff origin/main -- .github/workflows/` and strip `pull_request`, `push`, `schedule`, and `workflow_run` triggers from every workflow except `agent-context-budget.yml` (including `.github/workflows/galaxy-desktop.yml`).
2. **Swarm Galaxy branding & legal notices (GE-063).**
   - Keep fork branding in `README.md`, `assets/galaxy/*`, `apps/web/public/*`, `apps/web/src/components/T3Wordmark.tsx`, `apps/web/src/components/sidebar/SidebarChrome.tsx` (`SidebarBrandMark`), `apps/web/src/components/ui/standalone-page.tsx`, `scripts/lib/brand-assets.ts`, `scripts/lib/galaxy-brand.ts`, `apps/desktop/package.json`, `apps/desktop/resources/linux/io.github.unclenomics.swarmgalaxy.metainfo.xml`, `apps/desktop/src/app/{DesktopEarlyElectronStartup,DesktopEnvironment,DesktopUserData}.ts`, `apps/desktop/src/settings/DesktopAppSettings.ts` (`DEFAULT_MAIN_WINDOW_SIZE = { width: 1200, height: 800 }`), and `scripts/build-desktop-artifact.ts`.
   - **Always preserve** upstream `LICENSE` (`Copyright (c) 2026 T3 Tools Inc.`) and `TRADEMARK.md` verbatim.
   - Never rename `~/.t3`, `T3CODE_*` env vars, `t3code://` URL schemes, or the `t3` CLI binary; they keep compatibility with T3 workers and existing data.
3. **Out-of-Tree (OOT) boundary.**
   - The Swarm Galaxy board web app lives outside this public repository (default `http://127.0.0.1:8766`, configured via `SWARM_GALAXY_BOARD_URL` and proxied at `/galaxy-board` by `apps/server/src/galaxy/`).
   - OOT custom webapps load via `apps/desktop/src/app/DesktopCustomFrontend.ts` (local build directory or dev server) without baking private code into the Electron AppImage.
   - **Rule:** Never commit private board source, tokens/keys, or machine-specific `userdata/settings.json` (`providerInstances.*.allowedProviders`) into this repository.

### File-by-file conflict playbook

| Area / File                                                                                                                  | Resolution rule                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.github/workflows/*`                                                                                                        | Keep `workflow_dispatch`-only triggers on everything except `agent-context-budget.yml`.                                                                                                                          |
| `README.md`, `apps/web/public/*`, `T3Wordmark.tsx`, `brand-assets.ts`, `galaxy-brand.ts`                                     | Keep fork versions; if upstream adds new `T3 Code` UI copy or translation patterns, update `scripts/lib/galaxy-brand.ts` + `galaxy-brand.test.ts` rather than editing upstream copy files.                       |
| `scripts/build-desktop-artifact.ts`, `apps/desktop/src/app/*`, `DesktopAppSettings.ts`                                       | Take upstream logic changes, preserve Swarm Galaxy app IDs (`io.github.unclenomics.swarmgalaxy*`), package/artifact names (`Swarm-Galaxy-*`), userData dir (`swarm-galaxy`), and `1200x800` default window size. |
| `apps/web/src/routeTree.gen.ts`                                                                                              | Take either side; run web build/dev so TanStack Router regenerates it cleanly with `/_chat.galaxy.tsx`.                                                                                                          |
| `apps/web/src/i18n/translations/*.json`                                                                                      | Merge both sides, then run `vp run --filter @t3tools/web i18n:generate` and `vp run i18n:check`.                                                                                                                 |
| `apps/web/src/components/{AppSidebarLayout,ChatView,SmallScreenPanelRail}.tsx`, `ui/sidebar.tsx`, `lib/smallScreenPanels.ts` | Keep upstream desktop (`>1280px`) layout changes; preserve `<=1280px` small-screen collapsed defaults, per-window `localStorage` persistence, and `SmallScreenPanelRail`.                                        |
| `apps/web/src/lib/gamepadNav.ts`, `apps/web/src/appInit.tsx`                                                                 | Preserve mouse-first Steam Deck controls (no D-pad focus rings), standard-mapping pad preference, `/galaxy` `sg-deck-action` `postMessage` bridge, and `startGamepadNav({ router })` init call.                  |
| `apps/server/src/provider/antigravityAuthSupport.ts`                                                                         | Keep `withoutSteamOverlayPreload` / `copyAntigravityBaseEnvironment` applied to both ACP spawn and usage environments.                                                                                           |
| `packages/provider-opencode/*`, `packages/contracts/src/orchestratorMcp.ts`, `OrchestratorMcpService.ts`                     | Keep `allowedProviders` filtering across v1/v2 catalogs, `ensureThread`/`startTurn` enforcement, usage-limit scoping, and `subProvider` exposure.                                                                |

---

## 4. Post-sync re-verify checklist

Run all local verification gates before opening or merging the sync PR:

### A. Static checks, i18n, and unit/browser tests

```sh
vp i
vp run check:changed
vp run i18n:check
vp test run \
  scripts/lib/galaxy-brand.test.ts \
  apps/web/src/lib/smallScreenPanels.test.ts \
  apps/web/src/lib/gamepadNav.test.ts \
  apps/server/src/galaxy/GalaxyBoardProxy.test.ts \
  apps/server/src/galaxy/boardRewrite.test.ts \
  apps/server/src/provider/antigravityAuthSupport.test.ts \
  packages/provider-opencode/src/server/OpenCodeRuntime.cliParsers.test.ts \
  packages/provider-opencode/src/server/status.test.ts \
  packages/provider-opencode/src/server/driver.test.ts \
  apps/server/src/provider/Adapters/OpenCode2Adapter.test.ts \
  apps/server/src/mcp/McpHttpServer.test.ts
vp test run \
  apps/web/src/lib/gamepadNav.browser.test.ts \
  apps/web/src/lib/workspaceFocus.browser.test.ts \
  apps/web/src/components/AppSidebarLayout.browser.test.tsx
```

### B. Web + server bundle & branding leak audit

```sh
vp run --filter t3 build
```

Then scan `apps/web/dist` for `T3 Code` (case-sensitive): every remaining occurrence must refer only to T3's own mobile app, GitHub App, or quoted server session revocation copy (`KEPT_SENTENCES` in `scripts/lib/galaxy-brand.ts`). If any UI string or translation leaks `T3 Code` for this app, extend `scripts/lib/galaxy-brand.ts` and add a regression test.

### C. Linux `x86_64` AppImage build in `gedeb` (Steam Deck)

Inside the Deck's Debian Distrobox container (`gedeb`):

```sh
distrobox enter gedeb -- bash -lc '
  set -euo pipefail
  cd ~/src/swarm-galaxy
  git fetch origin
  git checkout <branch-or-sha>
  vp install --filter=@t3tools/desktop... --filter=t3... --filter=@t3tools/scripts...
  version="$(node -p "const [a, b, c] = require(\"./apps/desktop/package.json\").version.split(\".\"); [a, b, Number(c) + 1].join(\".\")")"
  node scripts/build-desktop-artifact.ts \
    --platform linux \
    --target AppImage \
    --arch x64 \
    --build-version "$version-preview.$(date -u +%Y%m%d).1" \
    --verbose
  ls -lh release/*.AppImage
'
```

### D. Runtime verification checklist

- [ ] **Linux AppImage launch (`1280x800` & `1200x800`):** Starts cleanly in Desktop Mode and Game Mode; window title/icon show **Swarm Galaxy**; all 4 shell panels (main sidebar, right panel, thread details, terminal drawer) start collapsed on first open, toggle cleanly via topbar or right-edge rail, and persist per window across reload. Desktop viewports (`>1280px`) retain default expanded sidebar/details layout.
- [ ] **OOT webapp loading & Galaxy board:** `DesktopCustomFrontend` directory/server reload works without rebuilding Electron; `/galaxy` loads the local board through `/galaxy-board` only for environments advertising `galaxyBoard: true`.
- [ ] **Steam Deck mouse-first controls:** With Steam Input set to _Gravity Engine (Mouse-First)_ (`controller_neptune_gravity_engine.vdf`), right trackpad + left stick move the cursor (press / L3 = Left Click, D-pad Right / R3 = Right Click), right stick scrolls the hovered container or `/galaxy` iframe, L1/R1 & L2/R2 switch tabs/subtabs, and all 10 hotkeys (`D↑`, `D↓`, `D←`, `X`, `Y`, `Select`, `L4`–`R5`) forward to `/galaxy` via `sg-deck-action` or trigger T3 shell actions without any D-pad focus rings or OSK popups.
- [ ] **Steam `LD_PRELOAD` (GE-072):** Launching via the Steam tile with Steam's `gameoverlayrenderer.so` in `LD_PRELOAD` succeeds for Antigravity sign-in, model refresh, and session start.
- [ ] **OpenCode `allowedProviders` (GE-086):** Instances configured with `allowedProviders` list only permitted upstream providers, refuse disallowed model slugs before creating a session, scope usage limits correctly, and report `subProvider` in `orchestrator_capabilities`.
