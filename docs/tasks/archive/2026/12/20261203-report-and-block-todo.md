# Report and Block — Todo

Design: [report-and-block.md](../../design/report-and-block.md). Branch
`feat/report-and-block`. Goal: App Store Review Guideline 1.2 for the iOS
app (report, block, act on reports, contact info).

## Design

- [x] `docs/design/report-and-block.md` + README row
- [x] Note that the Terms (branch `feat/legal-pages`) must state zero
      tolerance and the 24-hour review; not edited here

## Backend

- [x] Prisma `ContentReport`, `UserBlock`; migration
      `20261203030000_report_and_block`
- [x] `src/moderation/`: constants, DTOs, `ModeratorGuard`
      (`WAFFLEBASE_MODERATOR_IDS`, falls back to template reviewers)
- [x] `ContentReportService`: report message (server snapshot, chat
      access), report comment (member + live document), one row per
      reporter per item, owner + moderator bell, warn/error log, `mine`,
      queue list, resolve with `removeContent`
- [x] `UserBlockService` + `/users/me/blocks` (shared workspace, not self)
- [x] Chat: `reportedByMe` / `authorBlocked` in `toDtos`; DM open and DM
      post refused across a block; blockers dropped from mentions,
      broadcasts and thread replies; owner deletes any readable message
      and closes its reports; `removeAsModerator`
- [x] Notification types `content_reported`, `content_report_queued` in
      `@wafflebase/core/notification` and `NotificationService`
- [x] Unit specs (chat message/channel, content report) and DB e2e
      (`test/report-and-block.e2e-spec.ts`)
- [x] Backend README + self-hosting configuration doc

## Frontend

- [x] `api/moderation.ts`
- [x] Report dialog (reasons + note), phone width
- [x] Chat message: Report / Block / Unblock in the menu and touch sheet;
      collapsed reported and blocked rows with Show; owner Delete
- [x] Comment card: Report on others' comments; collapse reported and
      blocked authors' comments
- [x] Settings: Blocked users with Unblock
- [x] `/admin/reports` moderator queue
- [x] Tests: report dialog, collapse, menus, comment card, blocked users

## Site pages (after #1230 merged)

- [x] Merge origin/main
- [x] `terms.html`: zero tolerance, prohibited content, reporting and
      blocking, 24-hour review, removal and suspension
- [x] `privacy.html`: what a report records, who sees it, retention
- [x] `support.html`: how to report and block, urgent reports by email
- [x] Design doc: the policy now lives in the site pages

## Verify

- [x] `pnpm verify:fast`
- [x] Backend e2e against a scratch database
- [x] PR opened

## Review

See the PR description for the App Store reviewer walkthrough and what
is left for the maintainer (moderator ids, response time, email,
comment removal from the queue).
