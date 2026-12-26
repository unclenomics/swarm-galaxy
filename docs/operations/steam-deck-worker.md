# Steam Deck worker session

The Gravity Engine Steam shortcut opens the native client that owns the Deck worker on
`127.0.0.1:3774`. Keep its existing `T3CODE_HOME` (`~/galaxy/ge-home`) and
`userdata/environment-id`. The desktop uses the existing forwarded port and linked environment.

The user units in [scripts/deck](../../scripts/deck) use the existing Deck paths.
Place their shell scripts in `~/galaxy/bin` with executable permission and their units in
`~/.config/systemd/user`. Keep the existing Steam shortcut, AppImage and web bundle builder
(`~/galaxy/bin/ge_watch.sh`). Enable `ge-worker.service`, `deck-heartbeat.service` and
`ge-watch.timer` in a scheduled Deck maintenance window. Keep `ge-server.service` and
`t3-deck.service` disabled.

The session launcher waits for the existing Steam process to open its command pipe, then asks
it to open the shortcut from that display. A healthy worker already serving the linked
identity needs no launch. After a serving worker closes, the launcher's clean exit leaves the
window closed for the rest of the session. The heartbeat checks the endpoint independently, so
opening the Steam shortcut again restores its status even after the launcher has exited.

## Web bundle reload

Use a dedicated clean `native-ge` checkout tracking `origin/native-ge` at
`~/code/swarm-galaxy-native-ge`, or configure `GE_WEB_SRC` in a user-unit drop-in.
The watcher delegates to the existing builder. The builder fast-forwards that checkout, stages
the web build, retains the previous bundle for rollback and publishes to
`~/galaxy/ge-webapp/dist`. During the maintenance window, after a successful build and with the
app closed, set `"customFrontend": { "directory": "/home/deck/galaxy/ge-webapp/dist" }` in
`~/galaxy/ge-home/userdata/desktop-settings.json`, preserving the other settings. The Deck's Steam
shortcut then loads that directory and follows bundle replacements. The app and its embedded
server stay running during web bundle changes. Keep the source branch compatible with the
installed host app when testing native features that use new server capabilities.

## Device acceptance

In a quiet Deck window, reboot into Game Mode, then do a Game Mode → Desktop → Game Mode
round trip. In each session verify the launcher journal, the embedded listener on port 3774,
the same environment ID and the linked Deck reachable from Galaxy without manual launch.
Close the client and check that `heartbeat.json` shows the worker offline on the next tick.
Reopen from the tile and verify the same link recovers. Finally promote a compatible web bundle,
observe its new contents in the window after reload and verify the embedded listener's PID,
port and environment ID stayed the same.
