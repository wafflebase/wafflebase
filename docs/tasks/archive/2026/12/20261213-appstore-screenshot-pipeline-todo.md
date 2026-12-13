# App Store Screenshot Pipeline

**Goal:** Make the App Store screenshots reproducible with one seed command
and one capture command on a local dev stack. They are web captures of the
local app signed in as the demo user Maya Chen in the "Juniper Labs"
workspace, but the seed script was lost and the content was rebuilt by hand
with the CLI after an in-memory Yorkie restart emptied it.

**Design:** [`docs/design/app-store-screenshots.md`](../../design/app-store-screenshots.md)

## Plan

- [x] Read the scratch material (session JWT mint, CLI wrapper, sheet cells /
      formulas / range styles, doc blocks, deck spec, capture steps) and the
      live local data (Postgres workspace `juniper-labs`, Yorkie roots of the
      sheet, doc and deck).
- [x] `packages/backend/scripts/appstore-demo/data.ts`: the demo as data —
      users, folders, documents with their time offsets, the `#launch`
      thread with reactions, the sheet (cells, range styles, chart), the doc
      blocks and the deck built with the template `themedDeck` builder.
- [x] `packages/backend/scripts/seed-appstore-demo.ts`
      (`pnpm backend seed:appstore-demo`): refuses a non-local
      `DATABASE_URL` / `YORKIE_RPC_ADDR`; finds or creates every row by its
      natural key; rewrites the `#launch` thread and Maya's four unread
      notifications; shifts every timestamp relative to now; writes Yorkie
      content through the template seed's `writeContent` plus the
      range-style / chart writes the v1 worksheet controllers make.
- [x] `capture-before-after.mjs`: export `shoot` and `withPrisma`, add
      `--block-spell-dict` and `--wait-until`, accept an email for `--user`
      and a function for `steps`; the CLI is unchanged when run directly.
- [x] `packages/frontend/scripts/capture-appstore.mjs`
      (`pnpm frontend capture:appstore --out <dir>`): resolves routes from
      the database, shoots 5 screens × 5 device presets.
- [x] Design doc with the run steps and the device size table; index it.
- [x] Verify end to end against the local stack and compare with the
      existing set.
- [x] `pnpm verify:fast`, `/self-review`, PR.

## Review

- Seed on the local dev DB: reuses the existing Juniper Labs rows (same ids)
  and converges on re-runs. Seed on a scratch database
  (`wafflebase_appstore_scratch`, migrated with `prisma migrate deploy`):
  creates 5 users, the workspace, 5 members, 2 folders, 8 documents,
  `#general` + `#launch` (6 messages, 13 reactions, 1 document card) and 4
  unread notifications; a second run leaves the same counts.
- Guard: `DATABASE_URL=postgresql://…@db.example.com/…` and
  `YORKIE_RPC_ADDR=https://yorkie.example.com` both exit 1 before any write.
- Capture: 25 PNGs at the exact Apple sizes in 3.5 min. Compared side by side
  with the hand-made set: same content, layout and steps; the remaining
  differences are product changes since that set (phone Back button, phone
  chat without the app bar, the Recents row, iPad doc toolbar with zoom) and
  the clock times.
- Open: the Recents row shows type icons because editor thumbnails are only
  captured after a local edit.
