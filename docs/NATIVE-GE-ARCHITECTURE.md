# Native Gravity Engine Architecture & Typed API Contract

- **Status:** Architecture Specification (GE-099)
- **Integration Branch:** `native-ge` in `unclenomics/swarm-galaxy` (branched from `main` at `ef92e425e5`)
- **Scope:** Replaces `galaxy_server.py` + `galaxy_core.py` + `ge_bundle.py` HTML stitching, the `GalaxyBoardProxy` `/galaxy` iframe, the `-R 8766` / `-L 3774` SSH tunnels in `deck_lane.py`, and the `DesktopCustomFrontend` + `ge_watch.sh` disk-override deployment flow across **PC1 Desktop**, **PC2 Laptop**, and **PC3 Steam Deck**.
- **Migration Track:** GE-100 through GE-106 (incremental cutover on `native-ge`; `main` and daily GE operations stay uninterrupted until full parity).

---

## 1. Executive Summary & Target Invariants

### 1.1 Why the Legacy Stack Is Retired

Gravity Engine currently spans four fragile glue layers bolted around T3 Code:

1. **Monolithic Python HTML stitcher (`galaxy_server.py` + `galaxy_core.py` + `render_galaxy.py` + `ge_bundle.py`):** Concatenates `galaxy_ui/template.html`, `styles.css`, `control_room.css`, `controls.css`, and 45+ vanilla JS files into a single self-contained HTML file with an ~800 KB `window.GALAXY_DATA` payload embedded inline and re-fetched whole every 5 seconds via `GET /galaxy-live.json`.
2. **Embedded `/galaxy` iframe & rewriting proxy (`apps/server/src/galaxy/GalaxyBoardProxy.ts` + `boardRewrite.ts` + `GalaxyPage.tsx`):** Reverse-proxies loopback `http://127.0.0.1:8766`, injects a runtime `fetch`/`XHR`/`window.open` monkey-patch script, rewrites URLs behind a signed path token, and bridges T3 shell chrome and Steam Deck controls over `window.postMessage` (`sg-shell-open`, `sg-board-status`, `sg-deck-action`, `sg-deck-state`).
3. **Ad-hoc SSH tunnels (`deck_lane.py`):** Maintains hidden `ssh -NT -R 127.0.0.1:8766:127.0.0.1:8766` (so the Steam Deck's proxy, `todo_cli.py`, and `tickets.py` reach PC1's Python board) and `ssh -NT -L 127.0.0.1:3774:127.0.0.1:3774` (so PC1 reaches the Deck's T3 server), plus repeated SSH polling (`heartbeat.json`, `deck_shot.sh`, `deck_status.py`, `worker-screen.txt`) and subnet-wide SSH scanning using Windows Devkit RSA keys.
4. **Disk-side frontend overrides (`DesktopCustomFrontend.ts` + `ge_watch.sh` + `ge-watch.timer` + `rebuild_deck_app.sh`):** Hot-swaps `apps/web/dist` out from under the running `GravityEngine.AppImage` via `desktop-settings.json` `customFrontend.directory`, inviting UI/server version skew and bypassing Electron's real updater (`DesktopUpdates`).

### 1.2 Target Native Invariants

- **One codebase, one binary per platform:** `apps/server`, `apps/web`, `apps/desktop`, `packages/contracts`, and `packages/client-runtime` in `unclenomics/swarm-galaxy` ship together as signed/SHA-256-verified Linux x64 AppImage (Steam Deck) and Windows x64 NSIS installer (PC1/PC2).
- **Zero iframes on `/galaxy`:** Every Gravity Engine view renders natively in React/TypeScript inside `apps/web`, sharing T3's real Threads sidebar, `GalaxyChatDock`, Settings route, theme tokens, and mouse-first input stack.
- **Typed Effect services & wire contracts:** All board operations are Effect `Context.Service` methods (`apps/server/src/galaxy/*`) exposed through `@t3tools/contracts` schemas on `WsRpcGroup` (with `RpcAuthorization` scopes) and `EnvironmentHttpApi` (for binary media/uploads and CLI compatibility).
- **Partitioned reactive streams (not 800 KB polling):** Clients subscribe to focused, delta-encoded streams (`galaxy.subscribeControlRoom`, `galaxy.subscribeTickets`, `galaxy.subscribeOps`) with `(eventLogId, seq)` resume cursors; heavy analytics/history tabs load lazily on demand.
- **Zero SSH `-R 8766` / `-L 3774` tunnels:** Multi-machine communication runs exclusively over T3's authenticated client connections (UI ↔ PC1 Authority over LAN / Tailscale / T3 Connect) and T3's authenticated `PeerLinks` (PC1 Authority ↔ PC2 Laptop & PC3 Steam Deck).
- **Zero-downtime CLI coexistence:** `todo/todo.db` stays SQLite WAL with strict locking so existing Python CLIs (`todo_cli.py`, `tickets.py`, `film_queue.py`, `progress.py`, `bugs.py`) continue working seamlessly throughout GE-100..GE-105.

### 1.3 Target Multi-Machine Topology

```mermaid
flowchart LR
    subgraph PC1["PC1 Desktop (Board Authority · Windows x64)"]
        PC1_UI["Native GE App (apps/web + Electron)"]
        PC1_SRV["apps/server (galaxyNativeBoard: true)"]
        PC1_DB["todo.db (WAL) + Config JSONs + Media Outbox"]
        PC1_UNITY["Windows Unity / Heavy Work / SteamCMD Runners"]
        PC1_UI <-->|"Authenticated WS RPC + HTTP Media"| PC1_SRV
        PC1_SRV <--> PC1_DB
        PC1_SRV <--> PC1_UNITY
    end

    subgraph PC2["PC2 Laptop (Worker + Client · Windows x64 · alwaysOn: false)"]
        PC2_UI["Native GE App (apps/web + Electron)"]
        PC2_SRV["apps/server (galaxyWorkerNode: true)"]
        PC2_CLI["Worker Agents / CLI Bridge"]
        PC2_UI <-->|"Local WS RPC"| PC2_SRV
        PC2_CLI <-->|"Loopback CLI / MCP"| PC2_SRV
    end

    subgraph PC3["PC3 Steam Deck (Worker + Client · Linux x64 AppImage · alwaysOn: false)"]
        PC3_UI["Native GE App (1280x800 Dark · Mouse-First)"]
        PC3_SRV["apps/server (galaxyWorkerNode: true)"]
        PC3_CLI["Worker Agents / CLI Bridge"]
        PC3_UI <-->|"Local WS RPC"| PC3_SRV
        PC3_CLI <-->|"Loopback CLI / MCP"| PC3_SRV
    end

    R2["Cloudflare R2 Media Archive (PC1 Proxy Only)"]

    PC2_UI <-->|"Direct T3 Client Connection (LAN / Tailscale / T3 Connect)"| PC1_SRV
    PC3_UI <-->|"Direct T3 Client Connection (LAN / Tailscale / T3 Connect)"| PC1_SRV
    PC1_SRV <-->|"Authenticated PeerLink (/mcp + /api/links/galaxy/*)"| PC2_SRV
    PC1_SRV <-->|"Authenticated PeerLink (/mcp + /api/links/galaxy/*)"| PC3_SRV
    PC1_SRV <-->|"Signed Upload / Fetch"| R2
```

---

## 2. Complete Inventory of Legacy `galaxy_server.py` / `galaxy_core.py` Surface

Audited against the live `gravity-engine-web` (`galaxy_server.py` 1,922 lines, `galaxy_core.py` 2,075 lines, `deck_lane.py` 1,857 lines, `ge_bundle.py` 932 lines) and `_t3-tracker` CLI callers (`todo_cli.py`, `tickets.py`, `worker_context.py`).

### 2.1 Legacy HTTP GET Endpoints

| Legacy Route                                           | Source Module                              | Domain & Summary                                                                                                                                                                                                                                | Native Replacement                                                                |
| :----------------------------------------------------- | :----------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------- |
| `GET /`, `GET /galaxy.html`                            | `ge_bundle.py`, `render_galaxy.py`         | Serves stitched single-file HTML + inline `window.GALAXY_DATA`                                                                                                                                                                                  | **Retire (GE-106)** — native React route `/galaxy` in `apps/web`                  |
| `GET /m`                                               | `galaxy_ui/phone.html`                     | Mobile-optimized static HTML board                                                                                                                                                                                                              | **Retire (GE-106)** — responsive `apps/web` + shared `packages/client-runtime`    |
| `GET /review`                                          | `galaxy_ui/review.html`                    | Standalone video backlog review page                                                                                                                                                                                                            | **Retire (GE-106)** — native Review tab subview (GE-103)                          |
| `GET /galaxy-live.json`                                | `galaxy_core.py`, `refresh_galaxy_live.py` | Monolithic ~800 KB board snapshot (`stars`, `agents`, `events`, `slots`, `film_queue`, `blockers`, `parked_blockers`, `review`, `film_script`, `settings`, `todo_tickets`, `ready_items`, `epics`, `stats`, `autopull`, `slot_watch`, `health`) | `galaxy.subscribeControlRoom` + `galaxy.subscribeTickets` + `galaxy.subscribeOps` |
| `GET /api/health`                                      | `galaxy_server.py`                         | Liveness check (`{ ok, server, pid }`)                                                                                                                                                                                                          | T3 `/.well-known/t3/environment` + `WS_METHODS.serverProbe`                       |
| `GET /api/refresh`                                     | `refresh_galaxy_live.py`                   | Forces synchronous board rebuild and returns live payload                                                                                                                                                                                       | `galaxy.controlRoom.refresh`                                                      |
| `GET /api/sync`                                        | `sync_tracker.py`                          | Full GitHub + worktree + tracker resync                                                                                                                                                                                                         | `galaxy.controlRoom.sync`                                                         |
| `GET /api/inspect?star_id=&slot_id=&thread_id=`        | `galaxy_core.inspect_item`                 | Deep zero-token inspection of a star, slot, or worker thread                                                                                                                                                                                    | `galaxy.controlRoom.inspect`                                                      |
| `GET /api/pause`                                       | `pause.py`                                 | Per-slot pending pause/resume requests                                                                                                                                                                                                          | Included in `galaxy.subscribeControlRoom` (`slots`)                               |
| `GET /api/autopull`                                    | `autopull.py`                              | Gravity Drive armed state, per-machine modes (`off`/`1g`/`3g`), super mode, candidates, blocks, recent history                                                                                                                                  | Included in `galaxy.subscribeControlRoom` (`autopull`)                            |
| `GET /api/spend`                                       | `spend.py`                                 | Spend dial mode (`min`/`avg`/`max`), sync flag, per-machine overrides                                                                                                                                                                           | Included in `galaxy.subscribeControlRoom` (`spend`)                               |
| `GET /api/requeue?only=`                               | `requeue.py`                               | Dry-run plan of stalled/outage/slot-limit tickets eligible for requeue                                                                                                                                                                          | `galaxy.launch.requeuePlan`                                                       |
| `GET /api/quickstart?task=`                            | `quickstart.py`                            | One-click target machine/slot/tier options for a ticket                                                                                                                                                                                         | `galaxy.launch.quickstartOptions`                                                 |
| `GET /api/todo-all`                                    | `todo_bridge.py`                           | Complete ticket list (`todo.db`) in board shape                                                                                                                                                                                                 | `galaxy.subscribeTickets` / `galaxy.tickets.list`                                 |
| `GET /api/todo-show?id=`                               | `todo/store.py`, `bugs.py`                 | Single ticket or group detail + linked open bugs (used by `todo_cli.py`)                                                                                                                                                                        | `galaxy.tickets.get` + `GET /api/galaxy/cli/tickets/:id`                          |
| `GET /api/todo-ready?game=`                            | `todo/store.py`, `claims.py`               | Unblocked ready tickets sorted by sprint + priority (used by `todo_cli.py`)                                                                                                                                                                     | `galaxy.tickets.ready` + `GET /api/galaxy/cli/tickets/ready`                      |
| `GET /api/todo-sprint`                                 | `todo_bridge.py`                           | Sprints, ordered `sprint_items`, and burndown history                                                                                                                                                                                           | `galaxy.subscribeTickets` (`sprints`) + `galaxy.sprints.history`                  |
| `GET /api/groups`                                      | `epics.py`                                 | Epics, sub-groups, progress totals, and wait/job graph                                                                                                                                                                                          | `galaxy.tickets.epics`                                                            |
| `GET /api/bottlenecks`                                 | `bottlenecks.py`                           | Top 5 tickets blocking the most downstream work                                                                                                                                                                                                 | Included in `galaxy.subscribeTickets` (`bottlenecks`)                             |
| `GET /api/cleared?ids=`                                | `tickets.py`                               | Newly unblocked downstream tickets after review approval                                                                                                                                                                                        | `galaxy.tickets.cleared`                                                          |
| `GET /api/attach/<tid>/<name>`                         | `todo_bridge.py`                           | Static image attachment for a ticket                                                                                                                                                                                                            | `GET /api/galaxy/media/attachment/:ticketId/:filename`                            |
| `GET /api/tickets-status`                              | `tickets.py`                               | Pending reviews and open blockers (used by `tickets.py status`)                                                                                                                                                                                 | `galaxy.reviews.status` + `GET /api/galaxy/cli/tickets/status`                    |
| `GET /api/review-clip?task=&i=`                        | `tickets.py`                               | Range-streamed MP4 review clip (local or R2-fetched)                                                                                                                                                                                            | `GET /api/galaxy/media/review-clip` (signed + Range 206)                          |
| `GET /api/review-thumb?task=&i=`                       | `tickets.py`                               | JPEG/PNG thumbnail preview for review clip                                                                                                                                                                                                      | `GET /api/galaxy/media/review-thumb`                                              |
| `GET /api/review/index`                                | `review_portal.py`                         | Full video backlog index (local outbox + R2 objects + auto-upload flag)                                                                                                                                                                         | `galaxy.reviews.portalIndex`                                                      |
| `GET /api/review/clip?id=`                             | `review_portal.py`                         | Range-streamed MP4 from indexed video backlog                                                                                                                                                                                                   | `GET /api/galaxy/media/portal-clip`                                               |
| `GET /api/film-log?id=`                                | `film_queue.py`                            | Plain-text tail (last 200 KB) of a film/build job log                                                                                                                                                                                           | `galaxy.heavyWork.jobLog`                                                         |
| `GET /api/film-clip?id=`                               | `galaxy_core.film_clip_path`               | Range-streamed MP4 for a completed film queue job                                                                                                                                                                                               | `GET /api/galaxy/media/film-clip`                                                 |
| `GET /api/build/plan`                                  | `film_queue.py`                            | Target capabilities, machine eligibility, default build options                                                                                                                                                                                 | `galaxy.heavyWork.buildPlan`                                                      |
| `GET /api/build/commits?target=&ref=`                  | `film_queue.py`, `release.py`              | Commit list / diff count since last staged Steam build                                                                                                                                                                                          | `galaxy.heavyWork.buildCommits`                                                   |
| `GET /api/build/history`                               | `builds.py`                                | Past builds list with artifact metadata & sizes                                                                                                                                                                                                 | `galaxy.heavyWork.buildHistory`                                                   |
| `GET /api/build/detail?id=`                            | `builds.py`                                | Detailed manifest & logs for one build                                                                                                                                                                                                          | `galaxy.heavyWork.buildDetail`                                                    |
| `GET /api/release`, `/plan`, `/log`                    | `release.py`                               | Steam staging release rows, preflight plan, and plain-text release log                                                                                                                                                                          | `galaxy.heavyWork.releaseState`, `.releasePlan`, `.releaseLog`                    |
| `GET /api/models?refresh=1`                            | `modeltiers.py`                            | Work bucket rankings (`plan`/`art`/`code`/`simple`), T3 catalog, `project_workers`, provider health matrix                                                                                                                                      | `galaxy.routing.getModels`                                                        |
| `GET /api/models/simulate?task=&machine=`              | `modeltiers.py`                            | Live routing simulator across all task types × all machines                                                                                                                                                                                     | `galaxy.routing.simulate`                                                         |
| `GET /api/providers/power`                             | `provider_power.py`                        | Per-provider on/off switches                                                                                                                                                                                                                    | Included in `galaxy.subscribeControlRoom` (`providerPower`)                       |
| `GET /api/model-context?machine=&project=&task=&plan=` | `worker_context.py`                        | Per-machine worker context config, provision manifest, rendered prompt block, or provision plan                                                                                                                                                 | `galaxy.routing.getWorkerContext`, `.previewContext`, `.provisionPlan`            |
| `GET /api/context-doc?name=`                           | `galaxy_server.py`                         | Serves `AGENTS.md` / `battlepopesagents.md` / `assignments.md` raw markdown                                                                                                                                                                     | `galaxy.routing.readContextDoc` (allowlisted)                                     |
| `GET /api/obs`, `GET /api/obs/lights`                  | `obs.py`                                   | Full observability payload and top-bar service status lights                                                                                                                                                                                    | `galaxy.telemetry.obs`, `galaxy.subscribeControlRoom` (`lights`)                  |
| `GET /api/serverdash?force=1`                          | `server_dash.py`                           | Testuna / SV2D server status, client release versions, disk cleanup scan                                                                                                                                                                        | `galaxy.telemetry.serverDash`                                                     |
| `GET /api/discord`                                     | `server_dash.py`                           | Discord channel feed snapshots (Comms drawer)                                                                                                                                                                                                   | `galaxy.telemetry.discordFeeds`                                                   |
| `GET /api/triage`                                      | `triage.py`                                | System triage warnings & dismissed keys                                                                                                                                                                                                         | `galaxy.telemetry.triage`                                                         |
| `GET /api/ticker`                                      | `ticker.py`                                | Per-PC "are we cooking?" AI health summary lines                                                                                                                                                                                                | Included in `galaxy.subscribeControlRoom` (`ticker`)                              |
| `GET /api/heat`                                        | `efficiency.py`                            | Activity heatmap / weather gauge data                                                                                                                                                                                                           | `galaxy.telemetry.heat`                                                           |
| `GET /api/efficiency?hours=`                           | `efficiency.py`                            | Slot utilization & throughput time-series                                                                                                                                                                                                       | `galaxy.telemetry.efficiency`                                                     |
| `GET /api/pulse`                                       | `pulse.py`                                 | Live token/turn pulse metrics                                                                                                                                                                                                                   | `galaxy.telemetry.pulse`                                                          |
| `GET /api/analysis`                                    | `analysis.py`                              | Full ticket history & in-progress cross-slice analytics                                                                                                                                                                                         | `galaxy.telemetry.analysis`                                                       |
| `GET /api/history`                                     | `obs.py`                                   | Event history drawer entries                                                                                                                                                                                                                    | `galaxy.telemetry.history`                                                        |
| `GET /api/chat?task=&thread=`                          | `ask_engine.py`                            | Read-only thread transcript preview for Ask drawer                                                                                                                                                                                              | Native T3 `orchestrationV2.getThreadProjection` / `PeerThreadRelay`               |
| `GET /api/deck/status?pane=&shot=`                     | `deck_lane.py`                             | Steam Deck online state, heartbeat, screenshot metadata, job queue, terminal tail                                                                                                                                                               | `galaxy.deck.status` + `galaxy.subscribeOps`                                      |
| `GET /api/deck/pull`                                   | `deck_lane.py`                             | Forces immediate heartbeat pull from Deck                                                                                                                                                                                                       | `galaxy.deck.refresh` (PeerLink probe, no SSH)                                    |
| `GET /api/deck/shot?fresh=`                            | `deck_lane.py`                             | Cached or freshly captured Deck screen PNG                                                                                                                                                                                                      | `GET /api/galaxy/media/deck-shot` (proxied over PeerLink)                         |
| `GET /api/ge-bundle`, `/manifest`                      | `ge_bundle.py`                             | OOT HTML bundle status & SHA-256 manifest                                                                                                                                                                                                       | **Retire (GE-106)** — replaced by native `DesktopUpdates` (GE-104)                |

### 2.2 Legacy HTTP POST Actions

| Legacy Route                                              | Source Module                              | Action Payload & Effect                                                                                                                                                       | Native Replacement                                                                       | Required Scope                                             |
| :-------------------------------------------------------- | :----------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------- | :--------------------------------------------------------- |
| `POST /api/launch`                                        | `galaxy_server.launch_owner_chat`          | Starts native T3 chat (`project`, `machine`, `kind`, `count`, `model`, `title`, `message`, `slot_id`, `task_id`, `cleanup`) and reserves `count` slots with `hold: "archive"` | `galaxy.launch.startWorker`                                                              | `orchestration:operate`                                    |
| `POST /api/quickstart`                                    | `quickstart.py`                            | One-click auto-assigns a ticket at chosen tier (`plan`/`art`/`code`/`simple`)                                                                                                 | `galaxy.launch.quickstart`                                                               | `orchestration:operate`                                    |
| `POST /api/autopull`                                      | `autopull.py`                              | Sets `armed`, `pulls` budget, `super` mode, or per-machine gravity mode (`off`/`1g`/`3g`)                                                                                     | `galaxy.launch.setAutopull`                                                              | `orchestration:operate`                                    |
| `POST /api/requeue`                                       | `requeue.py`                               | Requeues stalled/outage/slot-limit tickets, optionally re-arming gravity                                                                                                      | `galaxy.launch.requeue`                                                                  | `orchestration:operate`                                    |
| `POST /api/spend`                                         | `spend.py`                                 | Sets spend dial (`min`/`avg`/`max`), `sync`, or per-machine dial                                                                                                              | `galaxy.routing.setSpend`                                                                | `settings:write`                                           |
| `POST /api/slot-types`                                    | `slot_lease.py`, `slot_types.py`           | Sets slot mode (`unity`/`headless`/`both`/`off`) or per-PC `film` toggle                                                                                                      | `galaxy.slots.updateConfig`                                                              | `orchestration:operate`                                    |
| `POST /api/pause`                                         | `pause.py`                                 | Requests graceful pause/resume on a slot                                                                                                                                      | `galaxy.slots.setPause`                                                                  | `orchestration:operate`                                    |
| `POST /api/decide`                                        | `todo_bridge.py`, `blocker_decisions.py`   | Applies Brendan's choice on an `AGT-*` agent blocker or legacy GoLive/Control blocker                                                                                         | `galaxy.blockers.decide`                                                                 | `orchestration:operate`                                    |
| `POST /api/ticket`                                        | `todo_bridge.review_verdict`, `tickets.py` | Approves or sends back one or batch review items (`approve` / `changes` + `note`)                                                                                             | `galaxy.reviews.verdict`                                                                 | `orchestration:operate`                                    |
| `POST /api/tickets-submit`                                | `tickets.py`                               | Submits a worker `review` or `block` card (used by remote `tickets.py`)                                                                                                       | `galaxy.reviews.submit` / `galaxy.blockers.file` + CLI bridge + MCP tool                 | `orchestration:operate`                                    |
| `POST /api/todo-add`                                      | `todo_bridge.add_ticket`                   | Creates a new ticket (`game`, `title`, `body`, `done_when`, `priority`, `images`)                                                                                             | `galaxy.tickets.create` + CLI bridge + MCP tool                                          | `orchestration:operate`                                    |
| `POST /api/todo-edit`                                     | `todo_bridge.edit_ticket`                  | Edits `title`, `body`, `done_when`, or `game` on editable tickets                                                                                                             | `galaxy.tickets.update`                                                                  | `orchestration:operate`                                    |
| `POST /api/todo-act`                                      | `todo_bridge.act`                          | Ticket state transitions (`claim`, `done`, `park`, `drop`, `back`, `answer`)                                                                                                  | `galaxy.tickets.transition` + CLI bridge + MCP tool                                      | `orchestration:operate`                                    |
| `POST /api/todo-priority`                                 | `todo_bridge.set_priority`                 | Sets priority `0..4` on a ticket or group                                                                                                                                     | `galaxy.tickets.setPriority` + CLI bridge                                                | `orchestration:operate`                                    |
| `POST /api/todo-sprint`                                   | `todo_bridge.sprint`                       | Sprint operations (`add`, `remove`, `new`, `start`, `pause`, `close`, reorder via `before`)                                                                                   | `galaxy.sprints.mutate`                                                                  | `orchestration:operate`                                    |
| `POST /api/todo-delete`                                   | `todo_bridge.delete_item`                  | Soft-deletes / archives a ticket or group                                                                                                                                     | `galaxy.tickets.delete`                                                                  | `orchestration:operate`                                    |
| `POST /api/todo-restore`                                  | `todo_bridge.restore_items`                | Restores archived/deleted ticket IDs                                                                                                                                          | `galaxy.tickets.restore`                                                                 | `orchestration:operate`                                    |
| `POST /api/todo-attach`                                   | `todo_bridge.save_images`                  | Attaches up to 24 MB of images to a ticket                                                                                                                                    | `POST /api/galaxy/attachments/upload`                                                    | `orchestration:operate`                                    |
| `POST /api/todo-draft`                                    | `todo_bridge.draft_ticket`                 | AI-drafts structured ticket fields from pasted text + images                                                                                                                  | `galaxy.tickets.draft` (via T3 `TextGeneration`)                                         | `orchestration:operate`                                    |
| `POST /api/groups`                                        | `epics.start_regroup`                      | Triggers background AI epic regrouping                                                                                                                                        | `galaxy.tickets.regroupEpics`                                                            | `orchestration:operate`                                    |
| `POST /api/models`                                        | `modeltiers.py`                            | Saves work-bucket model rankings (`tiers`) and `project_workers` matrix                                                                                                       | `galaxy.routing.saveModels`                                                              | `settings:write`                                           |
| `POST /api/providers/power`                               | `provider_power.py`                        | Switches providers on/off globally or per machine (replaces legacy `/api/providers/toggle`)                                                                                   | `galaxy.routing.setProviderPower`                                                        | `providers:manage`                                         |
| `POST /api/providers/refresh`                             | `live_limits.py`, `galaxy_core.py`         | Forces immediate refresh of provider quotas & fuel gauges                                                                                                                     | `galaxy.routing.refreshFuel`                                                             | `orchestration:read`                                       |
| `POST /api/model-context`                                 | `worker_context.py`                        | Actions: `save`, `probe`, `preview`, `provision_plan` for worker context provisioning                                                                                         | `galaxy.routing.saveWorkerContext`, `.probeContext`, `.previewContext`, `.provisionPlan` | `settings:write` (`probe`/`preview`: `orchestration:read`) |
| `POST /api/settings`                                      | `board_settings.py`                        | Updates validated board settings (`fuel_floor_pct`, `batch_timeout_min`, `small_width_px`, `small_height_px`)                                                                 | `galaxy.settings.update` (integrated into T3 Settings)                                   | `settings:write`                                           |
| `POST /api/build`                                         | `film_queue.submit_build`                  | Queues Heavy Work `BUILD` job(s) (`targets`, `sha`, `machines`, `refs`, `configs`, `clean`, `tests`, `next`, `keep`, `note`)                                                  | `galaxy.heavyWork.submitBuild`                                                           | `orchestration:operate`                                    |
| `POST /api/film-clear`                                    | `galaxy_core.clear_film_jobs`              | Clears completed/failed film queue rows (`ids` or `all`)                                                                                                                      | `galaxy.heavyWork.clearJobs`                                                             | `orchestration:operate`                                    |
| `POST /api/release`, `/retry`                             | `release.py`                               | Starts full Slaynville Pack Steam staging release or retries a failed step                                                                                                    | `galaxy.heavyWork.startRelease`, `.retryRelease`                                         | `environment:maintain`                                     |
| `POST /api/review/rescan`, `/dedupe`, `/auto`, `/restore` | `review_portal.py`                         | Rescans outbox/R2 clips, deduplicates, toggles R2 auto-upload, restores archived clip                                                                                         | `galaxy.reviews.portalAction`                                                            | `orchestration:operate`                                    |
| `POST /api/deck/control`                                  | `deck_lane.control`                        | Deck actions: `find`, `wake`, `film`, `qa`, `shot`, `pull`                                                                                                                    | `galaxy.deck.control`                                                                    | `orchestration:operate`                                    |
| `POST /api/deck-film`                                     | `film_script.py`, `deck_lane.py`           | Claims a pending Linux-lane (`ge`/`sv2d`/`web`) film script entry and dispatches to Deck                                                                                      | `galaxy.heavyWork.dispatchDeckFilm`                                                      | `orchestration:operate`                                    |
| `POST /api/obs/refresh`                                   | `obs.py`                                   | Forces immediate observability & service light refresh                                                                                                                        | `galaxy.telemetry.refreshObs`                                                            | `diagnostics:read`                                         |
| `POST /api/serverdash/scan`, `/prune`                     | `cleanup.py`                               | Scans disk cleanup candidates or queues a `CLEAN` Heavy Work job (confirmation phrase gated)                                                                                  | `galaxy.telemetry.scanCleanup`, `.queueCleanup`                                          | `environment:maintain`                                     |
| `POST /api/serverdash/ship`, `/restart`                   | `server_dash.py`                           | Ships Testuna 2D client release or restarts Testuna service (confirmation phrase gated; never touches Dark Triad prod)                                                        | `galaxy.telemetry.shipTestunaClient`, `.restartTestuna`                                  | `environment:maintain`                                     |
| `POST /api/triage`                                        | `triage.py`                                | Actions: `scan`, `dismiss`, `restore` triage items                                                                                                                            | `galaxy.telemetry.triageAction`                                                          | `orchestration:operate`                                    |
| `POST /api/ticker`                                        | `ticker.py`                                | Triggers immediate AI "are we cooking?" health summary refresh                                                                                                                | `galaxy.telemetry.refreshTicker`                                                         | `orchestration:operate`                                    |
| `POST /api/ask`                                           | `ask_engine.py`                            | Answers natural-language operational questions against live board & build state                                                                                               | `galaxy.telemetry.ask` (via T3 `TextGeneration`)                                         | `orchestration:read`                                       |
| `POST /api/ge-bundle/build`, `/rollback`                  | `ge_bundle.py`                             | Builds or rolls back legacy OOT HTML bundles                                                                                                                                  | **Retire (GE-106)** — replaced by native `DesktopUpdates` (GE-104)                       | N/A                                                        |

### 2.3 Durable State & Storage Inventory

#### A. `todo/todo.db` (SQLite — Canonical Ticket Database)

Must remain 100% schema-compatible with existing Python CLIs during GE-100..GE-105 (`PRAGMA journal_mode=WAL`, `PRAGMA busy_timeout=5000`, `PRAGMA foreign_keys=ON`):

| Table          | Purpose & Key Columns                                                                                                                                                                                                                                                                                                                                                |
| :------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tickets`      | Primary backlog rows: `id`, `game` (`bpd`/`svd`/`sv2d`/`ge`/`ops`), `grp`, `title`, `body`, `done_when`, `depends` (JSON array), `state` (`open`/`claimed`/`review`/`waiting`/`parked`/`done`/`dropped`), `owner`, `question`, `sha`, `clip`, `note_kind`, `note`, `archived`, `release_id`, `created`, `updated`, `epic`, `sub`, `priority` (`0..4`), `priority_by` |
| `groups`       | Ticket group rollups: `id`, `game`, `name`, `wave`, `depends`, `body`, `epic`, `sub`, `priority`, `priority_by`                                                                                                                                                                                                                                                      |
| `events`       | Append-only ticket audit log (`id`, `ticket`, `at`, `who`, `action`, `text`) — drives sprint burndown and history                                                                                                                                                                                                                                                    |
| `sprints`      | Sprint definitions (`id`, `name`, `state`: `planned`/`active`/`paused`/`closed`, `created`)                                                                                                                                                                                                                                                                          |
| `sprint_items` | Ordered sprint membership (`item` PK, `sprint`, `pos` float)                                                                                                                                                                                                                                                                                                         |
| `claims`       | Active board-managed claims (`ticket` PK, `owner`, `thread`, `slot`, `machine`, `at`)                                                                                                                                                                                                                                                                                |
| `bugs`         | Open/closed defects linked to tickets (`id`, `game`, `title`, `sev`, `ticket`, `scene`, `seen`, `rev`, `state`, `found`, `found_by`, `closed`, `closed_by`, `sha`, `note`)                                                                                                                                                                                           |
| `releases`     | Recorded game releases (`id`, `game`, `version`, `date`, `notes`)                                                                                                                                                                                                                                                                                                    |
| `drafts`       | Saved release-note drafts                                                                                                                                                                                                                                                                                                                                            |
| `note_style`   | Per-game release-note prompt style                                                                                                                                                                                                                                                                                                                                   |

#### B. Configuration & Operational State Files (`SWARM_GALAXY_DATA_DIR`, initially `_t3-tracker`)

| Store File(s)                                                                                                                                                                               | Owner Service in `apps/server`                   | Migration Fate                                                                                                                                                |
| :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :----------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `board-settings.json`, `slot-types.json`, `model-tiers.json`, `routing-config.json`, `worker-context.json`, `provider-power.json`                                                           | `GalaxyStore` / `GalaxyRoutingService`           | Kept as canonical human-inspectable JSON (atomic temp+rename writes); validated via Effect `Schema`                                                           |
| `slot-leases.json` (`unity-locks/slot-leases.json`), `progress.json`, `autopull.json`, `slot_watch.json`, `stall_watch.json`                                                                | `GalaxySlotService` / `GalaxyLaunchService`      | Mirrored into SQLite (`galaxy_state.sqlite` or `statev2.sqlite` tables) with atomic JSON write-through during coexistence so Python scripts keep reading them |
| `tickets.json`, `staged-decisions.json`, `film-script.json`, `build-targets.json`, `build-history.json`, `build-counter.json`, `film_cleared.json`                                          | `GalaxyTicketService` / `GalaxyHeavyWorkService` | Schema-validated atomic store; `tickets.json` review/blocker records eventually normalized into `todo.db`                                                     |
| `model-scorecard.json`, `galaxy-history.json`, `history-events.jsonl`, `outage-events.jsonl`, `obs-series.json`, `obs-cleanup.json`, `disk-weekly.jsonl`, `disk-chats.jsonl`, `ticker.json` | `GalaxyTelemetryService`                         | Async serialized append/rotation (per `16_performance-regressions.md` — no synchronous disk appends on the event loop)                                        |
| `deck-heartbeat.json`, `deck-host.json`, `deck-queue.json`, `deck-shot.png`, `deck-screen.txt`, `deck-threads.json`, `deck-provider-checks.json`                                            | `GalaxyPeerBridge`                               | **Replaced by live PeerLink state + bounded in-memory/SQLite cache**; SSH files retired in GE-106                                                             |
| `tracker-state.json`, `galaxy-live.json`, `galaxy.html`, `ge-bundles/*`, `board.lock`                                                                                                       | None                                             | **Retired in GE-106**                                                                                                                                         |

### 2.4 Legacy Background Daemon Loops (14 Loops in `galaxy_server.py`)

| Legacy Loop / Interval                                                              | Behavior                                                                                                                        | Native Replacement in `apps/server`                                                                                                                                      |
| :---------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `_watch_loop` (5 s) + `_first_sync`                                                 | Rebuilds full `galaxy-live.json` from worktrees + SQLite                                                                        | Event-driven `GalaxyStateHub` reacting to `OrchestratorV2` stream, `todo.db` commits, and peer updates (no 5 s full-disk scan)                                           |
| `_full_sync` (120 s)                                                                | Runs `sync_tracker.py` (GitHub PRs, worktree cache, `BOARD.md`)                                                                 | Scheduled Effect fiber (`GalaxyTelemetryService.syncExternal`) with bounded concurrency and per-repo backoff                                                             |
| `_gravity_loop` (5 s): `_sweep_step`, `_slot_step`, `_rescue_step`, `_gravity_step` | Frees leases for parked tickets; 45 m warn / 90 m boot (`slot_watch`); stall rescue (`stall_watch`); autopull tick (`autopull`) | Four isolated Effect fibers in `GalaxyLaunchService` (each failure isolated, never blocking others); uses native `OrchestratorV2` thread events directly                 |
| `_review_loop` (300 s)                                                              | Keeps R2 video index and uploader alive                                                                                         | Effect fiber in `GalaxyHeavyWorkService`                                                                                                                                 |
| `_coalesce_loop` (900 s)                                                            | Sends prompt to a dedicated T3 chat to rename titles                                                                            | **Replaced natively:** `GalaxySlotService` / `ThreadManagementService` formats canonical `[proj][N PROV][device][slots][TICKET]` titles directly without spending tokens |
| `_sweep_loop` (300 s)                                                               | Spawns a Haiku chat to archive finished worker threads                                                                          | **Replaced natively:** `GalaxyLaunchService` archives eligible finished worker threads directly via `OrchestratorV2` command dispatch (zero LLM tokens)                  |
| `_disk_loop` (600 s) & `_chat_copy_loop` (3600 s)                                   | Weekly disk scan/cleanup + hourly pruning of closed chat copies (>6 h)                                                          | Effect fibers in `GalaxyTelemetryService` invoking `StorageCleanup` / Heavy Work `CLEAN` runner                                                                          |
| `_deck_loop` (45 s) & `_deck_provider_loop`                                         | SSH heartbeat pull, `-R 8766` / `-L 3774` tunnel babysitter, SSH provider probe                                                 | **Replaced by `GalaxyPeerBridge`:** standard PeerLink health & `/api/links/galaxy/node-status` polling (zero SSH)                                                        |
| `obs.start()`, `ticker.start()` (15 m), `efficiency.start()` (5 m)                  | Telemetry lights, AI worker-health summary, slot utilization sampler                                                            | Effect fibers in `GalaxyTelemetryService` (ticker uses T3 `TextGeneration`)                                                                                              |
| `_ge_bundle_watch_loop` (5 s)                                                       | Rebuilds `ge-bundles/` when `galaxy_ui/*` changes                                                                               | **Retire in GE-106**                                                                                                                                                     |

### 2.5 Legacy UI Surface Inventory (`galaxy_ui/*` → Target Tickets)

| Legacy Main Tab / Surface                     | Subtabs / Modals / Drawers                                                                                                                                                                                                                                                                                                                                                                                              | Target Ticket                |
| :-------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------- |
| **Gravity Well** (`galaxy`)                   | 2D Galaxy Well canvas (`galaxy_canvas.js`, `solar.js`, `galaxy_layout.js`, `lens.js`, `drifter.js`, `freed.js`), Operations Deck (`galaxy_deck.js`, `control_room.js`), PC 1 / PC 2 / PC 3 / External worker slot cards, KPI strip, provider fuel strip, Gravity Drive controls (`gravity_drive.js`, `spend.js`), Heavy Work dock, Mission Inspector modal, Blocker Decision modal, Topbar camera focus & label density | **GE-101**                   |
| **To Do List** (`backlog`)                    | Subtabs: **Groups** (epics + AI regroup), **Backlog** (search, filters, sort, inline edit, attachments, New Ticket + AI draft), **Sprints** (ordered active/planned sprints, drag reorder, burndown chart), **Assign Worker / Prompt Forge** modal (native thread launch on PC1/PC2/PC3)                                                                                                                                | **GE-102**                   |
| **Review** (`review`)                         | Blockers queue, Finished Work cards with native range-streamed `<video>` player & thumbnails, Approve / Send Back verdicts, Video Backlog subview (`/review`), Film Script backlog, Heavy Work Queue                                                                                                                                                                                                                    | **GE-103**                   |
| **Build** (`build`)                           | Subtabs: **Slaynville Pack** (one-click Steam staging release + test builds + build history/detail/logs), **Testuna server & client**, **Dark Triad** (read-only status / guarded stub), **Galaxy Engine** (native release status), **Deck** (integrated Deck panel)                                                                                                                                                    | **GE-103**                   |
| **Model Routing** (`models`)                  | Subtabs: **Model rankings** (drag-and-drop `plan`/`art`/`code`/`simple` buckets), **Project → Workers** matrix + FILM toggles, **Provider health** + power toggles, **Routing simulator** (task × machine matrix), **Model context** (per-machine provisioning & preview)                                                                                                                                               | **GE-103**                   |
| **Server Dash** (`serverdash`)                | Service lights (`svc_lights.js`), Testuna ops (restart / ship client with typed confirmation), Disk Maintenance & Cleanup (`cleanup`), System Triage (`system_panel.js`), Comms (Discord) drawer, History drawer                                                                                                                                                                                                        | **GE-103**                   |
| **Analysis** (`analysis`)                     | Subtabs: **Ticket history** & **In progress** slicers, Efficiency / Pulse / Heat gauges & charts, Ask drawer (`ask_drawer.js`)                                                                                                                                                                                                                                                                                          | **GE-103**                   |
| **Deck** (`deck`) & **Controls** (`controls`) | Live Deck screenshot, hardware health, job queue (`deck-film` / `deck-qa`), terminal tail, Find/Wake/Pull controls, Mouse-first Steam Deck controls & per-tab 10-key hotkey legend                                                                                                                                                                                                                                      | **GE-101 / GE-103 / GE-105** |
| **Chrome & Settings**                         | T3 Threads sidebar (`SidebarChrome`), native `GalaxyChatDock` (`ChatView`), native T3 `/settings` with a dedicated **Galaxy Board** section (replaces legacy `⚙ Settings` popup and duplicate iframe CHAT tab)                                                                                                                                                                                                          | **GE-101 / GE-105**          |

---

## 3. Native Server Architecture (`apps/server/src/galaxy/`)

All server modules follow [`docs/internals/02_effect-services.md`](./internals/02_effect-services.md): one `Context.Service` per domain module, `Effect.fn("Service.operation")` spans, typed `Schema.TaggedError` failures, and thin transport handlers in `ws.ts` / `http.ts` / `mcp/` that only decode, call one service method, and map errors.

### 3.1 Board Roles & Environment Capabilities

Every `apps/server` instance determines its Galaxy role from server config / environment variables:

```ts
// packages/contracts/src/environment.ts additions
export const GalaxyBoardRole = Schema.Literals(["authority", "worker", "off"]);

// Inside ExecutionEnvironmentCapabilities:
galaxyNativeBoard: Schema.optionalKey(Schema.Boolean), // true on PC1 Authority (serves galaxy.* RPCs)
galaxyWorkerNode: Schema.optionalKey(Schema.Boolean),  // true on PC1/PC2/PC3 (serves /api/links/galaxy/*)
galaxyBoard: Schema.optionalKey(Schema.Boolean),       // legacy iframe proxy capability; deleted in GE-106
```

- **PC1 Desktop (`SWARM_GALAXY_BOARD_ROLE=authority`, `SWARM_GALAXY_DATA_DIR=<tracker dir>`):** Advertises `galaxyNativeBoard: true` and `galaxyWorkerNode: true`. Owns `todo.db`, authoritative slot leases, Gravity Drive, model routing config, and Heavy Work Queue orchestration.
- **PC2 Laptop & PC3 Steam Deck (`SWARM_GALAXY_BOARD_ROLE=worker`):** Advertise `galaxyWorkerNode: true` (and `alwaysOn: false`). Expose local worker node telemetry/jobs over `/api/links/galaxy/*`, host local T3 threads, and connect their UI and CLI bridge directly to PC1's Authority environment.
- **Stock T3 / non-GE servers (`off`):** Advertise neither capability; zero Galaxy services or background fibers boot, preserving upstream T3 performance budgets.

### 3.2 Effect Service Decomposition

```text
apps/server/src/galaxy/
  GalaxyConfig.ts          # Env/settings resolution (role, dataDir, mediaOutbox, authorityEnvId)
  GalaxyStore.ts           # WAL SQLite handle for todo.db + atomic JSON/JSONL persistence + fs watcher
  GalaxySlotService.ts     # Slot catalog (D1..D10, L1..L10, SD1..SD2), leases, pause, progress, alien/external sessions
  GalaxyTicketService.ts   # todo.db tickets/groups/epics/sprints/bottlenecks/bugs + reviews/blockers + AI drafting
  GalaxyRoutingService.ts  # model-tiers, project_workers, provider power, live fuel aggregation, simulator, worker-context
  GalaxyLaunchService.ts   # Native worker launch (local + PeerLink), quickstart, Gravity Drive (autopull), watchdogs
  GalaxyHeavyWorkService.ts# Film script, Heavy Work Queue (FILM/BUILD/CLEAN), Steam release pipeline, R2 media index
  GalaxyTelemetryService.ts# Host + peer health, Server Dash, obs lights, triage, cleanup, ticker, analysis/efficiency/pulse, Ask
  GalaxyPeerBridge.ts      # Authenticated PeerLink client/server handlers (/api/links/galaxy/*) for PC1 <-> PC2/PC3
  GalaxyStateHub.ts        # Reactive PubSub + versioned snapshots/deltas for WS subscriptions
  GalaxyMediaHttp.ts       # Range-streamed signed media routes + direct attachment uploads
  GalaxyCliHttp.ts         # Loopback/authenticated CLI compatibility routes (/api/galaxy/cli/*)
  GalaxyMcpTools.ts        # MCP tool handlers (galaxy_ticket_*, galaxy_review_submit, galaxy_blocker_file, galaxy_progress)
  GalaxyBoardProxy.ts      # Legacy iframe proxy — KEPT behind feature flag during GE-100..GE-105, DELETED in GE-106
```

### 3.3 Replacing Direct SQLite Scraping & Subprocess Spawning

| Legacy Hack                                                                                                               | Native In-Process Replacement                                                                                                                                                                           |
| :------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sqlite3.connect("~/.t3/userdata/statev2.sqlite")` in `galaxy_core.py`, `slot_lease.py`, `efficiency.py`, `ask_engine.py` | Direct dependency on `ProjectionStoreV2`, `ThreadManagementService`, and `OrchestratorV2.streamReactorEvents`                                                                                           |
| `subprocess.run([T3_CLI, "thread", "start", ...])` in `launch_owner_chat` & `sweep.py`                                    | Direct call to `ThreadLaunchService.launchThread` (local PC1) or `PeerForwarding` (`t3_thread_launch` on PC2/PC3)                                                                                       |
| `live_limits.py` scraping local app caches & shelling out to `muse`                                                       | Direct read from T3's `UsageService` + `ProviderRegistry` + peer `/api/links/galaxy/node-status` usage snapshots (retaining Claude Desktop / external file adapters only where T3 has no native reader) |
| `claude_sessions.py` PowerShell WMI query for Claude Desktop chats                                                        | Pluggable `ExternalWorkerObserver` in `GalaxySlotService` emitting `workerSource: "claude-desktop"` ("alien" worker seats) with platform-isolated child probes (never blocking main loop)               |
| `todo_bridge.draft_ticket`, `ticker.py`, `ask_engine.py` shelling out to `claude` CLI                                     | Direct call to T3's `TextGeneration` service using configured text-generator model                                                                                                                      |
| `health.py` + `deck_lane.py` hardware telemetry                                                                           | Local `HostResources` / `ResourceTelemetry` on PC1 + `/api/links/galaxy/node-status` from PC2 and PC3                                                                                                   |

### 3.4 `todo.db` Concurrency & Coexistence Contract

While `todo_cli.py`, `tickets.py`, and `bugs.py` still run from shells on PC1 (and over `/api/galaxy/cli/*` from PC2/PC3):

1. `GalaxyStore` opens `todo.db` via `@t3tools/shared/nodeSqliteClient` with `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;`.
2. Every write transaction uses `BEGIN IMMEDIATE` and retries `SQLITE_BUSY` with bounded jittered backoff (`50ms..400ms`, max 5 attempts).
3. `GalaxyStore` watches `todo.db-wal` / `todo.db` mtime (debounced 250 ms) so external writes made directly by Python CLIs on PC1 immediately invalidate read caches and emit typed `GalaxyTicketsEvent` deltas to connected clients.
4. No destructive schema migrations run on `todo.db` during GE-100..GE-105; any native-only metadata lives in additive columns (`DEFAULT ''`) or a separate `galaxy_runtime.sqlite` file.

---

## 4. Typed Wire Contract (`packages/contracts`)

All wire schemas live in `packages/contracts/src/` (no runtime I/O) and follow existing conventions (`Schema.Struct`, `Schema.TaggedError`, `Rpc.make`, `CLIENT_GUARDED_RPC_SCOPES`, `RPC_REQUIRED_SCOPES`).

### 4.1 Contract Module Layout

| File                                      | Contents                                                                                                                                                                                                                                                                                                                                                                                       |
| :---------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/contracts/src/galaxy.ts`        | Core IDs (`GalaxyMachineId`, `GalaxySlotId`, `GalaxyProjectCode`, `GalaxyWorkBucket`, `GalaxySlotMode`), `GalaxySlot`, `GalaxyMachineState`, `GalaxyAgentSeat`, `GalaxyProviderFuel`, `GalaxyBoardSettings`, `GalaxyError`                                                                                                                                                                     |
| `packages/contracts/src/galaxyTickets.ts` | `GalaxyTicket`, `GalaxyGroup`, `GalaxyEpic`, `GalaxySprint`, `GalaxySprintBurndown`, `GalaxyBottleneck`, `GalaxyBlocker`, `GalaxyReviewItem`, `GalaxyTicketAttachment`, `GalaxyBug`, CRUD & transition inputs/outputs                                                                                                                                                                          |
| `packages/contracts/src/galaxyRouting.ts` | `GalaxyModelTierEntry`, `GalaxyModelBuckets`, `GalaxyProjectWorkersMatrix`, `GalaxyProviderHealthRow`, `GalaxyProviderPower`, `GalaxyRoutingSimulation`, `GalaxyWorkerContextConfig`, `GalaxyProvisionManifest`, `GalaxyAutopullState`, `GalaxySpendState`                                                                                                                                     |
| `packages/contracts/src/galaxyOps.ts`     | `GalaxyHeavyWorkJob`, `GalaxyFilmScriptEntry`, `GalaxyBuildTarget`, `GalaxyBuildRecord`, `GalaxyReleaseState`, `GalaxyServerDashState`, `GalaxyObsLights`, `GalaxyTriageState`, `GalaxyDiskCleanupReport`, `GalaxyDeckNodeStatus`, `GalaxyTickerState`, `GalaxyAnalysisReport`, `GalaxyEfficiencyReport`, `GalaxyPulseReport`, `GalaxyHeatReport`, `GalaxyItemInspection`, `GalaxyAskResponse` |
| `packages/contracts/src/galaxyStreams.ts` | `GalaxyStreamCursor`, `GalaxyControlRoomSnapshot` / `GalaxyControlRoomEvent`, `GalaxyTicketsSnapshot` / `GalaxyTicketsEvent`, `GalaxyOpsSnapshot` / `GalaxyOpsEvent`                                                                                                                                                                                                                           |
| `packages/contracts/src/galaxyPeer.ts`    | Peer-link wire contracts for `/api/links/galaxy/*` (`GalaxyPeerNodeStatus`, `GalaxyPeerJobSubmitInput`, `GalaxyPeerJobStatus`, route constants)                                                                                                                                                                                                                                                |

### 4.2 Core Domain Schemas (Illustrative Canonical Shapes)

```ts
// packages/contracts/src/galaxy.ts
import * as Schema from "effect/Schema";
import { EnvironmentId, IsoDateTime, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const GalaxyMachineId = Schema.Literals(["desktop", "laptop", "deck"]);
export type GalaxyMachineId = typeof GalaxyMachineId.Type;

export const GalaxyProjectCode = Schema.Literals(["BPD", "SVD", "SV2D", "GE", "OPS"]);
export const GalaxyGameKey = Schema.Literals(["bpd", "svd", "sv2d", "ge", "ops"]);
export const GalaxyWorkBucket = Schema.Literals(["plan", "art", "code", "simple"]);
export const GalaxySlotMode = Schema.Literals(["unity", "headless", "both", "off"]);
export const GalaxyWorkerSource = Schema.Literals([
  "t3",
  "claude-desktop",
  "heavy-work",
  "external",
]);
export const GalaxyGravityMode = Schema.Literals(["off", "1g", "3g"]);
export const GalaxySpendMode = Schema.Literals(["min", "avg", "max"]);

export const GalaxySlotId = Schema.String.check(Schema.isPattern(/^(D|L|SD)\d{1,2}$/));

export const GalaxyProgress = Schema.Struct({
  done: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  total: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  now: Schema.String,
  ticketId: Schema.NullOr(Schema.String),
  updatedAt: IsoDateTime,
});

export const GalaxySlotMember = Schema.Struct({
  threadId: Schema.NullOr(ThreadId),
  environmentId: Schema.NullOr(EnvironmentId),
  source: GalaxyWorkerSource,
  title: Schema.String,
  provider: Schema.String,
  model: Schema.String,
  effort: Schema.String,
  status: Schema.Literals(["running", "waiting", "idle", "stalled", "film", "build"]),
  taskId: Schema.NullOr(Schema.String),
  liveMessage: Schema.String,
  liveTool: Schema.String,
  progress: Schema.NullOr(GalaxyProgress),
  startedAt: Schema.NullOr(IsoDateTime),
});

export const GalaxySlot = Schema.Struct({
  id: GalaxySlotId,
  machine: GalaxyMachineId,
  number: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })),
  mode: GalaxySlotMode,
  used: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  cap: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  paused: Schema.Boolean,
  ticketId: Schema.NullOr(Schema.String),
  summary: Schema.String,
  worktree: Schema.NullOr(Schema.String),
  heldSeconds: Schema.NullOr(Schema.Number),
  remainingSeconds: Schema.NullOr(Schema.Number),
  ramMb: Schema.NullOr(Schema.Number),
  lastBlockedReason: Schema.NullOr(Schema.String),
  members: Schema.Array(GalaxySlotMember),
});

export const GalaxyMachineState = Schema.Struct({
  id: GalaxyMachineId,
  environmentId: Schema.NullOr(EnvironmentId),
  label: TrimmedNonEmptyString,
  online: Schema.Boolean,
  alwaysOn: Schema.Boolean,
  filmEnabled: Schema.Boolean,
  gravityMode: GalaxyGravityMode,
  lastSeenAt: Schema.NullOr(IsoDateTime),
  cpuPct: Schema.NullOr(Schema.Number),
  ramFreeGb: Schema.NullOr(Schema.Number),
  ramTotalGb: Schema.NullOr(Schema.Number),
  diskFreeGb: Schema.Record(Schema.String, Schema.Number), // e.g. { C: 176.6, D: 311.5 } or { home: 247 }
  gpuPct: Schema.NullOr(Schema.Number),
  batteryPct: Schema.NullOr(Schema.Int),
  onAcPower: Schema.NullOr(Schema.Boolean),
  workerActivity: Schema.NullOr(Schema.String), // e.g. "A Steam game is running on the Deck"
  unityUsed: Schema.Int,
  unityCap: Schema.Int,
  headlessUsed: Schema.Int,
  headlessCap: Schema.Int,
  slots: Schema.Array(GalaxySlot),
});

export const GalaxyProviderFuel = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  code: Schema.String,
  enabled: Schema.Boolean,
  pctLeft: Schema.NullOr(Schema.Number),
  tier: Schema.Literals(["high", "mid", "low", "empty", "unknown", "off"]),
  sessionPctLeft: Schema.NullOr(Schema.Number),
  weeklyPctLeft: Schema.NullOr(Schema.Number),
  resetsAt: Schema.NullOr(IsoDateTime),
  note: Schema.String,
  machineStatus: Schema.Record(
    GalaxyMachineId,
    Schema.Literals(["ready", "low_fuel", "disabled", "failed", "unverified", "offline"]),
  ),
});

export class GalaxyOperationError extends Schema.TaggedError<GalaxyOperationError>()(
  "GalaxyOperationError",
  {
    code: Schema.Literals([
      "not_authority",
      "not_found",
      "invalid_input",
      "conflict",
      "no_free_slot",
      "confirmation_required",
      "peer_unreachable",
      "storage_error",
      "external_command_failed",
    ]),
    message: Schema.String,
    entityId: Schema.optionalKey(Schema.String),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}
```

```ts
// packages/contracts/src/galaxyTickets.ts (key ticket, sprint, blocker & review wire types)
export const GalaxyTicketState = Schema.Literals([
  "open",
  "claimed",
  "review",
  "waiting",
  "parked",
  "done",
  "dropped",
]);

export const GalaxyTicketSummary = Schema.Struct({
  id: Schema.String,
  game: GalaxyGameKey,
  groupId: Schema.String,
  title: Schema.String,
  state: GalaxyTicketState,
  priority: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 })),
  priorityBy: Schema.String,
  bucket: GalaxyWorkBucket,
  owner: Schema.String,
  depends: Schema.Array(Schema.String),
  blockedBy: Schema.Array(Schema.String),
  epic: Schema.String,
  subEpic: Schema.String,
  wave: Schema.String,
  sha: Schema.String,
  archived: Schema.Boolean,
  openBugCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  updatedAt: IsoDateTime,
});

export const GalaxySprint = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  state: Schema.Literals(["planned", "active", "paused", "closed"]),
  createdAt: IsoDateTime,
  items: Schema.Array(Schema.Struct({ itemId: Schema.String, position: Schema.Number })),
});

export const GalaxyBlocker = Schema.Struct({
  id: Schema.String, // e.g. "AGT-GE-100" or legacy control blocker id
  kind: Schema.Literals(["agent", "control", "stream"]),
  taskId: Schema.String,
  starIds: Schema.Array(Schema.String),
  unblocksCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  title: Schema.String,
  ask: Schema.String,
  recommendation: Schema.String,
  options: Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String })),
  parked: Schema.Boolean,
  actionable: Schema.Boolean,
  threadId: Schema.NullOr(ThreadId),
  createdAt: IsoDateTime,
});

export const GalaxyReviewItem = Schema.Struct({
  taskId: Schema.String,
  timestamp: Schema.Number,
  summary: Schema.String,
  change: Schema.String,
  look: Schema.Array(Schema.String),
  live: Schema.String,
  sha: Schema.String,
  threadId: Schema.NullOr(ThreadId),
  approvalGate: Schema.Boolean,
  stalled: Schema.Boolean,
  fyiOnly: Schema.Boolean,
  clips: Schema.Array(
    Schema.Struct({
      index: Schema.Int,
      filename: Schema.String,
      mediaUrl: Schema.String, // "/api/galaxy/media/review-clip?task=...&i=..."
      thumbUrl: Schema.NullOr(Schema.String),
      r2Available: Schema.Boolean,
      localAvailable: Schema.Boolean,
    }),
  ),
});
```

```ts
// packages/contracts/src/galaxyRouting.ts & galaxyOps.ts & galaxyPeer.ts (core operational schemas)
export const GalaxyModelTierEntry = Schema.Struct({
  provider: Schema.String,
  model: Schema.String,
  effort: Schema.String,
});

export const GalaxyModelBuckets = Schema.Struct({
  plan: Schema.Array(GalaxyModelTierEntry),
  art: Schema.Array(GalaxyModelTierEntry),
  code: Schema.Array(GalaxyModelTierEntry),
  simple: Schema.Array(GalaxyModelTierEntry),
});

export const GalaxyProjectWorkersMatrix = Schema.Record(
  GalaxyProjectCode,
  Schema.Record(GalaxyMachineId, Schema.Literals(["primary", "yes", "no"])),
);

export const GalaxyHeavyWorkJob = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["film", "build", "clean", "deck-film", "deck-qa"]),
  target: Schema.String,
  state: Schema.Literals(["queued", "dispatched", "running", "passed", "failed", "gave_back"]),
  machine: GalaxyMachineId,
  who: Schema.String,
  label: Schema.String,
  sha: Schema.String,
  stage: Schema.String,
  etaSeconds: Schema.NullOr(Schema.Number),
  submittedAt: IsoDateTime,
  startedAt: Schema.NullOr(IsoDateTime),
  finishedAt: Schema.NullOr(IsoDateTime),
  clipUrl: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
});

export const GalaxyPeerNodeStatus = Schema.Struct({
  environmentId: EnvironmentId,
  machine: GalaxyMachineId,
  observedAt: IsoDateTime,
  cpuPct: Schema.NullOr(Schema.Number),
  ramFreeGb: Schema.Number,
  ramTotalGb: Schema.Number,
  diskFreeGb: Schema.Record(Schema.String, Schema.Number),
  batteryPct: Schema.NullOr(Schema.Int),
  onAcPower: Schema.NullOr(Schema.Boolean),
  workerActivity: Schema.NullOr(Schema.String),
  nicMacs: Schema.Array(Schema.String),
  providers: Schema.Array(
    Schema.Struct({
      provider: Schema.String,
      ready: Schema.Boolean,
      reason: Schema.NullOr(Schema.String),
      pctLeft: Schema.NullOr(Schema.Number),
    }),
  ),
  activeJobs: Schema.Array(GalaxyHeavyWorkJob),
  activeThreads: Schema.Array(
    Schema.Struct({
      threadId: ThreadId,
      title: Schema.String,
      status: Schema.String,
      provider: Schema.String,
      model: Schema.String,
      updatedAt: IsoDateTime,
    }),
  ),
});
```

### 4.3 WebSocket RPC Method Catalog (`WsRpcGroup`)

All methods live under `WS_METHODS.galaxy*` in `packages/contracts/src/rpc.ts`, declare their required `AuthEnvironmentScope` in `RPC_REQUIRED_SCOPES` (and mutations in `CLIENT_GUARDED_RPC_SCOPES`), and fail cleanly with `GalaxyOperationError | EnvironmentAuthorizationError`.

#### A. Live Subscriptions (Server → Client Streams)

| RPC Method (`WS_METHODS`)     | Input                                                                                 | Stream Item Schema       | Required Scope       | Active When                                         |
| :---------------------------- | :------------------------------------------------------------------------------------ | :----------------------- | :------------------- | :-------------------------------------------------- |
| `galaxy.subscribeControlRoom` | `{ resumeFrom?: GalaxyStreamCursor }`                                                 | `GalaxyControlRoomEvent` | `orchestration:read` | `/galaxy` mounted                                   |
| `galaxy.subscribeTickets`     | `{ resumeFrom?: GalaxyStreamCursor, includeArchived?: boolean }`                      | `GalaxyTicketsEvent`     | `orchestration:read` | `/galaxy` (To Do / Sprints / Review / Well) mounted |
| `galaxy.subscribeOps`         | `{ channels: Array<"heavyWork" \| "deck" \| "obs" \| "release">, jobLogId?: string }` | `GalaxyOpsEvent`         | `orchestration:read` | Review / Build / Server Dash / Deck tab active      |

#### B. Control Room, Slots & Launch RPCs

| RPC Method                        | Input                                                                                                                                                                                                                                                 | Success Output                                                                                                   | Required Scope          |
| :-------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------- | :---------------------- |
| `galaxy.controlRoom.refresh`      | `{}`                                                                                                                                                                                                                                                  | `{ refreshedAt: IsoDateTime }`                                                                                   | `orchestration:read`    |
| `galaxy.controlRoom.sync`         | `{}`                                                                                                                                                                                                                                                  | `{ syncedAt: IsoDateTime }`                                                                                      | `orchestration:operate` |
| `galaxy.controlRoom.inspect`      | `{ starId?: string, slotId?: GalaxySlotId, threadId?: ThreadId }`                                                                                                                                                                                     | `GalaxyItemInspection`                                                                                           | `orchestration:read`    |
| `galaxy.slots.updateConfig`       | `{ machine: GalaxyMachineId, slot?: number, mode?: GalaxySlotMode, filmEnabled?: boolean }`                                                                                                                                                           | `{ machine: GalaxyMachineState }`                                                                                | `orchestration:operate` |
| `galaxy.slots.setPause`           | `{ slotId: GalaxySlotId, action: "pause" \| "resume" \| "clear" }`                                                                                                                                                                                    | `{ slotId: GalaxySlotId, paused: boolean }`                                                                      | `orchestration:operate` |
| `galaxy.launch.startWorker`       | `{ project: GalaxyProjectCode, machine: GalaxyMachineId, kind: "unity" \| "headless", count?: number, model: string, provider?: string, effort?: string, title: string, message: string, slotId?: GalaxySlotId, taskId?: string, cleanup?: boolean }` | `{ threadId: ThreadId, environmentId: EnvironmentId, slots: Array<GalaxySlotId>, title: string, model: string }` | `orchestration:operate` |
| `galaxy.launch.quickstartOptions` | `{ taskId: string }`                                                                                                                                                                                                                                  | `GalaxyQuickstartOptions`                                                                                        | `orchestration:read`    |
| `galaxy.launch.quickstart`        | `{ taskId: string, bucket: GalaxyWorkBucket }`                                                                                                                                                                                                        | `{ threadId: ThreadId, environmentId: EnvironmentId, slots: Array<GalaxySlotId> }`                               | `orchestration:operate` |
| `galaxy.launch.setAutopull`       | `{ armed?: boolean, pulls?: number, superMode?: boolean, machine?: GalaxyMachineId, mode?: GalaxyGravityMode }`                                                                                                                                       | `GalaxyAutopullState`                                                                                            | `orchestration:operate` |
| `galaxy.launch.requeuePlan`       | `{ only?: "stalled" \| "all" }`                                                                                                                                                                                                                       | `GalaxyRequeuePlan`                                                                                              | `orchestration:read`    |
| `galaxy.launch.requeue`           | `{ only?: "stalled" \| "all", turnOn?: boolean }`                                                                                                                                                                                                     | `GalaxyRequeueResult`                                                                                            | `orchestration:operate` |

#### C. Tickets, Sprints, Epics, Blockers & Reviews RPCs

| RPC Method                    | Input                                                                                                                                                            | Success Output                                                                 | Required Scope          |
| :---------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------- | :---------------------- |
| `galaxy.tickets.get`          | `{ id: string }`                                                                                                                                                 | `GalaxyTicketDetail` (ticket or group + events + bugs + attachments + actions) | `orchestration:read`    |
| `galaxy.tickets.ready`        | `{ game: GalaxyGameKey }`                                                                                                                                        | `{ tickets: Array<GalaxyReadyTicket> }`                                        | `orchestration:read`    |
| `galaxy.tickets.create`       | `{ id?: string, game: GalaxyGameKey, title: string, body?: string, doneWhen?: string, priority?: 0\|1\|2\|3\|4, attachmentIds?: Array<string> }`                 | `{ ticket: GalaxyTicket }`                                                     | `orchestration:operate` |
| `galaxy.tickets.update`       | `{ id: string, title?: string, body?: string, doneWhen?: string, game?: GalaxyGameKey }`                                                                         | `{ ticket: GalaxyTicket }`                                                     | `orchestration:operate` |
| `galaxy.tickets.transition`   | `{ id: string, action: "claim" \| "done" \| "park" \| "drop" \| "back" \| "answer", text?: string, note?: string, who?: string }`                                | `{ ticket: GalaxyTicket }`                                                     | `orchestration:operate` |
| `galaxy.tickets.setPriority`  | `{ id: string, priority: 0\|1\|2\|3\|4, who?: string }`                                                                                                          | `{ id: string, priority: number }`                                             | `orchestration:operate` |
| `galaxy.tickets.delete`       | `{ id: string }`                                                                                                                                                 | `{ deletedIds: Array<string> }`                                                | `orchestration:operate` |
| `galaxy.tickets.restore`      | `{ ids: Array<string> }`                                                                                                                                         | `{ restoredIds: Array<string> }`                                               | `orchestration:operate` |
| `galaxy.tickets.draft`        | `{ text: string, attachmentIds?: Array<string> }`                                                                                                                | `GalaxyTicketDraft`                                                            | `orchestration:operate` |
| `galaxy.tickets.cleared`      | `{ ids: Array<string> }`                                                                                                                                         | `{ cleared: Array<GalaxyClearedTicket> }`                                      | `orchestration:read`    |
| `galaxy.tickets.epics`        | `{}`                                                                                                                                                             | `{ epics: Array<GalaxyEpic>, regrouping: boolean }`                            | `orchestration:read`    |
| `galaxy.tickets.regroupEpics` | `{}`                                                                                                                                                             | `{ started: boolean }`                                                         | `orchestration:operate` |
| `galaxy.sprints.history`      | `{ sprintId?: number }`                                                                                                                                          | `GalaxySprintBurndown`                                                         | `orchestration:read`    |
| `galaxy.sprints.mutate`       | `{ action: "new" \| "start" \| "pause" \| "close" \| "add" \| "remove" \| "reorder", sprintId?: number, itemId?: string, beforeItemId?: string, name?: string }` | `{ sprints: Array<GalaxySprint> }`                                             | `orchestration:operate` |
| `galaxy.blockers.file`        | `{ taskId: string, ask: string, options: Array<string>, threadId?: ThreadId }`                                                                                   | `{ blocker: GalaxyBlocker }`                                                   | `orchestration:operate` |
| `galaxy.blockers.decide`      | `{ blockerId: string, choice: string, label?: string, note?: string }`                                                                                           | `{ blockerId: string, cleared: Array<string> }`                                | `orchestration:operate` |
| `galaxy.reviews.status`       | `{}`                                                                                                                                                             | `{ pending: Array<GalaxyReviewItem>, blocks: Array<GalaxyBlocker> }`           | `orchestration:read`    |
| `galaxy.reviews.submit`       | `{ taskId: string, summary: string, change: string, look: Array<string>, live: string, clips: Array<string>, sha?: string, threadId?: ThreadId }`                | `{ review: GalaxyReviewItem }`                                                 | `orchestration:operate` |
| `galaxy.reviews.verdict`      | `{ taskIds: Array<string>, verdict: "approve" \| "changes", note?: string }`                                                                                     | `{ done: Array<string>, gone: Array<string>, cleared: Array<string> }`         | `orchestration:operate` |
| `galaxy.reviews.portalIndex`  | `{}`                                                                                                                                                             | `GalaxyReviewPortalIndex`                                                      | `orchestration:read`    |
| `galaxy.reviews.portalAction` | `{ action: "rescan" \| "dedupe" \| "setAutoUpload" \| "restore", ids?: Array<string>, all?: boolean, enabled?: boolean, clipId?: string }`                       | `GalaxyReviewPortalActionResult`                                               | `orchestration:operate` |

#### D. Routing, Models, Fuel, Worker Context & Board Settings RPCs

| RPC Method                         | Input                                                                         | Success Output                                                                     | Required Scope       |
| :--------------------------------- | :---------------------------------------------------------------------------- | :--------------------------------------------------------------------------------- | :------------------- |
| `galaxy.routing.getModels`         | `{ forceRefresh?: boolean }`                                                  | `GalaxyModelsView` (buckets, catalog, `projectWorkers`, provider health, `readAt`) | `orchestration:read` |
| `galaxy.routing.saveModels`        | `{ tiers?: GalaxyModelBuckets, projectWorkers?: GalaxyProjectWorkersMatrix }` | `{ savedAt: IsoDateTime }`                                                         | `settings:write`     |
| `galaxy.routing.simulate`          | `{ task: string, machine: "all" \| GalaxyMachineId }`                         | `GalaxyRoutingSimulation`                                                          | `orchestration:read` |
| `galaxy.routing.setProviderPower`  | `{ providers: Record<string, boolean> }`                                      | `{ power: GalaxyProviderPower, fuel: Array<GalaxyProviderFuel> }`                  | `providers:manage`   |
| `galaxy.routing.refreshFuel`       | `{}`                                                                          | `{ fuel: Array<GalaxyProviderFuel>, note: string }`                                | `orchestration:read` |
| `galaxy.routing.setSpend`          | `{ mode?: GalaxySpendMode, sync?: boolean, machine?: GalaxyMachineId }`       | `GalaxySpendState`                                                                 | `settings:write`     |
| `galaxy.routing.getWorkerContext`  | `{ probeLocal?: boolean }`                                                    | `GalaxyWorkerContextView`                                                          | `orchestration:read` |
| `galaxy.routing.saveWorkerContext` | `{ config: GalaxyWorkerContextPatch }`                                        | `GalaxyWorkerContextView`                                                          | `settings:write`     |
| `galaxy.routing.previewContext`    | `{ machine: GalaxyMachineId, project: GalaxyProjectCode, taskId?: string }`   | `{ manifest: GalaxyProvisionManifest, rendered: string }`                          | `orchestration:read` |
| `galaxy.routing.provisionPlan`     | `{ machine: GalaxyMachineId }`                                                | `GalaxyProvisionPlan`                                                              | `orchestration:read` |
| `galaxy.routing.readContextDoc`    | `{ name: "AGENTS.md" \| "battlepopesagents.md" \| "assignments.md" }`         | `{ name: string, markdown: string }`                                               | `orchestration:read` |
| `galaxy.settings.get`              | `{}`                                                                          | `GalaxyBoardSettings`                                                              | `orchestration:read` |
| `galaxy.settings.update`           | `Partial<GalaxyBoardSettingsValues>`                                          | `GalaxyBoardSettings`                                                              | `settings:write`     |

#### E. Heavy Work Queue, Builds, Releases, Server Dash, Telemetry & Deck RPCs

| RPC Method                           | Input                                                                                                                                                                                                                                                           | Success Output                                        | Required Scope          |
| :----------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------- | :---------------------- |
| `galaxy.heavyWork.buildPlan`         | `{}`                                                                                                                                                                                                                                                            | `GalaxyBuildPlan`                                     | `orchestration:read`    |
| `galaxy.heavyWork.buildCommits`      | `{ target: string, ref?: string }`                                                                                                                                                                                                                              | `GalaxyBuildCommits`                                  | `orchestration:read`    |
| `galaxy.heavyWork.buildHistory`      | `{}`                                                                                                                                                                                                                                                            | `GalaxyBuildHistory`                                  | `orchestration:read`    |
| `galaxy.heavyWork.buildDetail`       | `{ buildId: string }`                                                                                                                                                                                                                                           | `GalaxyBuildDetail`                                   | `orchestration:read`    |
| `galaxy.heavyWork.submitBuild`       | `{ targets: Array<string>, who?: string, sha?: string, machines?: Record<string, GalaxyMachineId \| "auto">, refs?: Record<string, string>, configs?: Record<string, string>, clean?: boolean, tests?: boolean, next?: boolean, keep?: number, note?: string }` | `{ queued: Array<string> }`                           | `orchestration:operate` |
| `galaxy.heavyWork.jobLog`            | `{ jobId: string, maxBytes?: number }`                                                                                                                                                                                                                          | `{ jobId: string, text: string, truncated: boolean }` | `orchestration:read`    |
| `galaxy.heavyWork.clearJobs`         | `{ ids?: Array<string>, all?: boolean }`                                                                                                                                                                                                                        | `{ cleared: number }`                                 | `orchestration:operate` |
| `galaxy.heavyWork.dispatchDeckFilm`  | `{ scriptEntryId?: string }`                                                                                                                                                                                                                                    | `{ entryId: string, target: string, jobId: string }`  | `orchestration:operate` |
| `galaxy.heavyWork.releaseState`      | `{}`                                                                                                                                                                                                                                                            | `GalaxyReleaseState`                                  | `orchestration:read`    |
| `galaxy.heavyWork.releasePlan`       | `{ shas?: Record<string, string> }`                                                                                                                                                                                                                             | `GalaxyReleasePlan`                                   | `orchestration:read`    |
| `galaxy.heavyWork.releaseLog`        | `{ releaseId: string }`                                                                                                                                                                                                                                         | `{ releaseId: string, text: string }`                 | `orchestration:read`    |
| `galaxy.heavyWork.startRelease`      | `{ shas?: Record<string, string> }`                                                                                                                                                                                                                             | `GalaxyReleaseState`                                  | `environment:maintain`  |
| `galaxy.heavyWork.retryRelease`      | `{ releaseId: string }`                                                                                                                                                                                                                                         | `GalaxyReleaseState`                                  | `environment:maintain`  |
| `galaxy.deck.status`                 | `{ refresh?: boolean, freshShot?: boolean }`                                                                                                                                                                                                                    | `GalaxyDeckNodeStatus`                                | `orchestration:read`    |
| `galaxy.deck.control`                | `{ action: "find" \| "wake" \| "film" \| "qa" \| "shot" \| "pull", seconds?: number, fps?: number, note?: string }`                                                                                                                                             | `GalaxyDeckControlResult`                             | `orchestration:operate` |
| `galaxy.telemetry.obs`               | `{}`                                                                                                                                                                                                                                                            | `GalaxyObsSnapshot`                                   | `diagnostics:read`      |
| `galaxy.telemetry.refreshObs`        | `{}`                                                                                                                                                                                                                                                            | `GalaxyObsSnapshot`                                   | `diagnostics:read`      |
| `galaxy.telemetry.serverDash`        | `{ force?: boolean }`                                                                                                                                                                                                                                           | `GalaxyServerDashState`                               | `diagnostics:read`      |
| `galaxy.telemetry.discordFeeds`      | `{}`                                                                                                                                                                                                                                                            | `{ feeds: Array<GalaxyDiscordFeed> }`                 | `orchestration:read`    |
| `galaxy.telemetry.triage`            | `{}`                                                                                                                                                                                                                                                            | `GalaxyTriageState`                                   | `orchestration:read`    |
| `galaxy.telemetry.triageAction`      | `{ action: "scan" \| "dismiss" \| "restore", keys?: Array<string> }`                                                                                                                                                                                            | `GalaxyTriageState`                                   | `orchestration:operate` |
| `galaxy.telemetry.scanCleanup`       | `{}`                                                                                                                                                                                                                                                            | `GalaxyDiskCleanupReport`                             | `environment:maintain`  |
| `galaxy.telemetry.queueCleanup`      | `{ typedConfirmation: string, runningToken: string }`                                                                                                                                                                                                           | `{ ok: boolean, jobId?: string, message: string }`    | `environment:maintain`  |
| `galaxy.telemetry.shipTestunaClient` | `{ sha: string, typedConfirmation: string }`                                                                                                                                                                                                                    | `{ ok: boolean, message: string }`                    | `environment:maintain`  |
| `galaxy.telemetry.restartTestuna`    | `{ typedConfirmation: string, runningToken: string }`                                                                                                                                                                                                           | `{ ok: boolean, message: string }`                    | `environment:maintain`  |
| `galaxy.telemetry.refreshTicker`     | `{}`                                                                                                                                                                                                                                                            | `GalaxyTickerState`                                   | `orchestration:operate` |
| `galaxy.telemetry.heat`              | `{}`                                                                                                                                                                                                                                                            | `GalaxyHeatReport`                                    | `diagnostics:read`      |
| `galaxy.telemetry.efficiency`        | `{ hours?: number }`                                                                                                                                                                                                                                            | `GalaxyEfficiencyReport`                              | `diagnostics:read`      |
| `galaxy.telemetry.pulse`             | `{}`                                                                                                                                                                                                                                                            | `GalaxyPulseReport`                                   | `diagnostics:read`      |
| `galaxy.telemetry.analysis`          | `{}`                                                                                                                                                                                                                                                            | `GalaxyAnalysisReport`                                | `orchestration:read`    |
| `galaxy.telemetry.history`           | `{}`                                                                                                                                                                                                                                                            | `{ entries: Array<GalaxyHistoryEntry> }`              | `orchestration:read`    |
| `galaxy.telemetry.ask`               | `{ question: string, history?: Array<{ role: "user" \| "assistant", text: string }> }`                                                                                                                                                                          | `GalaxyAskResponse`                                   | `orchestration:read`    |

### 4.4 Live Subscription & Delta Event Schemas

Following [`docs/internals/09_connection-runtime.md`](./internals/09_connection-runtime.md) and [`docs/internals/16_performance-regressions.md`](./internals/16_performance-regressions.md), every subscription carries a `(eventLogId, seq)` cursor so reconnects resume incrementally instead of re-sending full snapshots, and falls back to an authoritative snapshot when `eventLogId` mismatches or `seq` fell out of the bounded replay window (default 512 events per hub).

```ts
// packages/contracts/src/galaxyStreams.ts
export const GalaxyStreamCursor = Schema.Struct({
  eventLogId: Schema.String, // fresh UUID generated on Authority startup
  seq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

export const GalaxyControlRoomEvent = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("snapshot"),
    cursor: GalaxyStreamCursor,
    machines: Schema.Array(GalaxyMachineState),
    externalAgents: Schema.Array(GalaxySlotMember), // Claude Desktop / alien workers not bound to a numbered slot
    providerFuel: Schema.Array(GalaxyProviderFuel),
    providerPower: GalaxyProviderPower,
    autopull: GalaxyAutopullState,
    spend: GalaxySpendState,
    projectTotals: Schema.Array(GalaxyProjectProgress),
    heavyWorkSummary: GalaxyHeavyWorkSummary,
    lights: GalaxyObsLights,
    ticker: GalaxyTickerState,
    settings: GalaxyBoardSettings,
  }),
  Schema.Struct({ kind: Schema.Literal("synchronized"), cursor: GalaxyStreamCursor }),
  Schema.Struct({
    kind: Schema.Literal("machine.updated"),
    cursor: GalaxyStreamCursor,
    machine: GalaxyMachineState,
  }),
  Schema.Struct({
    kind: Schema.Literal("slot.updated"),
    cursor: GalaxyStreamCursor,
    slot: GalaxySlot,
  }),
  Schema.Struct({
    kind: Schema.Literal("externalAgents.updated"),
    cursor: GalaxyStreamCursor,
    externalAgents: Schema.Array(GalaxySlotMember),
  }),
  Schema.Struct({
    kind: Schema.Literal("fuel.updated"),
    cursor: GalaxyStreamCursor,
    providerFuel: Schema.Array(GalaxyProviderFuel),
    providerPower: GalaxyProviderPower,
  }),
  Schema.Struct({
    kind: Schema.Literal("autopull.updated"),
    cursor: GalaxyStreamCursor,
    autopull: GalaxyAutopullState,
  }),
  Schema.Struct({
    kind: Schema.Literal("spend.updated"),
    cursor: GalaxyStreamCursor,
    spend: GalaxySpendState,
  }),
  Schema.Struct({
    kind: Schema.Literal("heavyWork.summary"),
    cursor: GalaxyStreamCursor,
    summary: GalaxyHeavyWorkSummary,
  }),
  Schema.Struct({
    kind: Schema.Literal("lights.updated"),
    cursor: GalaxyStreamCursor,
    lights: GalaxyObsLights,
  }),
  Schema.Struct({
    kind: Schema.Literal("ticker.updated"),
    cursor: GalaxyStreamCursor,
    ticker: GalaxyTickerState,
  }),
  Schema.Struct({
    kind: Schema.Literal("settings.updated"),
    cursor: GalaxyStreamCursor,
    settings: GalaxyBoardSettings,
  }),
]);

export const GalaxyTicketsEvent = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("snapshot"),
    cursor: GalaxyStreamCursor,
    tickets: Schema.Array(GalaxyTicketSummary), // bounded fields; full body fetched via galaxy.tickets.get
    groups: Schema.Array(GalaxyGroupSummary),
    sprints: Schema.Array(GalaxySprint),
    blockers: Schema.Array(GalaxyBlocker),
    parkedBlockers: Schema.Array(GalaxyBlocker),
    reviews: Schema.Array(GalaxyReviewItem),
    bottlenecks: Schema.Array(GalaxyBottleneck),
    filmScript: GalaxyFilmScriptSummary,
  }),
  Schema.Struct({ kind: Schema.Literal("synchronized"), cursor: GalaxyStreamCursor }),
  Schema.Struct({
    kind: Schema.Literal("ticket.upserted"),
    cursor: GalaxyStreamCursor,
    ticket: GalaxyTicketSummary,
  }),
  Schema.Struct({
    kind: Schema.Literal("ticket.deleted"),
    cursor: GalaxyStreamCursor,
    ids: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("sprints.updated"),
    cursor: GalaxyStreamCursor,
    sprints: Schema.Array(GalaxySprint),
  }),
  Schema.Struct({
    kind: Schema.Literal("blockers.updated"),
    cursor: GalaxyStreamCursor,
    blockers: Schema.Array(GalaxyBlocker),
    parkedBlockers: Schema.Array(GalaxyBlocker),
  }),
  Schema.Struct({
    kind: Schema.Literal("reviews.updated"),
    cursor: GalaxyStreamCursor,
    reviews: Schema.Array(GalaxyReviewItem),
  }),
  Schema.Struct({
    kind: Schema.Literal("bottlenecks.updated"),
    cursor: GalaxyStreamCursor,
    bottlenecks: Schema.Array(GalaxyBottleneck),
  }),
  Schema.Struct({
    kind: Schema.Literal("filmScript.updated"),
    cursor: GalaxyStreamCursor,
    filmScript: GalaxyFilmScriptSummary,
  }),
]);

export const GalaxyOpsEvent = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("heavyWork.updated"),
    cursor: GalaxyStreamCursor,
    queue: GalaxyHeavyWorkQueueState,
  }),
  Schema.Struct({
    kind: Schema.Literal("heavyWork.logChunk"),
    cursor: GalaxyStreamCursor,
    jobId: Schema.String,
    chunk: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("deck.status"),
    cursor: GalaxyStreamCursor,
    status: GalaxyDeckNodeStatus,
  }),
  Schema.Struct({
    kind: Schema.Literal("obs.updated"),
    cursor: GalaxyStreamCursor,
    obs: GalaxyObsSnapshot,
  }),
  Schema.Struct({
    kind: Schema.Literal("release.updated"),
    cursor: GalaxyStreamCursor,
    release: GalaxyReleaseState,
  }),
]);
```

**Wire Budget Discipline:**

- `GalaxyControlRoomEvent` initial snapshot targets **< 40 KB uncompressed** (~8 KB gzipped over `perMessageDeflate`), compared to ~800 KB on legacy `/galaxy-live.json`.
- `GalaxyTicketSummary` omits full markdown bodies and event logs (loaded on click via `galaxy.tickets.get`), keeping initial ticket snapshots bounded even past 2,500 tickets.
- Steady-state slot/heartbeat updates emit single-entity deltas (< 2 KB) only when state changes — zero polling loops when idle.

### 4.5 HTTP Endpoints (`EnvironmentHttpApi` + Binary Media & CLI Bridge)

Binary media, large uploads, and Python CLI compatibility use authenticated HTTP routes on `apps/server` (matching [`docs/internals/04_environment-auth.md`](./internals/04_environment-auth.md) and [`09_connection-runtime.md`](./internals/09_connection-runtime.md)):

| HTTP Endpoint                                          | Auth Mechanism                                                                               | Purpose & Constraints                                                                                                                                                                                                                                                             |
| :----------------------------------------------------- | :------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/galaxy/media/review-clip?task=&i=`           | `authenticateMediaRequest` (`orchestration:read`) / signed `AssetAccess` URL                 | HTTP 206 `Range` video streaming (2 MiB max open-ended slice cap to prevent Chromium connection pool starvation); R2 fetch-through cache on PC1                                                                                                                                   |
| `GET /api/galaxy/media/review-thumb?task=&i=`          | `authenticateMediaRequest` (`orchestration:read`)                                            | JPEG/PNG thumbnail (`Cache-Control: private, max-age=300`)                                                                                                                                                                                                                        |
| `GET /api/galaxy/media/film-clip?id=`                  | `authenticateMediaRequest` (`orchestration:read`)                                            | Range-streamed MP4 from film queue outbox                                                                                                                                                                                                                                         |
| `GET /api/galaxy/media/portal-clip?id=`                | `authenticateMediaRequest` (`orchestration:read`)                                            | Range-streamed MP4 from review portal index                                                                                                                                                                                                                                       |
| `GET /api/galaxy/media/attachment/:ticketId/:filename` | `authenticateMediaRequest` (`orchestration:read`)                                            | Canonical single-file serve from `todo/attachments/<safeId>/` (no path traversal, verified inode)                                                                                                                                                                                 |
| `GET /api/galaxy/media/deck-shot?fresh=0\|1`           | `authenticateMediaRequest` (`orchestration:read`)                                            | Latest Deck screenshot PNG (proxied from PC3 over PeerLink when `fresh=1`)                                                                                                                                                                                                        |
| `POST /api/galaxy/attachments/upload?ticketId=`        | Bearer / DPoP (`orchestration:operate`)                                                      | Direct binary/multipart upload (max 24 MB, survives WS reconnects)                                                                                                                                                                                                                |
| `GET/POST /api/galaxy/cli/*`                           | Local loopback session token or DPoP/Bearer (`orchestration:read` / `orchestration:operate`) | Compatibility REST adapter for `todo_cli.py` (`/tickets/:id`, `/tickets/ready`, `/tickets/act`, `/tickets/priority`, `/tickets/add`), `tickets.py` (`/reviews/submit`, `/blockers/file`, `/tickets/status`), `progress.py` (`/progress`), `record_model_result.py` (`/scorecard`) |

### 4.6 Native MCP Tools on PC1 (`/mcp`)

Registered in `apps/server/src/mcp/McpToolAccess.ts` so worker agents on PC1, PC2, and PC3 can interact with the board natively without shell scripts or SSH tunnels:

| MCP Tool Name            | Access Level | Backing Service Method                         |
| :----------------------- | :----------- | :--------------------------------------------- |
| `galaxy_ticket_show`     | `read-only`  | `GalaxyTicketService.get`                      |
| `galaxy_ticket_ready`    | `read-only`  | `GalaxyTicketService.ready`                    |
| `galaxy_ticket_claim`    | `operate`    | `GalaxyTicketService.transition(..., "claim")` |
| `galaxy_ticket_done`     | `operate`    | `GalaxyTicketService.transition(..., "done")`  |
| `galaxy_ticket_add`      | `operate`    | `GalaxyTicketService.create`                   |
| `galaxy_review_submit`   | `operate`    | `GalaxyTicketService.submitReview`             |
| `galaxy_blocker_file`    | `operate`    | `GalaxyTicketService.fileBlocker`              |
| `galaxy_progress_report` | `operate`    | `GalaxySlotService.reportProgress`             |
| `galaxy_slot_status`     | `read-only`  | `GalaxySlotService.summary`                    |

### 4.7 Shared Client Runtime (`packages/client-runtime/src/state/galaxy*.ts`)

Per `AGENTS.md`, non-rendering state lives in `packages/client-runtime`, never duplicated inside `apps/web`:

- `packages/client-runtime/src/state/galaxyControlRoom.ts`: Environment-scoped Effect Atom subscribing to `galaxy.subscribeControlRoom`, applying deltas, preserving read-only cached snapshot across transient disconnects (marked `stale: true`), and unsubscribing when the last consumer unmounts.
- `packages/client-runtime/src/state/galaxyTickets.ts`: Environment-scoped Atom for `galaxy.subscribeTickets` + `galaxy.tickets.*` mutations wrapped in `createEnvironmentRpcCommand`.
- `packages/client-runtime/src/state/galaxyOps.ts`: On-demand Atom family for `galaxy.subscribeOps` channels and lazy RPC queries (`analysis`, `efficiency`, `pulse`, `serverDash`, `routing.simulate`).
- Permission gating uses existing `permissionAtom` against `CLIENT_GUARDED_RPC_SCOPES` so read-only viewers see honest disabled controls while the server remains authoritative.

---

## 5. Multi-Machine Transport Design (Zero SSH `-R 8766`)

This design eliminates **every** ad-hoc SSH tunnel (`-R 8766`, `-L 3774`), Windows Devkit RSA key dependency, hardcoded `192.168.1.160` IP assumption, and R2 polling loop for machine telemetry.

### 5.1 Environment Roles & Addressing

| Machine                                                      | Role                                                                       | `alwaysOn` | Listening / Reachability                                                                                           |
| :----------------------------------------------------------- | :------------------------------------------------------------------------- | :--------- | :----------------------------------------------------------------------------------------------------------------- |
| **PC1 Desktop** (`DESKTOP-J9L5L4Q`)                          | **Authority** + Windows Unity/Headless Worker                              | `true`     | Loopback + `PrivateNetworkListener` (LAN) + Tailscale (`tailscale serve` / tailnet IP) + optional T3 Connect relay |
| **PC2 Laptop** (`LAPTOP-7IU26AOL`)                           | **Worker** + Native Client (Windows Unity/Headless + WSL Linux build lane) | `false`    | Loopback + LAN + Tailscale                                                                                         |
| **PC3 Steam Deck** (`STEAM DECK`)                            | **Worker** + Native Client (Linux Headless `SD1`/`SD2` + Deck QA/Film)     | `false`    | Loopback + LAN + Tailscale                                                                                         |
| **Alien / External Workers** (e.g., Claude Desktop sessions) | Observed non-T3 seats on their host OS                                     | N/A        | Discovered locally by their host's `GalaxySlotService` (`ExternalWorkerObserver`) and reported in `externalAgents` |

All route probes verify the target's `EnvironmentId` via `/.well-known/t3/environment` before sending credentials (per [`docs/internals/05_remote.md`](./internals/05_remote.md)). Loopback is never used as a fallback for a remote environment, and HTTPS-paired tokens never downgrade to plain HTTP.

### 5.2 Channel 1 — UI Clients (PC2, PC3, Mobile/Web) → PC1 Authority

1. During one-time setup (or via `PeerClientPairing`), the Gravity Engine app on PC3 Steam Deck and PC2 Laptop pairs with **PC1 Authority** as a saved remote environment in `packages/client-runtime`'s connection catalog, storing PC1's ordered routes: `[LAN, Tailscale, T3 Connect]`.
2. `packages/client-runtime`'s connection supervisor races/probes routes automatically (always preferring the last working route and seamlessly failing over from LAN to Tailscale when roaming), maintaining a DPoP-bound auto-renewing WebSocket session.
3. On `/galaxy`, `GalaxyPage` selects the connected environment advertising `capabilities.galaxyNativeBoard === true` (PC1 Authority) — **not** the Steam Deck's own loopback server.
4. Meanwhile, local chats and local terminal work on the Deck still target the Deck's own local environment seamlessly inside the same native app and `GalaxyChatDock`.
5. **Result:** The Steam Deck UI renders live PC1 board state, submits ticket edits, watches review clips, and launches workers across all 3 PCs over authenticated WebSocket RPC + HTTP media routes directly to PC1 — **zero `127.0.0.1:8766` proxy and zero `-R 8766` tunnel.**

### 5.3 Channel 2 — PC1 Authority ↔ PC2 / PC3 Workers (Authenticated Peer Links)

PC1 links to PC2 and PC3 using T3's existing **`PeerLinks`** (`apps/server/src/peer/PeerLinks.ts`, `t3code-peer-link` OAuth client with stored route list `[LAN, Tailscale]` and automatic session expiry renewal).

#### Peer-Link Galaxy Extension Routes (`/api/links/galaxy/*`)

Mounted on every machine with `galaxyWorkerNode: true` (PC1, PC2, PC3), reusing the exact `admitLink` middleware from [`apps/server/src/peer/linkThreadHttp.ts`](../apps/server/src/peer/linkThreadHttp.ts) (rejects browser `Origin` headers, verifies `peerLink` OAuth bearer token, renews link expiry, respects `managedPolicy.limits.linkedEnvironments`):

| Peer Route                            | Method                                                      | Purpose                                                                                                                                                                                                                                                                                                                               | Replaces                                                                                                                            |
| :------------------------------------ | :---------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------- |
| `/api/links/galaxy/node-status`       | `GET`                                                       | Returns `GalaxyPeerNodeStatus`: OS/host resources (CPU, RAM, disk, battery, AC power), active Steam game detection (Deck `/proc` check ignoring Gravity Engine AppId `3687743182`), local provider health & `UsageService` limits, active thread summaries, active local jobs, and known NIC MAC addresses (for optional Wake-on-LAN) | `deck_lane.py` SSH `_WORKER_PROBE`, `deck_status.py`, `deck_provider_check.py`, `laptop_provider_check.py`, R2 `health/laptop.json` |
| `/api/links/galaxy/screen-shot`       | `GET`                                                       | Captures/returns Deck PNG screenshot (`?ifOlderSec=2`)                                                                                                                                                                                                                                                                                | `ssh deck_shot.sh`                                                                                                                  |
| `/api/links/galaxy/terminal-tail`     | `GET`                                                       | Returns bounded tail (last 40 lines) of worker log/screen                                                                                                                                                                                                                                                                             | `ssh cat ~/galaxy/worker-screen.txt`                                                                                                |
| `/api/links/galaxy/jobs`              | `POST`                                                      | Submits an allowlisted worker job (`deck-film`, `deck-qa`, `laptop-film`, `laptop-build`) with typed JSON params (no tar/base64/nohup over SSH)                                                                                                                                                                                       | `deck_lane._dispatch` SSH tar push & `laptop_lane.py` R2 queue                                                                      |
| `/api/links/galaxy/jobs/:id`          | `GET`                                                       | Returns job state, exit code, artifact metadata & SHA-256, and recent log tail                                                                                                                                                                                                                                                        | `deck_status.py` SSH polling                                                                                                        |
| `/api/links/galaxy/jobs/:id/artifact` | `GET`                                                       | Streams finished job artifact (e.g., MP4 clip / QA JSON) directly from PC2/PC3 to PC1 for local staging + PC1-proxied R2 upload                                                                                                                                                                                                       | `laptop_r2_uploader.py` / manual scp pulls                                                                                          |
| `/api/links/galaxy/threads/launch`    | _(Existing `/mcp` `t3_thread_launch` via `PeerForwarding`)_ | Launches native worker thread on PC2/PC3 with provisioned context & returns `ThreadId`; live transcripts stream via existing `PeerThreadRelay`                                                                                                                                                                                        | `t3 thread start` CLI & `delegate_task` workarounds                                                                                 |

### 5.4 Channel 3 — Worker Agents & CLIs on PC2/PC3 → PC1 Authority (Eliminating `GE_TODO_API=http://127.0.0.1:8766`)

Worker chats running on PC3 Steam Deck (or PC2 Laptop) need to read tickets (`show`, `ready`), claim/close tickets (`claim`, `done`), submit reviews/blockers (`tickets.py review/block`), and report step progress (`progress.py`):

1. **Primary Path (Native MCP Tools over PeerLink):** PC2 and PC3 maintain a reverse `PeerLink` to PC1 Authority (scoped to `galaxy_*` tools and read-only thread queries, or full-access when explicitly granted). Worker agents call `galaxy_ticket_show`, `galaxy_ticket_done`, `galaxy_review_submit`, `galaxy_blocker_file`, and `galaxy_progress_report` directly over `/mcp`!
2. **CLI Compatibility Path (Zero-Tunnel Local Proxy):** For existing Python scripts (`todo_cli.py`, `tickets.py`, `progress.py`, `record_model_result.py`), PC2/PC3's local `apps/server` mounts `GET/POST /api/galaxy/cli/*` on loopback (`127.0.0.1:<t3-port>`) and **proxies those authenticated calls over its `PeerLink` to PC1 Authority's `/api/links/galaxy/cli/*`**.
   - `GalaxyLaunchService` injects `GE_TODO_API=http://127.0.0.1:<local-t3-port>/api/galaxy/cli` and a per-thread scoped bearer token into spawned worker environments (never exposing long-lived credentials on disk).
   - **Result:** `todo_cli.py done GE-100 --sha <sha>` works identically on PC1, PC2, and PC3 with **zero `-R 8766` SSH tunnel**.

### 5.5 Sleep, Wake, Wi-Fi Changes & Offline Resilience

- **Honest Offline State:** Because PC2 and PC3 advertise `alwaysOn: false`, PC1's `GalaxyPeerBridge` polls `/api/links/galaxy/node-status` every 15 s (or 3 s while the Deck pane is open) with a 3 s LAN / 8 s Tailscale timeout. After 3 missed beats (45 s) or an explicit shutdown notification (`POST /api/links/galaxy/going-offline` sent from Electron's `before-quit` / `suspend` hook), PC1 marks the machine `online: false` cleanly.
- **No Subnet Brute-Force Scanning:** Tailscale MagicDNS / tailnet IP + saved LAN addresses handle Wi-Fi DHCP changes cleanly. `deck.control({ action: "find" })` probes saved peer routes (LAN + Tailscale) and refreshes `DirectEndpoints` rather than SSH-scanning 254 IPs.
- **Optional Wake-on-LAN:** `deck.control({ action: "wake" })` continues to send UDP port 9 magic packets from PC1 using NIC MAC addresses reported in the last `node-status` payload, then watches `PeerLinks.resolve` for up to 75 s.
- **Queued Jobs Survive Sleep:** Jobs submitted to an offline Deck/Laptop stay `queued` in PC1's `GalaxyHeavyWorkService` and dispatch automatically on the first healthy peer probe. Running jobs that go silent for >10 minutes transition cleanly to `gave_back`.
- **Credential & Media Boundary Preserved:** Steam Deck never receives Cloudflare R2 write keys, Steamworks upload credentials, or SV2D production DB credentials (`worker-context.json` `proxy_only` / `forbidden` policies). Finished Deck clips stream over PeerLink (`/api/links/galaxy/jobs/:id/artifact`) to PC1, which handles R2 archival.

---

## 6. Native UI (`apps/web`), Packaging (`apps/desktop`) & Steam Deck UX

### 6.1 Native React Workspace (`apps/web/src/components/galaxy/`)

- **Zero `<iframe>`:** `GalaxyPage.tsx` drops `BoardFrame`, `useGalaxyBoardAddress`, `withGalaxyEmbedQuery`, and `postMessage` listeners (`isTrustedGalaxyFrameEvent`, `parseGalaxyShellOpenMessage`, `parseGalaxyBoardStatusMessage`).
- **Single Unified Chrome:**
  - Top bar: `WorkspacePageHeader` holds the compact Galaxy tab bar (`Gravity Well`, `To Do`, `Review`, `Build`, `Models`, `Dash`, `Analysis`, `Deck`, `Controls`), Authority environment selector (when >1 Authority is connected), quick actions (`+ New Ticket`, `Assign Worker`, `Requeue Stalled`), and native toggles for **Threads** (`SidebarChrome`), **Chat** (`GalaxyChatDock`), and **Settings** (`/settings`).
  - Settings consolidation: Move `fuel_floor_pct`, `batch_timeout_min`, `small_width_px`, `small_height_px`, and Authority connection settings into a native **Gravity Engine** section inside `/settings` (`apps/web/src/routes/_chat.settings.tsx`).
- **Lazy Code Splitting (`verify-eager-chunks.ts` compliance):** Only the Galaxy shell and active tab load eagerly; `ToDoView`, `ReviewView`, `BuildView`, `ModelsView`, `ServerDashView`, `AnalysisView`, `DeckView`, and `ControlsView` load via `React.lazy` chunks.
- **GPU & Battery Discipline (`AGENTS.md` compliance):** The 2D Galaxy Well canvas (`GalaxyWellCanvas.tsx`) renders on-demand on state/camera/hover changes and caps ambient orbital animation to 30 fps (0 fps when hidden, inactive tab, or `prefers-reduced-motion: reduce`) — never pegging GPU on high-refresh monitors or draining Steam Deck battery.
- **Steam Deck 1280×800 Responsive Layout:** Below `1440px`, `GalaxyChatDock` and the Operations Deck collapse cleanly into dismissible overlay drawers with touch/mouse-friendly hit targets and zero clipped header controls.
- **Direct Mouse-First Steam Deck Controls:** `apps/web/src/lib/gamepadNav.ts` dispatches `tab-prev`/`tab-next`, `subtab-prev`/`subtab-next`, `hotkey:*`, `back`, `legend-toggle`, and hovered-container `scroll` directly into a typed React/Store event bus (`galaxyControlsBus`) — deleting all iframe `sg-deck-action` / `sg-deck-state` `postMessage` code while keeping `docs/steam-deck/controller_neptune_gravity_engine.vdf` unchanged.

### 6.2 Native Packaging & Self-Updater (GE-104)

- **Self-Contained Bundles Only:** Retire `DesktopCustomFrontend.ts` disk-override directory watching (`customFrontend.directory`), `ge_watch.sh`, `ge-watch.timer`, `ge_bundle.py`, `ge-bundles/`, and `rebuild_deck_app.sh`. The Electron main process always serves the web assets bundled inside its own `app.asar`, eliminating UI/server contract skew forever.
- **Reproducible Release Builds (`scripts/build-desktop-artifact.ts`):**
  - Linux x64 AppImage (`GravityEngine-<version>-x86_64.AppImage` + `latest-linux.yml` with SHA-512/SHA-256 digests) built cleanly on Ubuntu 24.04 / PC1-PC2 WSL Debian / Deck `gedeb`.
  - Windows x64 NSIS installer (`GravityEngine-Setup-<version>.exe` + `latest.yml` with SHA-512/SHA-256 digests).
  - Published via a reproducible GitHub Releases workflow (`galaxy-desktop.yml` `workflow_dispatch` / tag trigger) or private LAN/R2 release bucket.
- **Wired Native Updater (`apps/desktop/src/updates/DesktopUpdates.ts`):**
  - Configure `electron-updater` feed URL to `unclenomics/swarm-galaxy` releases (respecting `DesktopUpdatePolicy` and `alwaysOn` download rules from `09_connection-runtime.md`).
  - Enforce checksum verification (`sha512`/`sha256`), download progress UI in the native header/Settings, and two-phase backend commit handoff (`server.commitDesktopUpdate` + `DESKTOP_UPDATE_INSTALL_RECORD_FILE`) with automatic rollback telemetry if the new version fails to boot.
  - On Steam Deck (AppImage), `electron-updater` replaces the AppImage atomically (`APPIMAGE` env path) and relaunches cleanly inside the active graphical session (cooperating with `ge-worker.service` so systemd does not spawn a duplicate instance during restart).

### 6.3 First-Class Steam Deck Startup & Lifecycle (GE-105)

- **Zero White Flash / Zero `/new-thread` Flash:** Electron `BrowserWindow` initializes with `backgroundColor: "#080c14"` and dark native theme before content load; `/` lands directly on `/galaxy` whenever any paired or local environment advertises `galaxyNativeBoard` (using cached descriptor metadata immediately on cold start instead of waiting 5 s on a blank page).
- **Mouse-First Steam Input Packaging:** Ship `controller_neptune_gravity_engine.vdf` inside AppImage resources alongside an idempotent install/verify helper invoked on first Linux Deck launch so Steam always offers the **Gravity Engine (Mouse-First)** template with zero `SHOW_KEYBOARD` bindings and zero unwanted XInput focus-ring overlays.
- **Clean `ge-worker.service` Lifecycle:**
  - Auto-launches the canonical Steam tile (`AppId 3687743182`) on cold boot into Game Mode or Desktop Mode.
  - On manual user exit, Electron notifies PC1 Authority (`going-offline`) and writes a clean stop sentinel so `ge-worker.service` exits `0` (honest offline) instead of relaunching against the user's will.
  - Cleanly survives Game Mode ↔ Desktop Mode transitions (`PartOf=graphical-session.target`) with immediate reconnection to PC1 Authority upon session resume.

---

## 7. Phased Cutover Plan & Migration Checklist (GE-100..GE-106)

### 7.1 Integration & Testing Discipline

- **Branch:** All GE-099..GE-106 work lands incrementally on `native-ge` in `unclenomics/swarm-galaxy`. **Do NOT merge `native-ge` to `main` or replace daily GE** until GE-100..GE-105 pass end-to-end verification on PC1, PC2, and PC3.
- **Coexistence Guardrail:** During GE-100..GE-105, `GalaxyBoardProxy` remains available behind a fallback config/toggle (`SWARM_GALAXY_LEGACY_IFRAME=1`), `todo.db` stays WAL-compatible with Python CLIs, and `galaxy_server.py` on PC1 remains untouched on `main` for daily production operations.
- **Mandatory Per-Ticket Verification Gate:** Every ticket GE-100..GE-106 must pass:
  1. Targeted unit + integration tests (`vp test run ...`) and `vp run check:changed`.
  2. Real Linux build check on `native-ge` (in PC1/PC2 WSL Debian with Node `v26.15.1` + `pnpm 12.26.0`, or native Linux on Steam Deck `/home/deck/worktrees/swarm-galaxy/slot-sd1`).
  3. Zero regressions to `apps/server/src/provider/agentContextBudget.json` (or explicit approval if MCP tools add budget).

### 7.2 Ticket-by-Ticket Checklist

#### GE-100 · Native Board Backend in `apps/server` (Eliminate Python HTML Server & SSH Tunnel)

- [ ] Add typed contracts in `packages/contracts/src/galaxy*.ts` (`galaxy.ts`, `galaxyTickets.ts`, `galaxyRouting.ts`, `galaxyOps.ts`, `galaxyStreams.ts`, `galaxyPeer.ts`), wire into `WsRpcGroup` (`rpc.ts`), `CLIENT_GUARDED_RPC_SCOPES`, `RPC_REQUIRED_SCOPES`, and `ExecutionEnvironmentCapabilities` (`galaxyNativeBoard`, `galaxyWorkerNode`).
- [ ] Implement Effect services in `apps/server/src/galaxy/`: `GalaxyConfig`, `GalaxyStore` (WAL `todo.db` + atomic JSON stores + file watch), `GalaxySlotService`, `GalaxyTicketService`, `GalaxyRoutingService`, `GalaxyLaunchService`, `GalaxyHeavyWorkService`, `GalaxyTelemetryService`, `GalaxyStateHub`.
- [ ] Implement `GalaxyPeerBridge` (`/api/links/galaxy/node-status`, `/screen-shot`, `/terminal-tail`, `/jobs*`, `/cli/*`, `/going-offline`) reusing `linkThreadHttp.ts` `admitLink` auth.
- [ ] Implement `GalaxyMediaHttp` (signed Range-206 media streaming + 24 MB direct attachment upload) and `GalaxyCliHttp` (`/api/galaxy/cli/*` local & PeerLink-forwarded compatibility shim for `todo_cli.py`, `tickets.py`, `progress.py`).
- [ ] Implement native `galaxy_*` MCP tools (`GalaxyMcpTools.ts`) with static `McpToolAccess.ts` declarations.
- [ ] Add shared client store atoms & commands in `packages/client-runtime/src/state/galaxy*.ts`.
- [ ] **Verification:** Unit tests for every service & schema, integration test for `todo.db` concurrent access with `todo_cli.py`, PeerLink integration test proving Steam Deck reaches PC1 board data + CLI bridge with `-R 8766` stopped, Linux server build pass.

#### GE-101 · Native Galaxy Scene & Control Room View in `apps/web` (Remove `/galaxy` Iframe)

- [ ] Replace `BoardFrame` iframe in `apps/web/src/components/galaxy/GalaxyPage.tsx` with native `GalaxyWorkspace` backed by `packages/client-runtime` `galaxyControlRoom` atoms.
- [ ] Build native `GalaxyWellCanvas` (2D Canvas with camera focus `Both`/`PC1`/`PC2`/`Deck`, label density, zoom/pan, idle repaint throttling), `OperationsDeck` (PC1/PC2/PC3/External alien worker cards, live slot seats, mode & FILM toggles, pause, KPI strip, provider fuel strip, Gravity Drive controls, Heavy Work dock), `MissionInspectorModal`, and `BlockerDecisionModal`.
- [ ] Unify chrome: native `WorkspacePageHeader`, native Threads sidebar, native `GalaxyChatDock`, and native **Gravity Engine** section in `/settings`.
- [ ] Support responsive 1280×800 Steam Deck layout with collapsible side panels and zero `<iframe>` elements on `/galaxy`.
- [ ] Add translations via `vp run i18n:generate` and verify `vp run i18n:check`.
- [ ] **Verification:** Browser component tests (`render`), wire budget verification, Linux web build, screenshot/video proof on both Windows and Steam Deck 1280×800 showing zero iframes and live GE-100 telemetry.

#### GE-102 · Native To-Do, Sprints, and Ticket Launch Views in `apps/web`

- [ ] Build lazy-loaded `ToDoView` inside `GalaxyWorkspace`: **Groups** (epics + AI regroup), **Backlog** (instant search, game/status/priority/sort filters, detail drawer, inline edit, image upload via `/api/galaxy/attachments/upload`, New Ticket + AI draft via `galaxy.tickets.draft`), and **Sprints** (ordered active/planned sprints, drag-and-drop reorder, start/pause/close, burndown chart).
- [ ] Build native `AssignWorkerModal` (Prompt Forge + Quickstart) calling `galaxy.launch.startWorker` / `galaxy.launch.quickstart` to spawn native T3 threads directly on PC1, PC2, or PC3 with live `worker-context` provisioning.
- [ ] Reflect thread state, claims, priority changes, and blockers in real time via `galaxy.subscribeTickets`.
- [ ] **Verification:** Unit & browser tests for ticket CRUD, sprint reorder, and worker launch; end-to-end test launching a real worker thread on PC1/PC2/Deck without `galaxy_server.py`; Linux build pass.

#### GE-103 · Native Review, Film/Build Queue, Models & Routing, Server Dash & Analysis Tabs

- [ ] Build lazy-loaded `ReviewView`: Blockers + Finished Work cards with native HTML5 `<video>` Range-206 player, thumbnails, approve / send-back verdicts, Video Backlog portal (rescan/dedupe/auto-upload/restore), Film Script & Heavy Work Queue.
- [ ] Build lazy-loaded `BuildView`: Slaynville Pack staging release flow, Test builds, Build history/detail/logs, Testuna delivery, and integrated Deck panel (live screenshot, hardware health, `deck-film`/`deck-qa` queue, terminal tail, Find/Wake/Pull).
- [ ] Build lazy-loaded `ModelsView`: drag-and-drop Model rankings (`plan`/`art`/`code`/`simple`), `Project → Workers` matrix + FILM toggles, Provider health + power switches, Routing simulator matrix, and Model context config/preview/probe.
- [ ] Build lazy-loaded `ServerDashView` (obs lights, Testuna restart/ship with confirmation phrase, disk cleanup scan/prune, triage, Comms/History drawers), `AnalysisView` (ticket history/in-progress charts, Efficiency/Pulse/Heat charts, Ask drawer), and `ControlsView`.
- [ ] **Verification:** Feature-parity matrix sign-off against every tab in §2.5, native clip playback test, routing simulator test, Linux build pass.

#### GE-104 · Real Native App Packaging & Self-Updater (Retire `customFrontend`)

- [ ] Remove `DesktopCustomFrontend` disk-override wiring from Gravity Engine production builds (`apps/desktop/src/settings/DesktopAppSettings.ts`, `DesktopCustomFrontend.ts` usage) so packaged binaries always load their bundled `app.asar` frontend.
- [ ] Configure `scripts/build-desktop-artifact.ts` and `.github/workflows/galaxy-desktop.yml` to produce reproducible, checksum-verified (`latest-linux.yml` + `latest.yml`, SHA-256/SHA-512) Linux x64 AppImage and Windows x64 NSIS artifacts from `unclenomics/swarm-galaxy`.
- [ ] Wire `apps/desktop/src/updates/DesktopUpdates.ts` + `ElectronUpdater.ts` to the `unclenomics/swarm-galaxy` release feed with SHA-256 verification, in-app update banner, and atomic two-phase restart/rollback (including AppImage replacement compatible with `ge-worker.service`).
- [ ] **Verification:** Reproducible Linux AppImage build in WSL / `gedeb` and Windows NSIS build; real end-to-end self-update test (`vN` → `vN+1`) on both Steam Deck and Windows with checksum verification and restart recovery.

#### GE-105 · Native Steam Deck First-Class UX (1280×800, Mouse-First, Game Mode Lifecycle)

- [ ] Enforce dark first-paint (`BrowserWindow` `#080c14` + dark theme before load) and immediate `/galaxy` landing at 1280×800 with zero white flash, zero `/new-thread` flash, and zero clipped topbar/panel overflow.
- [ ] Switch `apps/web/src/lib/gamepadNav.ts` to direct native tab/subtab/hotkey/scroll dispatch (retiring iframe `sg-deck-action` `postMessage` bridge) and bundle `controller_neptune_gravity_engine.vdf` + idempotent Steam template installer inside the Linux AppImage.
- [ ] Harden `ge-worker.service` + Electron `before-quit`/`suspend` `going-offline` hook for cold boot, Game Mode ↔ Desktop Mode switching, and honest offline status on manual app close.
- [ ] **Verification:** Cold-reboot Deck into Game Mode proof clip/screenshots showing dark 1280×800 native GE, mouse-first trackpad + R-stick scroll + zero unwanted OSK/focus rings, and clean online/offline lifecycle across close and mode switches.

#### GE-106 · Retire Legacy Proxy, `ge_bundle.py`, `ge_watch.sh`, `customFrontend`, and `-R 8766` Tunnel

- [ ] **Prerequisites:** GE-100..GE-105 merged on `native-ge`, soak-tested across PC1 Desktop, PC2 Laptop, and PC3 Steam Deck, and promoted to `main`.
- [ ] Delete from `unclenomics/swarm-galaxy`:
  - `apps/server/src/galaxy/GalaxyBoardProxy.ts`, `GalaxyBoardProxy.test.ts`, `boardConfig.ts`, `boardRewrite.ts`, `boardRewrite.test.ts`, and `GALAXY_BOARD_ROUTE_PREFIX` proxy mount in `server.ts` + `packages/shared/src/devProxy.ts`.
  - Legacy `capabilities.galaxyBoard` (keeping `galaxyNativeBoard`), `apps/web/src/state/galaxy.ts` device-hub iframe URL resolver, and `apps/web/src/components/galaxy/galaxyShell.ts` `postMessage` iframe helpers.
  - `DesktopCustomFrontend` disk-override settings/menu entries (if not kept strictly dev-only) and `desktop-settings.json` `customFrontend` entry on Deck/Windows.
- [ ] Archive / delete from `_t3-tracker` / `gravity-engine-web`:
  - `galaxy_server.py`, `render_galaxy.py`, `ge_bundle.py`, `ge-bundles/`, `galaxy_ui/*`, and `-R 8766` / `-L 3774` SSH tunnel loops in `deck_lane.py`.
- [ ] Disable and remove on Steam Deck:
  - `ge-watch.timer`, `ge-watch.service`, `/home/deck/galaxy/bin/ge_watch.sh`, `/home/deck/galaxy/bin/ge_webbuild.sh`, `/home/deck/galaxy/bin/rebuild_deck_app.sh`, `/home/deck/galaxy/ge-webapp/`, and obsolete `ge-server.service` / `t3-deck.service` units.
- [ ] Update `AGENTS.md`, `docs/galaxy/FORK-SURVEY.md`, `docs/steam-deck-controls.md`, and Deck ops docs to reflect the single native Gravity Engine architecture.
- [ ] **Verification:** Clean boot of Desktop, Laptop, and Steam Deck running the self-contained native Gravity Engine binary with `galaxy_server.py` stopped, `-R 8766` gone, `ge-watch.timer` removed, and full unit + Linux/Windows build checks green.
