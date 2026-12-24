# Swarm Galaxy on the Steam Deck: controller controls

The native Swarm Galaxy client works with the Deck's controls as well as with a mouse and keyboard. The first controller input puts a bright ring on the focused control. The trackpad still moves the real mouse; moving it takes controller navigation off until the next button or stick input.

## Steam Input layout

For the **Gravity Engine** non-Steam shortcut, open the controller settings and choose **Gamepad with Mouse Trackpad** (`controller_neptune_gamepad+mouse.vdf`). This sends real XInput gamepad buttons and sticks to the client. Do not use the **Web Browser** layout for this client: it sends keyboard and mouse events instead, so the client cannot tell which physical button was pressed.

The right trackpad remains a mouse in this layout. The left trackpad duplicates the D-pad, and the right thumb stick remains available to the client.

## Button map

| Deck control        | Client action                                                                                                                           |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Left stick or D-pad | Move focus. Hold to repeat. D-pad movement stays in the current pane; if the app already handles the arrow key, the app's handler wins. |
| LB / RB             | Previous / next workspace pane (thread list, conversation, composer, side panel).                                                       |
| A                   | Open or activate the focused control. In a text field, A keeps the field ready for the keyboard.                                        |
| B                   | Back or close. In a text field, B first leaves the field. An open dialog receives Escape before the rest of the app.                    |
| X                   | Jump to the reply composer.                                                                                                             |
| Y                   | Open the command palette.                                                                                                               |
| Select              | Jump to the thread list.                                                                                                                |
| Start               | Show or hide the on-screen controller map.                                                                                              |
| Right stick         | Scroll the conversation or focused list.                                                                                                |
| Steam + X           | Open or close the Deck keyboard. Use it whenever a text field has the focus ring.                                                       |

A thread can be opened, read and answered without a keyboard or mouse apart from the Deck keyboard: Select finds the thread list, A opens a thread, the right stick reads, X jumps to the reply box, Steam + X types, and A or Enter sends according to the composer's current setting.

## Developer checks

The browser test `apps/web/src/lib/gamepadNav.browser.test.ts` covers startup, focus movement, pane switching, A/B, the reply/palette/thread-list shortcuts, right-stick scrolling, held-direction repeat and cleanup. It runs alongside `workspaceFocus.browser.test.ts`:

```sh
vp test apps/web/src/lib/gamepadNav.browser.test.ts apps/web/src/lib/workspaceFocus.browser.test.ts
```

For a device check, use the Steam tile in Game Mode at 1280x800 and then repeat in Desktop Mode. Exercise: open a project, choose a thread, scroll it, open the reply composer and send a short reply. Do not call a simulated-input recording a physical-thumb test; label it as scripted input.
