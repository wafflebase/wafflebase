# Docs: chat and the iPhone/iPad app

**Created**: 2026-12-10

The docs site (`packages/documentation`) has no page about the iOS app, which
is live on the App Store as `id6842273939`. The chat pages have no images.
The `start/` pages describe the UI from before Chat: there is no Back header
on phone document pages, no Sign in with Apple, and no welcome card or
Get started checklist. The self-hosting docs never mention
`WAFFLEBASE_MOBILE_SIGNIN` or the Sign in with Apple variables. The
homepage links only to the Mac install notes.

Research (2026-12-10) covered three areas, each done by a read-only agent:

1. Chat docs against `main`.
2. App-install docs.
3. Docs screenshots and the scratch capture environment.

Their key facts are inlined in the work items below.

## Work items

### A. New page `start/ios.md` "Use the iPhone and iPad app", plus platform pages

- [x] Write `start/ios.md` (how-to):
  - **Before you start:** one universal app, iOS 16.4+; sign in with GitHub
    or Apple; no offline editing.
  - **Install:** App Store link `https://apps.apple.com/app/id6842273939`.
  - **First launch:** opens wafflebase.io.
  - **Sign in:** Safari asks "Continue signing in to the Wafflebase app?",
    then the provider, then you return to the app. There is no email
    sign-in, and Google is not offered by the app.
  - **Change server…:** in the account menu, the Can't reach page, and a
    failed sign-in. The address must be https (http only for localhost).
    The server must set `WAFFLEBASE_MOBILE_SIGNIN=true`.
  - **Notifications:** the app asks after sign-in. Every bell notification
    is pushed and DMs are collapsed per conversation. Turn them off in iOS
    Settings. Sign out or Change server stops them. A self-hosted server
    gets no push from the App Store build.
  - **iPhone vs iPad:** below 768pt you get the phone layout (link
    `start/phone`); iPad gets the desktop layout.
  - **Delete your account.**
  - **Known limitations:**
    - no offline start
    - no Mac App Store version (use the .dmg)
    - one server at a time
    - one window
    - updates come through the App Store, while features update with the
      server.
- [x] `start/phone.md`:
  - The `:31` sidebar-button text is stale: document pages now lead with
    **Back**, and the sidebar button is on list pages only.
  - Add Back to "Find controls".
  - Note that the iPhone app uses this layout, and link `start/ios`.
- [x] `start/desktop.md`:
  - Replace ":14/:102 macOS only" with: iPhone/iPad use the App Store app,
    and there is no Mac App Store version.
  - Add Sign in with Apple (:15/:103).
  - Link `start/ios` in Related.
- [x] `start/troubleshooting.md`: add an iOS bullet for mobile sign-in
      errors.
- [x] `index.md`: add a row for the new page.
- [x] Sidebar (`.vitepress/config.ts`): add "Use the iPhone and iPad app"
      after "Use the desktop app".
- [x] `packages/frontend/public/support.html` #ios-app: add a link to the
      full guide.
- [x] Homepage `apps-section.tsx`:
  - Add `IOS_GUIDE_PATH = "/docs/start/ios"` and an "iPhone and iPad
    guide →" link, which leads on phones.
  - Update the docs-links and apps tests.

### B. Chat and getting started

- [x] `collaborate/chat.md`:
  - The welcome card in #general: Create a document, Browse templates, and
    Invite teammates (owners only).
  - The empty-channel intro: Add people, Add/Edit topic, Invite people,
    Go to Documents.
- [x] `collaborate/chat-catch-up.md`:
  - The profile-card row reads "In a document you can't open" or
    "Not in a document". It shows only while the person is active or away,
    never for bots.
  - Online list: "+N more" after 8 people; you and bots are left out; on a
    phone the card opens under the row.
  - Notifications link to `start/ios`.
- [x] `collaborate/chat-and-documents.md`: on a phone, Back from a document
      you opened from Chat returns to the conversation.
