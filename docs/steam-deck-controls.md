# Steam Deck Mouse-First Controls

Swarm Galaxy / Gravity Engine uses a **mouse-first** Steam Deck control scheme. D-pad focus-ring navigation is removed completely: the right trackpad and left stick drive the native OS mouse cursor, the right stick always scrolls whatever scrollable container is under the cursor, shoulders/triggers switch tabs and subtabs, and 10 dedicated buttons act as per-tab hotkeys.

---

## 1. Steam Input VDF Mapping (`AppId 3687743182`, `Gravity Engine`)

Template source: [`docs/steam-deck/controller_neptune_gravity_engine.vdf`](./steam-deck/controller_neptune_gravity_engine.vdf)

| Physical Deck Control     | Steam Input Mode / Source                    | Output Binding                                          | Client Behavior                                                                          |
| ------------------------- | -------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **Right Trackpad**        | `right_trackpad` (`absolute_mouse`)          | OS Mouse + Click = `mouse_button LEFT`                  | Move OS mouse cursor; press = **Left Click**                                             |
| **Left Joystick**         | `joystick` (`joystick_mouse`)                | OS Mouse + L3 = `xinput_button JOYSTICK_LEFT`           | Move the mouse; hold **L3** to zoom and release to close the lens                        |
| **Right Joystick**        | `right_joystick` (`joystick_move`)           | Gamepad axes `[2, 3]` + R3 = `mouse_button RIGHT`       | **Always scroll** hovered container (or focused pane fallback); R3 = **Right Click**     |
| **D-pad Right**           | `dpad` → `dpad_east`                         | `mouse_button RIGHT`                                    | **Right Click** (never triggers focus navigation)                                        |
| **L1 (LB) / R1 (RB)**     | `switch` → `left_bumper` / `right_bumper`    | `xinput_button shoulder_left/right` (`buttons[4]/[5]`)  | Major tabs prev / next (`tab-prev` / `tab-next`, also accepts `F17` / `F18`)             |
| **L2 (LT) / R2 (RT)**     | `left_trigger` / `right_trigger` (`trigger`) | `output_trigger 1 / 2` (`buttons[6]/[7]`)               | Subtabs prev / next (`subtab-prev` / `subtab-next`, analog `0.55` / `0.28`, `F19`/`F20`) |
| **D-pad Up**              | `dpad` → `dpad_north`                        | `xinput_button DPAD_UP` (`buttons[12]`)                 | Hotkey `hotkey:du` (also accepts `F21`)                                                  |
| **D-pad Down**            | `dpad` → `dpad_south`                        | `xinput_button DPAD_DOWN` (`buttons[13]`)               | Hotkey `hotkey:dd` (also accepts `F22`)                                                  |
| **D-pad Left**            | `dpad` → `dpad_west`                         | `xinput_button DPAD_LEFT` (`buttons[14]`)               | Hotkey `hotkey:dl` (also accepts `F23`)                                                  |
| **X**                     | `button_diamond` → `button_x`                | `xinput_button X` (`buttons[2]`)                        | Hotkey `hotkey:x` (also accepts `Alt+Shift+X`; **never** bound to `SHOW_KEYBOARD`)       |
| **Y**                     | `button_diamond` → `button_y`                | `xinput_button Y` (`buttons[3]`)                        | Hotkey `hotkey:y` (also accepts `Alt+Shift+Y`)                                           |
| **Select (View)**         | `switch` → `button_menu`                     | `xinput_button select` (`buttons[8]`)                   | Hotkey `hotkey:select` (also accepts `F24`)                                              |
| **L4** (upper left grip)  | `switch` → `button_back_left_upper`          | `key_press F13` (`code: "F13"`, or evdev `buttons[17]`) | Hotkey `hotkey:l4`                                                                       |
| **L5** (lower left grip)  | `switch` → `button_back_left`                | `key_press F14` (`code: "F14"`, or evdev `buttons[18]`) | Hotkey `hotkey:l5`                                                                       |
| **R4** (upper right grip) | `switch` → `button_back_right_upper`         | `key_press F15` (`code: "F15"`, or evdev `buttons[19]`) | Hotkey `hotkey:r4`                                                                       |
| **R5** (lower right grip) | `switch` → `button_back_right`               | `key_press F16` (`code: "F16"`, or evdev `buttons[20]`) | Hotkey `hotkey:r5`                                                                       |
| **B** / **Start**         | `button_b` / `button_escape`                 | `xinput_button B` / `start` (`buttons[1]` / `[9]`)      | On `/galaxy`: `back` (close modal/picker) / `legend-toggle` (bottom hotkey legend bar)   |
| **Left Trackpad**         | `left_trackpad inactive`                     | Unbound                                                 | Disabled to prevent accidental thumb-brush actions                                       |
| **Steam + X** (OS chord)  | SteamOS global chord (`chord.vdf`)           | SteamOS Keyboard                                        | On-screen keyboard only when explicitly invoked via Steam chord                          |

