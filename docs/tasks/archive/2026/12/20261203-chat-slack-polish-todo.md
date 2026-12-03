# Chat Slack-gap polish — Todo

Paired with [20261203-chat-slack-polish-lessons.md](20261203-chat-slack-polish-lessons.md).

Second Slack-gap pass after PR #1227. Five parallel researchers (Slack feature
survey, existing-context mining, live browser usability at 1440x900 and
393x659, visual polish, keyboard/a11y) produced 85 findings; a synthesizer
merged them into 57 items and two skeptics tried to refute every P0/P1.

Guardrails: chat.md non-goals and anti-goals (no second inbox, documents are
not guests, the hop must not survive). Items that reverse a documented
decision need a design-doc amendment in the same change.

## Refuted or narrowed by verification

- `composer-chrome-ring` — the 3px ring is the DESIGN.md Inputs rule; Send is
  already primary only while `canSend`. Kept only as an optional design call.
- `add-reaction-chip-hover` — documented in chat-reactions.md (trailing add
  chip only when a chip exists, as in Slack). Dropped.
- `channel-create-throttle` — premise wrong (invites create no bell row;
  global ThrottlerGuard exists). Dropped.
- `shortcode-render-jumbo` — rendering `:shortcode:` at display time is a
  chat-markdown.md non-goal; only jumbomoji (emoji-only bodies) stays.
- `sticky-day-divider` — Jump to date is also in the header menu; what
  remains is lost day context while scrolling.

## Bundles (one worktree agent each)

### A: Composer and input

Hot files: `packages/frontend/src/components/chat/composer.tsx`, `packages/frontend/src/components/chat/draft-store.ts`, `packages/frontend/src/components/chat/use-mention-autocomplete.ts`, `packages/core/src/emoji/shortcodes.ts`, `packages/frontend/src/components/chat/markdown-keys.ts`

- [x] **P0 send-click-loses-focus** (S) — Clicking or tapping Send drops focus to <body>, and on a phone it can dismiss the keyboard
- [x] **P0 composer-autosize-and-placeholder** (S) — The composer height goes stale when the width changes, and a wrapped placeholder or draft gets clipped
- [x] **P0 mention-autocomplete-order** (S) — The @ autocomplete highlights @channel first, so Enter after @ broadcasts
- [x] **P0 shortcode-ranking** (S) — The :emoji autocomplete ranks alphabetically, so :thu offers 👎 before 👍
- [x] **P0 drafts-durable-indicator** (S) — Drafts are lost on tab close, and no channel row shows a draft
- [x] **P0 paste-drop-share-doc** (M) — Share files and documents from the composer: paste or drop uploads as a document, a '+' opens a doc picker, and a URL pasted over a selection becomes a link
      (paste, drop and a paperclip "Upload a file" button ship; the
      "Share a document" picker is deferred: the only list API is one
      folder at a time, so a workspace-wide document search needs a
      backend route first)
- [x] **P0 composer-chrome-ring** (S, maintainer-approved exception) — 1px
      30%-syrup ring on the composer (DESIGN.md § Inputs), and with drafts
      in both composers only the last-focused one's Send is primary

### B: Message row and body

Hot files: `packages/frontend/src/components/chat/message-item.tsx`, `packages/frontend/src/components/chat/message-body.tsx`, `packages/frontend/src/components/chat/reaction-row.tsx`, `packages/frontend/src/components/chat/use-roving-messages.ts`, `packages/core/src/chat-markdown`, `packages/frontend/src/components/chat/format-time.ts`

- [x] **P0 doc-card-line-rhythm** (S) — An inline document card makes its line taller (30px in a 20px line)
- [x] **P0 mention-row-dark-contrast** (S) — In dark mode, messages that mention you barely stand out
- [x] **P0 delete-confirm-focus** (S) — Choosing Delete message drops focus to <body>, and Esc does not cancel
- [x] **P0 shortcode-render-jumbo** (S) — Render :shortcode: text in message bodies and enlarge emoji-only messages (jumbomoji only; display-time shortcodes stay a non-goal)
- [x] **P0 profile-card** (M) — Profile card on the avatar, author name and @mention, with a 'Message' button
- [x] **P0 roving-letter-keys** (S) — Focused-message keys: E edit, T thread, Del delete, C copy link, and typing goes to the composer
- [x] **P0 thread-summary-row** (S) — Thread summary: Slack-style hover box, 'Last reply 3 days ago', and '# channel' in the thread header (header part left: desktop omits it on purpose, chat-page.tsx)
- [x] **P1 message-row-polish** (S) — Message row polish: lift the hover toolbar, full-date timestamp that links to the message, and hide deleted messages with no replies
- [x] **P1 message-row-a11y** (S) — Message rows get a role and an accessible name, and the list counts messages instead of author runs

### C: Conversation and layout

Hot files: `packages/frontend/src/components/chat/conversation.tsx`, `packages/frontend/src/app/chat/chat-page.tsx`, `packages/frontend/src/app/chat/chat-layout.ts`, `packages/frontend/src/components/chat/thread-view.tsx`, `packages/frontend/src/components/chat/use-conversation-window.ts`, `packages/frontend/src/app/Layout.tsx`