- [x] `collaborate/comments.md` "Get notified": the iOS app pushes every bell
      notification (link `start/ios`).
- [x] `start/getting-started.md`:
  - Sign in with GitHub, Google or Apple.
  - A Chat front-door step: #general, the welcome card, the Get started
    checklist, then **Documents**.
  - The sample "Welcome to Wafflebase" note, with Remove samples.
  - Next steps link to chat and the apps.
- [x] `start/concepts.md`: one sentence on presence and the Online list.

### C. Self-hosting

- [x] `developers/self-hosting/configuration.md`:
  - `WAFFLEBASE_MOBILE_SIGNIN`: only the literal `true`, off by default,
    needs https.
  - A Sign in with Apple table: `APPLE_SIGNIN_CLIENT_ID`, `_TEAM_ID`,
    `_KEY_ID`, `_PRIVATE_KEY`, `_CALLBACK_URL`; all five are required and
    the callback must be https. The refresh token is sealed with
    `WAFFLEBASE_SECRETS_ENCRYPTION_KEY` or `DATASOURCE_ENCRYPTION_KEY`.
  - APNs note: the App Store build hands push tokens only to wafflebase.io,
    so these variables matter only for your own build of the app.
- [x] `developers/self-hosting/sign-in.md`:
  - A "Set up Sign in with Apple" section.
  - An "Allow iOS app sign-in" section, including the
    client-impersonation caveat.
  - Fix `:111`.
- [x] `developers/self-hosting/troubleshooting.md`: "The iOS app says
      sign-in from the Wafflebase app is turned off".

### D. Screenshots

The rules are in STYLE.md:

- PNG, light theme, real-looking fictional data, each image under 300 KB.
- Desktop at 1440×900. Phone at 393×659, stored at @3x to match the
  existing phone images.
- Alt text under 125 characters.

Images to retake with the same names (all stale):

- `start/getting-started-contact-list.png`
- `start/getting-started-share-dialog.png`
- `start/getting-started-edit-together.png`
- `start/phone-documents-list.png`
- `start/phone-more-menu.png`
- `start/phone-board.png`

New images:

| Path | Device | Content |
|---|---|---|
| `collaborate/chat-overview.png` | desktop | #q4-planning with a thread open |
| `collaborate/chat-and-documents-panel.png` | desktop | sheet with range selected and the chat panel docked |
| `collaborate/chat-catch-up-profile-card.png` | desktop | Online list and a profile card showing "In · Q4 budget" |
| `start/ios-change-server.png` | iPhone simulator | the server picker |
| `start/ios-ipad-layout.png` | iPad | desktop layout |

Capture environment: reuse the scratch environment in
`scratchpad/shots-work`. The Fernhill seed is in Postgres; the sheet cells
were in in-memory Yorkie and need re-seeding.

## Decisions

- One PR for A–D, matching the homepage PR (batch related work).
- Out of scope:
  - Retaking the other `collaborate/*` editor images from the pre-Chat batch.
    Those pages' subjects did not change; that is a follow-up.
  - A separate sidebar group for the chat pages.

## Review

- Four parallel agents on disjoint files (A iOS page + platform pages +
  homepage guide link, B chat + getting started, C self-hosting, D
  screenshots); the lead reviewed, integrated and fixed what fell between.
- Corrections found while integrating: Board export moved to the header
  (#1247), so `phone.md`'s table, `board/export-and-import.md` and
  `board/run-a-retro.md` were stale; the stale `board/export-download-menu.png`
  is removed (recapture is a follow-up). The backend README/guard comment
  still said "No iOS app ships yet". An unverified hardware-keyboard claim
  was cut from `start/ios.md`.
- Side finding (not fixed, ships in the native app): in the iOS server
  picker, **Use wafflebase.io** sits flush against the card's left edge
  (`packages/desktop/src/index.html`).
- PR #1262: self-review round 1 clean (4 non-blocking fixed); Before → After
  pairs of the retaken phone images published to `assets/pr-1262`.
