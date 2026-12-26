# Native Galaxy board on a linked environment

Use a separate T3 test environment for the native integration branch. The native board is off unless the server has a board role. The old iframe requires `SWARM_GALAXY_LEGACY_IFRAME=1`.

## Board authority

Set `SWARM_GALAXY_BOARD_ROLE=authority` and `SWARM_GALAXY_DATA_DIR` to the absolute tracker directory on PC1. The authority opens the existing `todo/todo.db` in WAL mode. Keep the database on local storage. Python tools on PC1 can continue to use the same database. An absent database disables the board and logs a warning.

Clients pair to PC1 as a normal T3 environment. Use the authority's environment ID with [the shared Galaxy atoms](../../packages/client-runtime/src/state/galaxy.ts). The WebSocket subscriptions are active while observed. A new ticket subscription starts with a snapshot and follows it with ticket changes, removed IDs and current group, sprint and claim lists.

- Set `SWARM_GALAXY_LEASES` if the lease registry lives outside the tracker directory. The default is `slot-leases.json` in that directory.
- Set `SWARM_GALAXY_MEDIA_DIR` to the directory containing review media. Request `/api/galaxy/media/review-clip?task=<id>&i=<index>` with a T3 media ticket. Only files under the configured root belonging to a pending review are served.
- Set `FILM_QUEUE_DIR` to the existing queue directory to enable submissions. The server publishes pending manifests. The machine's queue runner owns execution. Use a private fixture directory for tests.
- An external worker observer can publish `external-workers.json` in the machine's data directory. Use an array of [GalaxyWorker](../../packages/contracts/src/galaxy.ts) records with source `external` or `claude-desktop`. T3 workers and provider windows come from the local server.

## Laptop and Steam Deck

Set `SWARM_GALAXY_BOARD_ROLE=worker`. Link PC1 to the laptop and Deck in T3 and set `SWARM_GALAXY_LAPTOP_ENV_ID` and `SWARM_GALAXY_DECK_ENV_ID` on PC1 to the respective linked environment IDs. Read-only links suffice for node status. A missing or unreachable link shows the machine offline.

For worker CLI access, link the worker back to PC1 and set `SWARM_GALAXY_AUTHORITY_ENV_ID` on the worker to PC1's environment ID. Only full-access links can change board state. The worker never opens its own ticket database.

A local launcher can send an authenticated `POST /api/galaxy/cli/session` to the local T3 loopback origin, then append the returned `path` to that same origin and pass it as `GE_TODO_API` to `todo_cli.py` or `tickets.py`. The path grants access for five minutes, subject to the caller's scopes and session revocation. Keep it out of logs and shell history. If issuance fails, stop the command so the CLI cannot fall back to a local database. Clients that can set authorization headers can call the same CLI routes under `/api/galaxy/cli/api/` directly.
