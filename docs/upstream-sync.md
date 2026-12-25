# Upstream sync runbook (`pingdotgg/t3code` → `unclenomics/swarm-galaxy`)

How Swarm Galaxy stays synchronized with upstream [T3 Code](https://github.com/pingdotgg/t3code) without losing platform patches, branding, CI safeguards, out-of-tree (OOT) webapp loading, or Steam Deck / Windows shell stability.

Under the OOT architecture (GE-048 / GE-065), **this fork carries platform patches and thin shell integration only** — Gravity Engine board/backlog content never merges into `unclenomics/swarm-galaxy`. Upstream changes merge **deliberately**, never automatically.

See also [docs/galaxy/FORK-SURVEY.md](./galaxy/FORK-SURVEY.md) for the high-level repository map, [docs/galaxy/STEAM-DECK-CONTROLS.md](./galaxy/STEAM-DECK-CONTROLS.md) for controller specifics, [docs/galaxy/WINDOWS-BUILD.md](./galaxy/WINDOWS-BUILD.md) for the Windows x64 installer, and [docs/NATIVE-GE-ARCHITECTURE.md](./NATIVE-GE-ARCHITECTURE.md) for the native GE contract.

---

## 1. Patch inventory vs upstream `pingdotgg/t3code`

Current upstream base on `main`: `75f84b6b791` (synced 2026-12-25 from `dd490d9190`, +308 upstream commits).

| PR / Branch | Ticket(s) | Status | Merge / Head | Summary & owned paths |
| --- | --- | --- | --- | --- |
| PR #5 (`ge082/ci-cleanup`) | GE-082 | Merged | `22ac5ec1a2c` | Converts 23 upstream PR/push/schedule/compile/preview/policy workflows under `.github/workflows/` to `workflow_dispatch`-only, leaving only `Agent context budget` (~11 s) on PRs. |
| PR #1 (`galaxy/fork-skeleton-1224`) + PR #6 (`ge082/ci-desktop-dispatch`) | GE-053, GE-063 (base), GE-082 | Merged | `ca2508d8b17` | **Server board proxy:** `apps/server/src/galaxy/*`, `apps/server/src/server.ts`, `apps/server/src/environment/ServerEnvironment.ts`, `packages/contracts/src/environment.ts`, `packages/shared/src/devProxy.ts` (`/galaxy-board` pass-through + `galaxyBoard` capability). **Web Galaxy view:** `apps/web/src/components/galaxy/*`, `apps/web/src/state/galaxy.ts`, `apps/web/src/routes/_chat.galaxy.tsx`, `CommandPalette.tsx`, `SidebarChrome.tsx`, `mainAppLocation.ts`, i18n catalogs. **Branding:** `scripts/lib/galaxy-brand.ts`, `scripts/lib/brand-assets.ts`, `scripts/build-desktop-artifact.ts`, `assets/galaxy/*`, `apps/web/public/*`, `T3Wordmark.tsx`, `standalone-page.tsx`, `apps/desktop/package.json`, `apps/desktop/resources/linux/io.github.unclenomics.swarmgalaxy.metainfo.xml`, `apps/desktop/src/app/{DesktopEarlyElectronStartup,DesktopEnvironment,DesktopUserData}.ts`, `apps/desktop/gnome-extension/metadata.json`. **Desktop workflow:** `.github/workflows/galaxy-desktop.yml` (`workflow_dispatch`-only). **Docs:** `README.md`, `docs/galaxy/FORK-SURVEY.md`. |
| PR #2 (`claude/ge058-gamepad-1224`) | GE-058 | Merged | `d409f59d0c5` | Steam Deck gamepad browser tests (`apps/web/src/lib/gamepadNav.browser.test.ts`), standard-mapping pad preference (`gamepadNav.ts`), and `docs/galaxy/STEAM-DECK-CONTROLS.md`. |
| PR #3 (`ge072/antigravity-steam-ld-preload`) | GE-072 | Merged | `c90a6c206c4` | Strips Steam's `gameoverlayrenderer.so` from `LD_PRELOAD` before spawning Antigravity helpers/usage probes (`apps/server/src/provider/antigravityAuthSupport.ts` + `.test.ts`). |
| PR #4 (`helium/ge086-opencode-provider-filter`) | GE-086 | Merged | `ff826baa416` | Adds optional `allowedProviders: string[]` on `OpenCodeSettings`, filters v1/v2 catalogs and usage limits, enforces refusal on `ensureThread`/`startTurn`, and exposes `subProvider` in `orchestrator_capabilities` (`packages/provider-opencode/*`, `packages/contracts/src/orchestratorMcp.ts`, `apps/server/src/mcp/OrchestratorMcpService.ts`). |
| PR #7 (`neon/ge059-ge062-ge063-linux`) | GE-059, GE-062, GE-063 | Merged | `1289ca9bde3` | **GE-059:** Collapsible small-screen panels (`<=1280x800`) with per-window `localStorage` persistence and docked `SmallScreenPanelRail` (`smallScreenPanels.ts`, `SmallScreenPanelRail.tsx`, `ui/sidebar.tsx`, `AppSidebarLayout.tsx`, `PanelLayoutControls.tsx`, `ChatView.tsx`, `ChatCanvas.tsx`, `ThreadDetailsCard.tsx`, `useRightPanelActions.ts`, `useChatTerminalActions.ts`, `ChatTerminalDrawers.tsx`, `PersistentThreadTerminals.tsx`). **GE-063:** Fixes translation brand leak in `scripts/lib/galaxy-brand.ts` + test, sets default desktop window bounds to `1200x800` in `DesktopAppSettings.ts`, keeps `LICENSE` and upstream copyright notices intact. **GE-062:** Initial upstream sync runbook (`docs/upstream-sync.md`). |
| PR #8 (`neon/deck-mouse-first-controls`) | GE-058 | Merged | `75fdcf8ab79` | Mouse-first Steam Deck controls (no D-pad focus rings), `/galaxy` `sg-deck-action` `postMessage` bridge, and Neptune Steam Input VDF (`apps/web/src/lib/gamepadNav.ts`, `docs/steam-deck-controls.md`, `docs/steam-deck/*`). |
| PR #9 (`neon/ge-first-shell`) | GE-048, GE-065 | Merged | `ad96bcdec9f` | Makes the GE board the default landing view with native T3 chat, threads, and settings wired alongside it. |
| PR #10 (`fix/ge059-rail-topbar-offset`) | GE-059 | Merged | `ef92e425e57` | Offsets `SmallScreenPanelRail` below fixed titlebar controls. |
| PR #11 (`ge060/windows-build`) | GE-060 | Merged | `04530bd1a01` | Documents Windows x64 NSIS cross-build and why Windows needs the fork shell (`docs/galaxy/WINDOWS-BUILD.md`). |
| PR #12 (`native-ge`) | GE-099 | Merged | `91c2777500b` | Native Gravity Engine architecture and typed API contract (`docs/NATIVE-GE-ARCHITECTURE.md`). |
| PR #13 (`feat/ge-chat-voice-magnifier-1225`) | GE-100..GE-106 | Merged | `c6f3a59c6d9` | Embedded Galaxy chat, voice STT/TTS, magnifier, headerless shell, and Linux speech plumbing (`apps/web/src/components/galaxy/*`, `apps/server/src/galaxy/*`, `apps/desktop/src/app/DesktopPreReadyPlatform.ts`). |
| *(Tracked platform patch)* | GE-066 | Open (planned) | — | True per-provider 5hr/weekly `usageLimits` plumbing in the T3 server (ACP Qwen Code usage reporting + per-instance OpenCode windows), kept isolated and upstreamable. Add its exact paths to this table when merged. |

---

## 2. Deliberate sync cadence & branch strategy

- **Remotes:** `origin` is `https://github.com/unclenomics/swarm-galaxy.git`; `upstream` is `https://github.com/pingdotgg/t3code.git`.
- **Cadence:** Sync on a **deliberate weekly cadence** (or out-of-band for a targeted security, provider, or Linux/Windows fix). Never auto-sync and never pull upstream commits opportunistically inside a feature PR.
- **Merge, never rebase the fork:** Always merge `upstream/main` into a dedicated sync branch (`sync/upstream-YYYYMMDD`) cut from `origin/main` using `git merge --no-ff upstream/main`. Never force-push `main` or rebase merged fork history; merging resolves each conflict once and preserves clean merge-base tracking.
- **Target shells:** Every sync must re-verify **both** desktop shells — Linux `x86_64` AppImage (Steam Deck Desktop Mode & Game Mode at `1280x800`) and Windows `x64` NSIS installer (cross-built on Deck or native Windows).

Standard sync sequence:

```sh
git remote get-url upstream >/dev/null 2>&1 || git remote add upstream https://github.com/pingdotgg/t3code.git
git fetch upstream main
git fetch origin main
git switch -c sync/upstream-$(date -u +%Y%m%d) origin/main
git merge --no-ff upstream/main
```

After resolving conflicts (Section 3), auditing `.github/workflows/`, regenerating i18n catalogs if needed, and passing the post-sync re-verify checklist (Section 4), open a PR from `sync/upstream-YYYYMMDD` into `main` on `unclenomics/swarm-galaxy`, wait only for `Agent context budget` (~11 s), and merge.

---

## 3. Conflict playbook & what never to merge blindly

### Never merge blindly

1. **CI workflows (`.github/workflows/**`, GE-082).**
   - All compile, desktop build, preview deploy, and upstream PR-policy workflows are **`workflow_dispatch`-only** in this fork. Only `Agent context budget` (`agent-context-budget.yml`) runs on pull requests.
   - Upstream syncs frequently add or edit `.github/workflows/*.yml` files with `pull_request`, `push`, `schedule`, or `workflow_run` triggers enabled.
   - **Rule:** After merging `upstream/main`, run a trigger audit across `.github/workflows/*.yml` and strip `pull_request`, `push`, `schedule`, and `workflow_run` triggers from every workflow except `agent-context-budget.yml` (including `.github/workflows/galaxy-desktop.yml`).
2. **Swarm Galaxy branding & legal notices (GE-063).**
   - Keep fork branding in `README.md`, `assets/galaxy/*`, `apps/web/public/*`, `apps/web/src/components/T3Wordmark.tsx`, `apps/web/src/components/sidebar/SidebarChrome.tsx` (`SidebarBrandMark`), `apps/web/src/components/ui/standalone-page.tsx`, `scripts/lib/brand-assets.ts`, `scripts/lib/galaxy-brand.ts`, `apps/desktop/package.json`, `apps/desktop/resources/linux/io.github.unclenomics.swarmgalaxy.metainfo.xml`, `apps/desktop/src/app/{DesktopEarlyElectronStartup,DesktopEnvironment,DesktopUserData}.ts`, `apps/desktop/src/settings/DesktopAppSettings.ts` (`DEFAULT_MAIN_WINDOW_SIZE = { width: 1200, height: 800 }`), and `scripts/build-desktop-artifact.ts`.
   - **Always preserve** upstream `LICENSE` (`Copyright (c) 2026 T3 Tools Inc.`) and `TRADEMARK.md` verbatim.
   - Never rename `~/.t3`, `T3CODE_*` env vars, `t3code://` URL schemes, or the `t3` CLI binary; they keep compatibility with T3 workers and existing data.
3. **Out-of-Tree (OOT) boundary (GE-048 / GE-065).**
   - The Swarm Galaxy board web app lives outside this public repository (default `http://127.0.0.1:8766`, configured via `SWARM_GALAXY_BOARD_URL` and proxied at `/galaxy-board` by `apps/server/src/galaxy/`).
   - OOT custom webapps load via `apps/desktop/src/app/DesktopCustomFrontend.ts` (local build directory or dev server) without baking private GE content into the desktop binaries.
   - **Rule:** Never commit private board source, tokens/keys, or machine-specific `userdata/settings.json` (`providerInstances.*.allowedProviders`) into this repository.

### File-by-file conflict playbook

| Area / File | Resolution rule |
| --- | --- |
| `.github/workflows/*` | Keep `workflow_dispatch`-only triggers on everything except `agent-context-budget.yml`. |
| `README.md`, `apps/web/public/*`, `T3Wordmark.tsx`, `brand-assets.ts`, `galaxy-brand.ts` | Keep fork versions; if upstream adds new `T3 Code` UI copy or translation patterns, update `scripts/lib/galaxy-brand.ts` + `galaxy-brand.test.ts` rather than editing upstream copy files. |
| `scripts/build-desktop-artifact.ts`, `apps/desktop/src/app/*`, `DesktopAppSettings.ts` | Take upstream logic changes; preserve Swarm Galaxy app IDs (`io.github.unclenomics.swarmgalaxy*`), package/artifact names (`Swarm-Galaxy-*`), userData dir (`swarm-galaxy`), Linux speech/pre-ready flags, and `1200x800` default window size. |
| `apps/web/src/routeTree.gen.ts` | Take either side; run web build/dev so TanStack Router regenerates it cleanly with `/_chat.galaxy.tsx`. |
| `apps/web/src/i18n/translations/*.json` | Keep both fork Galaxy keys and upstream keys, then run `vp run --filter @t3tools/web i18n:generate` and `vp run i18n:check`. |
| `apps/web/src/components/{AppSidebarLayout,ChatView,SmallScreenPanelRail}.tsx`, `ui/sidebar.tsx`, `lib/smallScreenPanels.ts` | Keep upstream desktop (`>1280px`) layout changes; preserve `<=1280px` small-screen collapsed defaults, per-window `localStorage` persistence, and `SmallScreenPanelRail` topbar offset. |
| `apps/web/src/lib/gamepadNav.ts`, `apps/web/src/appInit.tsx` | Preserve mouse-first Steam Deck controls (no D-pad focus rings), standard-mapping pad preference, `/galaxy` `sg-deck-action` `postMessage` bridge, and `startGamepadNav({ router })` init call. |
| `apps/server/src/provider/antigravityAuthSupport.ts` | Keep `withoutSteamOverlayPreload` / `copyAntigravityBaseEnvironment` applied to both ACP spawn and usage environments (GE-072). |
| `packages/provider-opencode/*`, `packages/contracts/src/orchestratorMcp.ts`, `OrchestratorMcpService.ts` | Keep `allowedProviders` filtering across v1/v2 catalogs, `ensureThread`/`startTurn` enforcement (keep the `disallowedModelMessage` check ahead of upstream session work), usage-limit scoping, and `subProvider` exposure (GE-086). |
| Provider usage-window patches (`GE-066`, once landed) | Preserve per-instance `usageLimits` plumbing (ACP Qwen Code + per-instance OpenCode 5hr/weekly windows) and re-run provider usage tests after every sync. |

---

## 4. Post-sync re-verify checklist

Run all local verification gates before opening or merging the sync PR:

### A. Workflow trigger audit, i18n, and unit tests

```sh
# 1. Confirm no non-dispatch CI triggers snuck in
for f in .github/workflows/*.yml; do
  [ "$f" = ".github/workflows/agent-context-budget.yml" ] && continue
  grep -nE '^\s*(pull_request|push|schedule|workflow_run):' "$f" && echo "FAIL: $f" && exit 1 || true
done

# 2. Install deps, check i18n, and run fork + platform-patch test suites
vp install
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
  apps/server/src/orchestration-v2/Adapters/OpenCode2Adapter.test.ts \
  apps/server/src/mcp/McpHttpServer.test.ts \
  apps/web/src/components/galaxy/galaxyShell.test.ts \
  apps/web/src/components/galaxy/galaxyChat.test.ts \
  apps/web/src/components/galaxy/galaxyMagnifier.test.ts \
  apps/web/src/components/galaxy/galaxyTts.test.ts \
  apps/web/src/components/galaxy/galaxyVoiceInput.test.ts \
  apps/desktop/src/app/DesktopApp.test.ts \
  apps/desktop/src/app/DesktopEarlyElectronStartup.test.ts
```

### B. Web + server bundle & branding leak audit

```sh
vp run --filter t3 build
```

Then scan `apps/web/dist` for `T3 Code` (case-sensitive): every remaining occurrence must refer only to T3's own mobile app, GitHub App, or quoted server session revocation copy (`KEPT_SENTENCES` in `scripts/lib/galaxy-brand.ts`). If any UI string or translation leaks `T3 Code` for this app, extend `scripts/lib/galaxy-brand.ts` and add a regression test.

### C. Both desktop shells (Linux AppImage + Windows x64 NSIS)

Build inside the Deck's Debian Distrobox container (`gedeb`) with `/home/deck/.cargo/bin` on `PATH` (in a dedicated worktree such as `slot-sd2`, never overwriting `/home/deck/galaxy/apps/GravityEngine.AppImage` until verified):

1. **Linux `x86_64` AppImage (Steam Deck shell):**

```sh
distrobox enter gedeb -- bash -lc '
  set -euo pipefail
  export PATH="$PWD/node_modules/.bin:/home/deck/galaxy/node/bin:/home/deck/.cargo/bin:/home/deck/.local/bin:/usr/local/bin:/usr/bin:/bin"
  version="$(node -p "const [a, b, c] = require(\"./apps/desktop/package.json\").version.split(\".\"); [a, b, Number(c) + 1].join(\".\")")"
  node scripts/build-desktop-artifact.ts \
    --platform linux \
    --target AppImage \
    --arch x64 \
    --build-version "$version-sync.$(date -u +%Y%m%d).1" \
    --verbose
  ls -lh release/*-x86_64.AppImage
'
```

2. **Windows `x64` NSIS installer (Windows shell):**

```sh
distrobox enter gedeb -- bash -lc '
  GE060_SKIP_INSTALL=1 /home/deck/galaxy/bin/ge060_build_win.sh "$PWD" /tmp/win-sync-build.log
'
```

Confirm the Windows build logs `Validated Windows payload` (file count under the 90-file limit) and emits `Swarm-Galaxy-*-x64.exe` + `.blockmap`. See [docs/galaxy/WINDOWS-BUILD.md](./galaxy/WINDOWS-BUILD.md) for the one-time `cargo-xwin` toolchain and Windows install smoke test.

### D. Runtime & platform-patch re-verification list

- [ ] **OOT webapp loading (GE-065) on Deck & Windows:** `DesktopCustomFrontend` directory/server reload works without rebuilding Electron; `/galaxy` loads the local board through `/galaxy-board` only for environments advertising `galaxyBoard: true`, showing version and rollback controls.
- [ ] **Provider usage windows patches (GE-066):** Once landed, verify live per-provider 5hr/weekly `usageLimits` for Qwen Code (ACP) and OpenCode instances with no fallback to manual estimates.
- [ ] **Steam `LD_PRELOAD` (GE-072):** Launching via the Steam tile with Steam's `gameoverlayrenderer.so` in `LD_PRELOAD` succeeds for Antigravity sign-in, model refresh, and session start.
- [ ] **OpenCode `allowedProviders` (GE-086):** Instances configured with `allowedProviders` list only permitted upstream providers, refuse disallowed model slugs before creating a session, scope usage limits correctly, and report `subProvider` in `orchestrator_capabilities`.
- [ ] **Linux AppImage shell (`1280x800` & `1200x800`):** Starts cleanly in Desktop Mode and Game Mode; window title/icon show **Swarm Galaxy**; small-screen panels start collapsed and persist per window; desktop viewports (`>1280px`) retain default expanded layout.
- [ ] **Windows NSIS shell (`x64`):** Installer packages cleanly (payload validated) and opens the Swarm Galaxy shell with `/galaxy` + OOT webapp loading on Windows.
- [ ] **Steam Deck mouse-first controls (GE-058):** Right trackpad + left stick move cursor, right stick scrolls hovered container or `/galaxy` iframe, L1/R1 & L2/R2 switch tabs/subtabs, and hotkeys forward via `sg-deck-action` with no D-pad focus rings.

---

## 5. Sync history

| Date (UTC) | Upstream base → head | Commits merged | Conflicts | Verification summary |
| --- | --- | --- | --- | --- |
| 2026-12-25 | `dd490d9190` → `75f84b6b791` | 308 | 13 (`README.md`, `packages/provider-opencode/src/server/v2/adapter.ts`, 11 `apps/web/src/i18n/translations/*.json`) | First post-skeleton deliberate sync (GE-062). 0 CI trigger regressions; `i18n:generate` + `i18n:check` pass; 16/16 fork unit suites (310/310 tests) + 2/2 desktop suites (9/9 tests) pass; `vp run --filter t3 build` pass; 0 brand leaks in `apps/web/dist`; Linux `x86_64` AppImage (`Swarm-Galaxy-0.1.18-sync.20261225.1-x86_64.AppImage`, SHA-256 `db402910cf6e59bf...`) and Windows `x64` NSIS installer (`Swarm-Galaxy-0.1.18-deckwin.20261225.4-x64.exe`, SHA-256 `ef263f81473d0e4f...`, 79 payload files validated) both built and verified in `gedeb`. |