- [x] **P0 phone-channel-list-overflow** (S) — Phone: a long channel name pushes the channel list past the screen and clips the + and shortcut buttons
- [x] **P1 open-at-first-unread** (M) — Open a busy channel at its first unread message, not at the tail with 'Load older'
- [x] **P0 sticky-day-divider** (M) — Sticky day pill that keeps the date and Jump to date visible
- [x] **P0 channel-intro** (M) — Channel and DM intro block replaces 'No messages yet'
- [x] **P1 three-pane-squeeze** (M) — With a thread open at about 1100px, the conversation is squeezed to about 220px
- [x] **P1 auto-load-older** (M) — Older history loads on scroll and on ArrowUp past the top
- [x] **P1 phone-single-header** (M) — Phone: an open channel or thread shows one header instead of two (about 104px of chrome today)
- [x] **P1 composer-double-rule** (S) — Remove the full-width rule above the bordered composer
- [x] **P1 header-title-scale** (S) — The channel header title is body-sized and has no tooltip
- [x] **P1 thread-reply-count-divider** (S) — Make the thread's 'N replies' label a hairline divider, like the log's dividers

### D: Unread and triage

Hot files: `packages/frontend/src/components/chat/chat-cache.ts`, `packages/frontend/src/components/chat/chat-panel-slot.tsx`, `packages/frontend/src/app/chat/channel-list.tsx`, `packages/backend/src/chat/chat.controller.ts`, `packages/backend/src/chat/chat-channel.service.ts`, `packages/backend/src/notification/notification.service.ts`

- [x] **P1 unread-visible-everywhere** (S) — Unread badge on the editor Chat toggle, and the '(n)' tab title on every route
- [x] **P1 dm-bell-notification** (M, backend) — chat_dm bell row: one per DM channel, deduped, cleared on read, and pushed through APNs
- [x] **P1 mark-unread** (M, backend) — Mark unread from here (menu item, Alt+click, U key)
- [x] **P1 mark-read-triage** (M) — Mark read without opening a channel: Shift+Esc for all, Esc for the current one, and a channel-row context menu

### E: Search and navigation

Hot files: `packages/backend/prisma/schema.prisma`, `packages/backend/src/chat/chat-message.service.ts`, `packages/frontend/src/app/chat/channel-switcher.tsx`, `packages/frontend/src/app/chat/group-channels.ts`, `packages/frontend/src/components/chat/last-channel.ts`

- [x] **P1 message-search** (L, backend) — Message search (chat.md P3): pg_trgm index, search route, and a 'Search messages for q' entry
- [x] **P1 switcher-people-recency** (M) — Cmd+K finds any workspace member and opens unread and recent conversations first
- [x] **P1 switcher-focus-restore** (S) — Picking from the switcher can return focus to the 'Jump to…' button instead of the composer

## P2 backlog (not in this pass)

- browser-lane-chat — Add the chat visual and interaction scenarios to the browser lane
- avatar-hue — Color initials avatars per user
- channel-row-icon-state — Channel row icons stay grey on active and unread rows
- thread-participant-avatars — Participant avatars on the thread summary
- composer-pageup — PageUp and PageDown in the composer scroll the log, and Shift+PageDown jumps to the latest message
- saved-reminders — Save for later and reminders
- pins — Pinned messages, shown as a 'Files · Pinned' tab
- forward-message — Share a message to another channel
- status-text — Custom status text and emoji with an expiry (no DND)
- thread-follow — Follow and unfollow a thread (the bell stays the inbox)
- scheduled-send — Scheduled send
- syntax-highlighting — Syntax highlighting for code blocks (chat-markdown P3)
- api-v1-cli — Chat /api/v1 mirror, CLI verbs and reactions R4
- external-unfurl — Unfurl external links
- user-groups — @user-group mentions
- backend-hardening-followups — Mention fan-out ceiling, deployment-wide presence off switch, and scaling risks
- open-decisions-housekeeping — Record the open decisions and archive the shipped chat task docs

## Dropped (non-goal / anti-goal)

- mute-channel — Mute a channel
- custom-emoji — Workspace custom emoji
- formatting-toolbar — Composer formatting toolbar
- all-unreads-threads-tabs — All unreads, Threads and Activity views
- huddles-canvases — Huddles, canvases, lists and workflows
- dnd — Do not disturb and pause notifications
- retention-export — Retention and export

## Process

- [x] Maintainer decisions (2026-12-03): scope = all bundles A–E in one PR
      via parallel worktrees; reverse three documented decisions — chat_dm
      bell row (chat.md *Notifications*), Mark unread (monotonic `/read`),
      and a quieter composer focus ring (DESIGN.md Inputs exception)
- [x] Implement bundles in parallel worktrees, merge in order C → B → A → E → D
- [x] Design-doc amendments for any reversed decision
- [x] `pnpm verify:fast`; integration e2e for backend bundles (170/171 on a
      scratch DB; the one failure is P2037, a Postgres shared with other
      sessions running out of connections)
- [x] Browser check desktop + phone; phone Before→After pairs
- [x] /self-review, 3 rounds (bound); fixes logged in the lessons file
- [x] verify:self: chunk cap 277 → 287 with a measured reason
- [x] PR #1235 — verify-self green; browser and integration lanes on CI

## Review

Five worktree agents built 35 items in parallel; the integration merge was
where the seams showed. B and D each added a mark-unread hook to the message
row (merged into D's, which carries the whole message), B's letter keys made
D's roving-level U redundant, and E's search pane had to adopt C's new
side-pane frame so the narrow-window collapse applies to it too. One C test
still asserted the old one-`li`-per-group shape that B had replaced.

Self-review found nothing in the UI bundles' logic beyond the composer's
upload routing; every backend finding was the same shape — a new bell type
(`chat_dm`) missing from one of its siblings' type lists or write paths.
Deferred findings are listed in the PR body as known limitations.
