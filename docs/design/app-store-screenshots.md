---
title: app-store-screenshots
target-version: 0.6.26
---

# App Store Screenshots

## Summary

The App Store listing ([ios-app-store.md](ios-app-store.md)) shows five
screens: the documents list, a spreadsheet, a document, a deck and a chat
channel. They are web captures of the local dev app at each device size App
Store Connect asks for, not simulator shots, signed in as the demo user Maya
Chen in a demo workspace, "Juniper Labs". Two commands make them again:

```bash
docker compose up -d && pnpm dev           # the local stack
pnpm backend seed:appstore-demo            # the demo workspace, times relative to now
pnpm frontend capture:appstore --out appstore-screenshots
```

The output is `<out>/<device>/<shot>.png`, one folder per device below, each
holding `01-documents`, `02-spreadsheet`, `03-document`, `04-slides` and
`05-chat`.

### Goals

- Anyone with a local dev stack can rebuild the whole set, including after
  local Yorkie, which keeps documents in memory, has been restarted.
- The demo is code: its people, documents, chat thread and editor content are
  reviewed like any other change.

### Non-Goals

- Simulator or device captures, captions, frames or localized sets.
- Seeding anything but a local stack.

## Device sizes

| Folder | Device | PNG (portrait) | Landscape | CSS viewport × scale |
|---|---|---|---|---|
| `iphone-6.9` | iPhone 6.9" | 1320×2868 | 2868×1320 | 440×956 @3 |
| `iphone-6.3` | iPhone 6.3" | 1206×2622 | 2622×1206 | 402×874 @3 |
| `ipad-13` | iPad 13" | 2064×2752 | 2752×2064 | 1032×1376 @2 |
| `iphone-duo-inner` | iPhone Duo, unfolded (inner display) | 2007×2853 | 2853×2007 | 669×951 @3 |
| `iphone-duo-outer` | iPhone Duo, folded (outer display) | 1398×2034 | 2034×1398 | 466×678 @3 |

Apple requires the two iPhone Duo sizes for builds made with the iOS 27.1
SDK from April 2027. The capture takes portrait only; App Store Connect
accepts either orientation per size.

## Proposal Details

### Seed: `pnpm backend seed:appstore-demo`

`packages/backend/scripts/seed-appstore-demo.ts`, with the demo itself as
data in `packages/backend/scripts/appstore-demo/data.ts`. It runs through
`tsx` and builds its services by hand (`PrismaService`, `YorkieService`,
`ChatDocumentRefService`), since `tsx` emits no decorator metadata for Nest's
DI. Settings come from the environment, else `packages/backend/.env`.

- **Local only.** It refuses unless `DATABASE_URL` and `YORKIE_RPC_ADDR` point
  at `localhost`, `127.0.0.1` or `[::1]` (`assertLocalUrl`,
  `src/common/local-only.ts`, unit-tested).
- **Idempotent.** Users are found by email, the workspace by slug
  (`juniper-labs`), folders by name, documents by title and type, channels by
  name, and updated in place or created. A first run on an empty database
  creates the workspace and its `#general` the way sign-up does
  (`createDefaultChannel`, `joinDefaultChannel`).
- **Rewritten whole each run:** the `#launch` thread (six messages, their
  reactions, the brief's document card through the same
  `ChatDocumentRefService.sync` a post runs), Maya's four unread "joined the
  workspace" notifications, and the Yorkie content of the three documents the
  screenshots open — the sheet, doc and deck — through the template seed's
  guarded `writeContent`, then the sheet's range styles and chart the way the
  v1 worksheet endpoints write them.
- **Times relative to now.** "Modified 12 minutes ago" and a thread under
  "Today" are rendered from the clock, so every timestamp is an offset from
  the moment the seed runs. Run it right before the capture, and not in the
  first hour or so after local midnight, or the thread lands under
  "Yesterday".

Only the sheet, doc and deck carry content; the other five documents are rows
that fill the list.

### Capture: `pnpm frontend capture:appstore`

`packages/frontend/scripts/capture-appstore.mjs` resolves the five routes
from the database and calls `shoot` from `capture-before-after.mjs` (the
Before → After tool) once per shot, signed in as Maya with a minted session
cookie. Options: `--out` (required), `--device a,b`, `--shot a,b`, `--base`.

Per shot, after waiting for the "Loading…" placeholder to go:

- every shot blocks the spell-check dictionary (`--block-spell-dict`), so no
  squiggle underlines a name;
- `02-spreadsheet` and `03-document` collapse the sidebar at the Duo inner
  width, where it would squeeze the editor (the slides editor collapses it on
  its own);
- `03-document` sets the zoom to Fit width where it opens at 100%, scrolls
  to the top and clears the caret;
- `05-chat` hides the channel intro so the thread opens at the "Today"
  divider, and hides "Jump to latest".

`shoot` navigates with `--wait-until load`: chat and the editors hold live
streams, so `networkidle` would wait out the 30 s timeout on every shot.

### Risks and Mitigation

- **The UI moves on.** A selector the capture leans on (`[data-sidebar="trigger"]`,
  the `Zoom, …` label, the Edit topic button) can change. Each step fails
  loudly rather than shooting the wrong screen, except the zoom step, which
  skips when the toolbar has no zoom menu.
- **Recents show type icons.** Editor thumbnails are captured only after a
  local edit ([document-thumbnails.md](document-thumbnails.md)), and the seed
  writes content server-side, so the Recents row shows each type's icon.
