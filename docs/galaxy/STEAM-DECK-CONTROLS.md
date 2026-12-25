# Swarm Galaxy on the Steam Deck: controller controls

Swarm Galaxy uses a **mouse-first** Steam Deck control scheme (D-pad focus-ring navigation has been removed).

See [`docs/steam-deck-controls.md`](../steam-deck-controls.md) for the complete specification, including:

- Steam Input VDF layout (`docs/steam-deck/controller_neptune_gravity_engine.vdf`) for `AppId 3687743182` (`Gravity Engine`)
- Mouse cursor (`Right Trackpad` + `Left Stick`), clicks (`Trackpad press` / `L3` = Left Click, `D-pad Right` / `R3` = Right Click), and always-on right-stick hover scrolling
- `L1`/`R1` major tab switching, `L2`/`R2` subtab switching, and the 10 per-tab hotkeys (`D↑`, `D↓`, `D←`, `X`, `Y`, `Select`, `L4`, `L5`, `R4`, `R5`)
- The `sg-deck-action` `postMessage` bridge to the `/galaxy` board iframe and non-Galaxy T3 shell actions
- Live Deck backup and Steam Input application steps
