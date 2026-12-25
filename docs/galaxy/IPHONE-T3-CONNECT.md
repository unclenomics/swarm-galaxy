# Swarm Galaxy on iPhone via T3 Connect (GE-061)

This document records how the Swarm Galaxy fork works on an iPhone over T3 Connect, what works in full, and what is intentionally limited in this pass. No native iOS Galaxy UI is part of GE-061.

## Two ways to use it on iPhone

### 1. iPhone Safari / Home Screen PWA via T3 Connect (recommended for Galaxy + Chat)

Open the host server's T3 Connect URL (or Tailscale/LAN URL) in Safari on iPhone, sign in once, and optionally add it to the Home Screen.

- When the connected server advertises `capabilities.galaxyBoard === true`, `/` automatically lands on `/galaxy`.
- `GalaxyBoardProxy` forwards the iPhone `User-Agent` to the local Swarm Galaxy board (`SWARM_GALAXY_BOARD_URL`, default `http://127.0.0.1:8766`), which serves its phone-first **SWARM CONTROL** view (`NOW`, `NEEDS YOU`, `TICKETS`).
- **Auth & session reuse**:
  - Cookie sessions (`browser-session-cookie`) and bearer/DPoP sessions over T3 Connect (`resolveDeviceHubAccess` -> short-lived `wsTicket` with `use: "media"`) authenticate `/galaxy-board/?embed=t3` through `authenticateMediaRequest(AuthOrchestrationOperateScope)`.
  - The server strips `wsTicket` and issues a `303` redirect to `/galaxy-board/<signed-token>/?embed=t3` (`Referrer-Policy: no-referrer`, `frame-ancestors 'self' t3code: t3code-dev:`), valid for 24 hours and bound to the T3 `sessionId`.
  - All board API requests (`/api/...`, `/galaxy-live.json`, `/?full`) are rewritten under `/galaxy-board/<signed-token>/`, so the phone never needs direct access to port `8766` and never signs in a second time. Revoking or signing out of the T3 session immediately invalidates the board link.
- **Phone layout & Chat pop-out**:
  - Desktop and Steam Deck (`>=640px`) stay headerless because the desktop Galaxy board carries its own shell rail. On phone viewports (`<640px`), `GalaxyPage` renders a compact phone bar (`data-galaxy-phone-bar`, with iPhone top safe-area inset) providing **Galaxy**, truncated multi-environment selector (when multiple Galaxy servers are linked), **Reload**, **Chat**, and **Settings** — because the mobile **SWARM CONTROL** board has no left rail.
  - Tapping **Chat** opens `GalaxyChatDock` as a full-width overlay (`max-w-full`, bottom safe-area inset for the iPhone Home Indicator) with the embedded **Chats** thread list, **New chat**, message composer, voice TTS controls, and close button.

### 2. Native T3 iPhone app (`apps/mobile`) via T3 Connect

The native T3 iPhone app is a React Native client. It connects to the fork's server over T3 Connect for native **Threads, Chat, Projects, Diffs, Files, Usage, and Notifications**, and does **not** render `apps/web`'s `/galaxy` shell.

- To inspect the Galaxy board inside the native T3 iPhone app, open `http://127.0.0.1:8766` using the app's **Local Preview (`TunnelWebView`)** over T3 Connect. That renders the same phone-first **SWARM CONTROL** view (`NOW`, `NEEDS YOU`, `TICKETS`) directly through the environment tunnel, while chats remain in the app's native Threads tab.

## What is full vs limited

| Capability                                          | iPhone Safari / PWA (T3 Connect)                                                                                 | Native T3 iPhone App (T3 Connect)                                                    |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| T3 auth & session reuse                             | **Full** (single sign-in; `wsTicket`/cookie -> 24h session-bound board proxy token)                              | **Full** for native T3; `TunnelWebView` hits host loopback `127.0.0.1:8766` directly |
| Mobile Galaxy board (`NOW`, `NEEDS YOU`, `TICKETS`) | **Full** (slots, blockers, review approve/send-back, clips, ticket search & add)                                 | **Via Local Preview** (`http://127.0.0.1:8766` in `TunnelWebView`)                   |
| Chat sidebar pop-out & thread list over Galaxy      | **Full** (full-width overlay with thread list, new chat, composer, TTS, close)                                   | **N/A** (use native Threads tab instead; no native Galaxy phone UI)                  |
| Settings & board reload                             | **Full** (via compact `<640px` phone shell bar)                                                                  | **Full** (native iOS Settings)                                                       |
| Multi-environment Galaxy switcher                   | **Full** (truncated cleanly on 375–390px screens)                                                                | **Native environment switcher** (no Galaxy view)                                     |
| Full desktop Galaxy canvas (`/?full`)               | **Limited** — desktop layout (`>=1280px`); top tabs and floating side rails overlap cards at 390px phone width   | **Limited** — same desktop layout constraint                                         |
| Idle board link after 24h or logout                 | **Limited** — iframe returns `403`; tap the phone bar Reload button to mint a fresh signed URL                   | **N/A**                                                                              |
| First-load latency on cellular                      | **Limited** — `/galaxy-live.json` (~1.1 MB) and `/api/todo-all` take several seconds before replacing `loading…` | **Same** when opening `127.0.0.1:8766`                                               |

## Verification

- Verified on Steam Deck (PC3) against a live `apps/server` instance (`SWARM_GALAXY_BOARD_URL=http://127.0.0.1:8766`) using headless Chromium at iPhone 15 Pro (`390×844`, `deviceScaleFactor: 2`, `isMobile: true`, `hasTouch: true`, iOS 18 Safari User-Agent).
- Confirmed zero console errors, zero failed HTTP requests, clean phone bar fit with no horizontal overflow, working `NOW`/`NEEDS YOU`/`TICKETS` tabs, working Chat pop-out + Chats thread list, and session reuse across `/galaxy` reloads.
- Unit tests: `GalaxyBoardProxy.test.ts` and `galaxyShell.test.ts`.
- Remaining hardware check: live physical iPhone pairing over T3 Connect (eyes-on verification by Brendan).