### Conflict-Free Input Split (Why This VDF Design Works)

- **Mouse & clicks:** Right trackpad (`absolute_mouse`) and left stick (`joystick_mouse`) drive the real OS mouse cursor with Left Click on trackpad click; holding L3 opens the zoom lens and releasing closes it; D-pad Right and R3 send OS Right Click (`mouse_button RIGHT`).
- **Right-stick scroll:** Right stick stays `joystick_move` (XInput axes `[2, 3]`) so `apps/web/src/lib/gamepadNav.ts` provides smooth, frame-paced scrolling over any hovered T3 container (`document.elementFromPoint`) and forwards `scroll` messages to the `/galaxy` iframe when hovering the board.
- **Rear grips (`L4`–`R5`):** Standard XInput omits rear paddles. Binding `L4`–`R5` to `F13`–`F16` works on both the parent window and the same-origin `/galaxy` iframe without typing into text fields, triggering SteamOS OSK, or hitting Linux XKB's `FK20` (`XF86AudioMicMute`) mapping. `gamepadNav.ts` matches `KeyboardEvent.code` (`"F13"`–`"F16"`) before `KeyboardEvent.key` because Linux XKB maps `FK13`–`FK16` to `XF86Tools`/`XF86Launch5–7`.
- **No `SHOW_KEYBOARD`:** Zero buttons in `controller_neptune_gravity_engine.vdf` bind `controller_action SHOW_KEYBOARD`.

---

## 2. Galaxy Board `postMessage` Bridge (`/galaxy`)

Matches the authoritative Galaxy board contract in `unclenomics/gravity-engine-web` (`galaxy_ui/gamepad.js`).

### Inbound (`parent -> iframe`)

Before sending the first action to a mounted `iframe[data-galaxy-board-frame]`, `gamepadNav.ts` activates exclusive bridge mode so the iframe mutes its direct `navigator.getGamepads()` polling (preventing double-fires):

```ts
{
  type: "sg-deck-action",
  action: "deck-mode",
  source: "t3-shell",
  seq: 1,
  enabled: true,
  exclusiveBridge: true,
}
```

Subsequent messages carry `source: "t3-shell"` and a monotonic integer `seq`:

```ts
// Major tabs & subtabs
{ type: "sg-deck-action", action: "tab-prev",    button: "l1",    source: "t3-shell", seq }
{ type: "sg-deck-action", action: "tab-next",    button: "r1",    source: "t3-shell", seq }
{ type: "sg-deck-action", action: "subtab-prev", button: "l2",    source: "t3-shell", seq }
{ type: "sg-deck-action", action: "subtab-next", button: "r2",    source: "t3-shell", seq }

// 10 per-tab hotkeys
{
  type: "sg-deck-action",
  action: "hotkey:du" | "hotkey:dd" | "hotkey:dl" | "hotkey:x" | "hotkey:y" | "hotkey:select" | "hotkey:l4" | "hotkey:l5" | "hotkey:r4" | "hotkey:r5",
  button: "du" | "dd" | "dl" | "x" | "y" | "select" | "l4" | "l5" | "r4" | "r5",
  source: "t3-shell",
  seq,
}

// Bonus board helpers
{ type: "sg-deck-action", action: "back",          button: "b",     source: "t3-shell", seq }
{ type: "sg-deck-action", action: "legend-toggle", button: "start", source: "t3-shell", seq }

// Right-stick scroll when cursor hovers the board iframe (or no sibling T3 scroller is hovered)
{ type: "sg-deck-action", action: "scroll", source: "t3-shell", seq, dx, dy }
```

