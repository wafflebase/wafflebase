# Homepage: workspace chat and the iOS app

**Created**: 2026-12-10

The public homepage (`packages/frontend/src/app/home/`) has fallen behind
two shipped surfaces. It never mentions workspace chat (#1239 made Chat the
workspace front door), and it never mentions the iPhone/iPad app. A phone
visitor is still told "Open this page on a Mac to install it"
(`desktop-section.tsx:22-26`). The static pages (`support.html`,
`privacy.html`, `terms.html`) already describe both, so the homepage is the
odd one out.

Mode: **Persuade**, inside the established brand world (DESIGN.md "The Ruled
Ledger": Fraunces headings, the syrup accent, ruled lists, one filled CTA).
This is a refinement, not a redesign.

## Research summary (2026-12-10, four parallel read-only passes)

- **Homepage media:** the page has no raster images. Everything is SVG/CSS
  except the live demo iframes. The chat and device screenshots will be the
  first raster media on the page, and there is no image pipeline yet.
- **Chat, shipped and documentable** (source of truth:
  `packages/documentation/collaborate/chat*.md`):
  - Conversations: channels, DMs, group DMs, threads.
  - Message content: mentions, reactions, files, search.
  - Presence: presence and typing; profile cards show which document a
    person is in.
  - Moderation: report and block.
  - Phone layout: chat is laid out for phones.
  - Where it differs from Slack or Google Chat:
    1. **Messages point into documents.** A card carries its anchor
       (`Budget!B2:D10`, "Slide 3") and opens the editor there with the
       channel beside it. Chat is also docked as a panel in every editor.
    2. **Documents point back to chat.** The documents list shows
       "Discussed in #channel" chips, and the editor's chat toggle shows an
       unread dot.
    3. **Presence includes the document** a person is working in.
    4. **Bots are workspace members.** You @mention a bot, and the user's
       Claude Code session replies in the thread.
    5. **Plain Postgres** on your own server.
- **Chat, not shipped (must not be claimed):**
  - No chat REST API or CLI, and no chat webhooks.
  - No mute, email notifications, Slack import, calls, or unfurls of
    external links.
  - Bots answer only their owner, and only while a Claude Code session is
    listening.
  - Shared files are visible workspace-wide.
- **iOS app:**
  - Packaging: a Tauri 2 WKWebView shell, one universal binary for iPhone
    and iPad (`TARGETED_DEVICE_FAMILY 1,2`), iOS 16.4 minimum.
  - Native features: sign in with GitHub and Apple, APNs push, and
    "Change server…" for self-hosted deployments.
  - iPhone gets the phone layout, where every editor is editable, with
    limits listed in `start/phone.md`. iPad gets the desktop layout.
  - **The repo has no App Store URL**, and the docs still say
    "not released / TestFlight".
  - Pencil, Split View and offline editing are unverified or unsupported.
    Do not claim them.
  - A self-hosted server needs `WAFFLEBASE_MOBILE_SIGNIN=true`. Push works
    only for wafflebase.io.
- **Other shipped features the homepage omits** (scope decision below):
  workspace bots, outbound webhooks, title search, Sign in with Apple, and
  PRODUCT.md, which still says "Platform: web".

## Proposed page shape

Current order: Hero → Demo → Features → Use cases → Interop → Why →
Developer → Desktop → Open source → Footer.

Proposed order: Hero → Demo → Features → **Chat (new)** → Use cases →
Interop → Why → Developer → **Apps (replaces Desktop)** → Open source →
Footer.

### Hero (copy only)

- **Sub-line:** add chat, e.g. "Sheets, Docs, Slides, Notes and Boards,
  with chat beside them, edited together in real time…". Mirror the change
  in the `index.html` description, og and twitter meta.
- **Contextual link:** today it reads "Also a desktop app for macOS →".
  - On iPhone/iPad, show "Also on iPhone and iPad →" (new).
  - On Mac, keep the current text, or "Also on Mac, iPhone and iPad →".
  - Hide it inside any shell, as today.

### Chat section (new, `id="chat"`)

- **Thesis:** "The conversation sits next to the work." It shows that chat
  and documents point at each other, which a separate chat app cannot do.
- **Head:** `SectionHead`, no eyebrow label. Headline direction: "Talk about
  the work where the work is".
- **Focal media:** a screenshot frame that reuses the demo section's own
  frame (bordered 18px panel, tab bar, syrup shadow). It is not a fake
  browser window. It has three tabs, each a real screenshot with a one-line
  caption:
  1. **Beside the document:** a sheet with range C3:E7 selected and the
     chat panel docked, with a thread about that range. This is the core
     idea.
  2. **In the channel:** `#q4-planning` showing a document card with an
     anchor, reactions, a thread open, and presence dots.
  3. **With a bot:** `@report-agent summarize Q4 variance`, then the bot's
     reply in the thread, with the Bot label and a document card.
- **Below the frame:** a ruled two-column list (the Features pattern) of
  4–6 shipped specifics:
  - mentions and threads
  - files become documents
  - "Discussed in" chips
  - which document someone is in
  - search and Cmd+K
  - keyboard-first, unread triage
  - Each item links to the `/docs/collaborate/chat*` pages; the
    docs-links test enforces that the links resolve.
- **Phone:** the tabs become a horizontal snap row or stacked figures. No
  hover-only captions.

### Features / Why / Developer / Footer (copy only)

- **Features:** the heading and sub-line gain chat. Add a ruled row: "Chat
  in every editor".
- **Why** (the Google Workspace comparison): add rows for "Chat built into
  the documents" and "Apps for Mac, iPhone and iPad (point them at your own
  server)". The latter is honest, because Google has apps too, so the
  difference to state is self-hosted server choice.
- **Developer:** one line on bots, "@mention a bot and your Claude Code
  session answers", linking `/docs/developers/bots`. Do not claim a chat
  API.
- **Footer:**
  - The tagline gains chat.
  - Product column: "Desktop app" becomes "Apps" (`/#apps`). Add "Chat"
    (`/docs/collaborate/chat`).
  - Keep the shell filter.

### Apps section (replaces Desktop, `id="apps"`; keep `#desktop` as an alias)

- **Heading direction:** "On your Mac, iPhone and iPad". Sub-line: the apps
  open wafflebase.io or your team's own server.
- **Layout:** keep the Desktop section's two columns.
  - **Left:** head, sub-line, and ruled download rows:
    - App Store, using the official Apple badge
    - macOS `.dmg`
    - Windows/Linux "coming"
  - **Right:** an iPad (landscape, sheet or doc) and an iPhone (chat
    conversation) overlapping. Each is a real simulator screenshot inside
    a CSS-drawn rounded panel, with no glossy bezel.
- **Platform detection:** split `"mobile"` into `ios` / `android` in
  `desktop-download.ts`.
  - The filled CTA goes to the visitor's own platform: the App Store for
    iPhone/iPad, the `.dmg` for Mac.
  - Android visitors get a plain note.
  - Hide the section inside any shell (`isDesktopShell()` is true in the
    iOS app too).

### Open source

- `RepoMap` gains `desktop` (macOS and iOS shells), and its sr-only caption
  is updated to match.

## Imagery pipeline

- **Location:** `packages/frontend/src/assets/home/`, so Vite hashes the
  files.
- **Formats:** `<picture>` with AVIF → WebP → PNG; 1×/2× `srcset`; explicit
  width and height; `loading="lazy"`.
- **Themes:** light and dark variants, switched by `useTheme().resolvedTheme`
  so the nav theme toggle works. Each file stays under ~150 KB.
- **Chat captures:**
  - Write a scratch seed script that runs against a scratch database,
    never the dev database, because `clearDatabase` wipes it. It creates
    4–5 realistic members with avatars, `#q4-planning`, a sheet and a deck
    with real content, a scripted conversation (mention, document card,
    reaction, thread), and a bot reply.
  - Capture with `scripts/capture-before-after.mjs`, after adding
    `--scale 2` and `--theme light|dark` (it currently has no options for
    dark mode or 2×).
- **iOS captures:**
  - Use real simulator captures (iPhone 16 Pro, iPad Pro 11").
  - Override the status bar to 9:41, full battery, full signal.
  - Run `simctl ui appearance light|dark`, then `simctl io screenshot`.
- **Fallback:** Playwright at 393×852 and 1180×820 @2×. The fallback shows
  the web layout, not the native shell.

## Checklist

- [x] 0. Confirm the open decisions (see Decisions).
- [x] 0a. App Store URL: https://apps.apple.com/us/app/wafflebase/id6842273939
- [x] 0b. **Maintainer action (App Store Connect, not repo):** uncheck
      "Apple Silicon Mac availability" under Pricing and Availability,
      then Save, so Mac users are not offered the iPad build alongside the
      `.dmg`. Decide Vision Pro availability at the same time (also on by
      default, untested).
      Done 2026-12-10 via the browser at the maintainer's request:
      unchecked and saved; a reload shows the box unchecked. Vision Pro
      left unchanged (on).
- [x] 1. Branch `homepage-chat-ios` from `main`.
- [x] 2. Add `--scale` / `--theme` to `capture-before-after.mjs`.
- [x] 3. Write the scratch chat seed script, seed a scratch database, and
      capture 3 chat scenes × light/dark @2×.
- [x] 4. Build the iOS simulator app; capture iPhone and iPad × light/dark.
- [x] 5. Encode AVIF/WebP/PNG into `src/assets/home/`; check sizes and the
      entropy gate.
- [x] 6. Build `ChatSection` (tabbed frame + ruled list); unit test the tabs,
      links and alt text.
- [x] 7. Build `AppsSection` (replaces `DesktopSection`); split `ios` /
      `android` detection; update the hero link; update
      `desktop-download.test.tsx` pins (`:145-162`, `:195-216`).
- [x] 8. Copy pass: hero, `index.html` meta, Features (+ title search),
      Why, Developer (+ bots, webhooks), footer, RepoMap.
- [x] 9. Update PRODUCT.md (Platform: web + iOS/macOS shells; chat, bots,
      Apple sign-in).
- [x] 9a. Fix the stale "not released" status:
      `packages/desktop/README.md:313`, `docs/design/desktop-app.md:685`
      (iOS is live, App Store id 6842273939). In `desktop-app.md` §7, record
      the Mac App Store check and the decision to keep the Mac on the
      `.dmg`.
- [x] 10. `impeccable shot` at 1440 / 768 / 390 in light and dark; fix in
      one batch; re-shoot.
- [x] 11. `pnpm verify:fast`, `/self-review`, PR with Before → After pairs
      for the phone width.

## Decisions (2026-12-10, maintainer)

1. **App Store**: live at
   https://apps.apple.com/us/app/wafflebase/id6842273939 (app id
   `6842273939`). Use a region-neutral link
   (`https://apps.apple.com/app/id6842273939`) so non-US visitors land on
   their own storefront. Follow-up: `packages/desktop/README.md:313` and
   `docs/design/desktop-app.md:685` still say "not released".
2. **Chat composition**: tabbed screenshot frame + ruled list (as above).
3. **Scope**: everything shipped but missing. On top of chat + iOS:
   - Developer section: bots (@mention → Claude Code answers) **and**
     outbound webhooks, each linking its docs page.
   - Features ruled list: workspace-wide title search.
   - Apps section: "Sign in with GitHub or Apple" in the download rows'
     sub-copy.
   - PRODUCT.md brought current (platforms, chat, bots, webhooks, Apple).
4. **iOS imagery**: real simulator captures.
5. **Mac distribution stays the notarized .dmg** (2026-12-10).
   - **What App Store Connect showed** (read-only check of the Pricing and
     Availability page):
     - Live iOS version: 0.6.22.
     - Available in 174 regions; 1 region excluded.
     - "iPhone and iPad apps on Apple silicon Macs" is **on**. That is
       Apple's default, with a minimum of macOS 13.3, and compatibility
       has not been confirmed.
     - Apple Vision Pro availability is also on, by default.
   - **The maintainer judged the iPad-on-Mac experience awkward.** It shows
     the iPad layout in a window and competes with the desktop shell.
   - **Consequences for the homepage:**
     - The App Store badge and copy say **iPhone and iPad only**. Never
       "Mac App Store" or "on Mac via the App Store".
     - The macOS row stays the `.dmg` download.
     - A Mac visitor's filled CTA stays the `.dmg`, never the App Store
       badge.
   - **Native Mac App Store build** (Tauri `mas` variant added to the iOS
     record as a Universal Purchase, ~4–7 days): **out of scope.** It is
     recorded as a possible future task. It would reverse the GitHub-only
     decision in `docs/design/desktop-app.md:487-491`, and Universal
     Purchase cannot be undone once two platforms ship.

## Review

- Built by four parallel agents (chat section, apps + copy, captures,
  design doc) on disjoint files; the lead integrated and verified.
- Chat captures: real app against a scratch Postgres/Yorkie, seeded through
  Prisma + REST (Send to chat for the card, the bot task API for the bot
  reply). iPhone: native Tauri simulator build (release sim build; sign-in
  by scratch-only cookie injection because the "Open in Wafflebase?" alert
  can't be accepted from the CLI). iPad: Playwright WebKit iPad Pro 11
  fallback (simctl cannot rotate; web layout is what the iPad shell shows).
- Visual pass at 1440 light/dark and 390: the 1280px chat capture was
  illegible at phone width, so below md it keeps 720px, pans inside the
  frame (focusable region) and opens at the right edge where the thread is.
- PR #1261: self-review 3 rounds (round 2 blocked on `Object.hasOwn`,
  fixed; round 3 clean), Before → After pairs published to
  `assets/pr-1261`.
- Side finding: formulas written through `/api/v1` cells render blank
  until edited (no computed value stored). Not fixed here.