### Outbound (`iframe -> parent`)

`startGamepadNav({ router, onBoardState })` accepts `{ type: "sg-deck-state", activeTab, legendVisible, inlineBadges }` messages posted back from the Galaxy board iframe.

When `/galaxy` is open alongside `GalaxyChatDock` or the T3 sidebar, hovering the cursor over the dock or sidebar scrolls that T3 container locally instead of posting `scroll` to the board iframe.

---

## 3. Non-Galaxy T3 Shell Bindings (Chat / Settings / Pull Requests)

| Control         | Action on Non-Galaxy Views                                                                                                                                 |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **L1 / R1**     | Cycle major shell views: active chat thread ↔ `/pull-requests` ↔ `/settings/general` ↔ `/galaxy`                                                           |
| **L2 / R2**     | Cycle subtabs: right-panel tabs (`[data-right-panel-tab-list] [role="tab"]`), visible `[role="tablist"]`, or Settings sections (`[data-settings-section]`) |
| **Select / L4** | Toggle main sidebar                                                                                                                                        |
| **X / R4**      | Toggle right panel                                                                                                                                         |
| **D-pad Down**  | Toggle terminal drawer                                                                                                                                     |
| **Y**           | Open command palette                                                                                                                                       |
| **D-pad Up**    | Switch to `/galaxy`                                                                                                                                        |
| **L5**          | New thread picker (`openCommandPalette({ open: "new-thread-in" })`)                                                                                        |
| **R5**          | Toggle Settings (`/settings/general` ↔ last chat thread)                                                                                                   |
| **D-pad Left**  | Navigate back (or close Settings back to last chat thread)                                                                                                 |

---

## 4. Applying on the Steam Deck (`AppId 3687743182`)

Steam caches `configset_controller_neptune.vdf` in memory while running and may flush its in-memory copy back to disk when Steam exits.

### Installed Paths on the Deck (`deck@192.168.1.160`)

- **Steam template:** `~/.local/share/Steam/controller_base/templates/controller_neptune_gravity_engine.vdf`
- **Durable copy & apply helper:** `~/galaxy/steam-input/controller_neptune_gravity_engine.vdf` and `~/galaxy/steam-input/apply-steam-input.sh`
- **Steam configset:** `~/.local/share/Steam/steamapps/common/Steam Controller Configs/81429322/config/configset_controller_neptune.vdf`
- **Backup before edit:** `~/.local/share/Steam/steamapps/common/Steam Controller Configs/81429322/config/configset_controller_neptune.vdf.bak-2026-12-25-pre-mouse-first` (also copied to `~/galaxy/steam-input/`)

### Activating Without Restarting Steam (Recommended Live Path)

1. Press the **Steam** button on the Deck → **Gravity Engine** → **Controller Settings** → **Current Button Layout**.
2. Open the **Templates** tab and select **Gravity Engine (Mouse-First)**.
3. Apply the layout; Steam updates both its live input map and `configset_controller_neptune.vdf` immediately.

### Activating While Steam Is Stopped (CLI / Recovery Path)

If a Steam client update or shutdown overwrites `configset_controller_neptune.vdf`, close Steam and run:

```sh
bash ~/galaxy/steam-input/apply-steam-input.sh
```

Then start Steam and launch **Gravity Engine**.

---

## 5. Verification Tests

```sh
# Pure unit tests (no Playwright needed)
vp test run apps/web/src/lib/gamepadNav.test.ts

# Chromium browser tests (real DOM, elementFromPoint hover scroll, iframe postMessage)
vp test run apps/web/src/lib/gamepadNav.browser.test.ts
```
