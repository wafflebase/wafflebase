# Branded Loader — Todo

Replace the generic `Loader2` spinner with the Facet mark: the "syrup pour"
loop (study A) for every indeterminate full-page load and the boot splash,
and a pocket-by-pocket fill (study I) for the PDF download.

Studies: https://claude.ai/artifact/PNSZWyR9FrFgXqkbd3bxCU

## Plan

- [x] Move `WaffleLogo` to `src/components/waffle-logo.tsx` (app sidebar and
      login already reach into `app/home/primitives`); export the pocket
      geometry and add `motion="pour"` and `progress` modes
- [x] One definition of the pour keyframes, in `index.html`, so the boot
      splash animates before any stylesheet loads and the in-app `Loader`
      shares it
- [x] Phase sync: each pour mark starts at `-(performance.now() % period)`
      so a remounted loader (Suspense → route → editor) continues the wave
- [x] `Loader`: mark + "Loading…", `role="status"`, layout contract kept
- [x] Boot splash in `#root`, phase-synced by an inline script
- [x] `#root` as a flex column at app height, so a route-level `Loader`
      centers in the viewport like the splash instead of a 300px top band
- [x] PDF `LoadingOverlay`: determinate fill; pour while progress is unknown
- [x] Tests: loader contract, mark modes, index.html splash geometry/period
- [x] DESIGN.md Mark section: loading is the one animated use of the mark
- [x] Verify: `pnpm verify:fast`, browser check (dark), splash handoff
- [x] Verify: light mode in the browser (settings, sidebar)
- [x] Deferred (PR #1241 known limitations): a real PDF load in the
      browser (unit-tested only); browser visual baselines are left to CI's
      `verify-browser`

### Sidebar (added mid-task, same branch by request)

- [x] Drop the standalone logo row; the logo linked to `/`, which
      redirects to the *first* workspace. The mark first moved into the
      switcher, then came out on review: the switcher shows only the
      workspace name, at full width
- [x] Brand row (mark + wordmark) only while there is no switcher, with the
      same button box so the swap on load changes only the label
- [x] "Documentation" in the account menu beside Account settings (help,
      not a setting): absolute `https://wafflebase.io/docs`, new tab
      (`/docs` 404s on self-host). First placed as a sidebar row; moved on
      review, so the sidebar's secondary list stays empty
- [x] Tests: AppSidebar header, NavUser docs item; DESIGN.md Sidebar

### Account settings modal (added on request, same branch)

Account settings is a page today: opening it from an editor leaves the
document, and the sidebar falls back to the workspace-less list. Every
section is personal, so it should open over wherever you are.

- [x] `AccountSettingsPanel`: one component, left category list + content,
      Radix `Tabs` (vertical on desktop, horizontal scroll on a phone).
      Categories mirror today's sections: Appearance (Mode, Theme), Dates,
      Blocked users, Account (Delete account)
- [x] `AccountSettingsDialog`: the panel in a wide dialog (max-w-3xl, fixed
      height, content scrolls); full-screen on a phone
- [x] ~~Open state in the URL, `?settings=<section>`~~ — replaced after
      self-review round 1: any router navigation mints a new `location.key`,
      which re-lands the chat `?at=` anchors (editor cursor, chat focus).
      Open state is in memory in an `AccountSettingsProvider`; a navigation
      underneath closes it; `/settings` is the linkable page
- [x] Provider in `PrivateRoute` around the routes, so it opens over any
      signed-in route, editors included, and never on public routes
- [x] Account menu "Account settings" opens the modal instead of linking
- [x] `/settings` stays as a page rendering the same panel: deep links and
      the workspace-less sidebar keep working (App Review 5.1.1(v): delete
      account stays reachable from the account menu either way)
- [x] Tests: URL open/close/section, menu opens it, page still renders,
      existing appearance/delete-account tests still pass
- [x] Phone check at 393×659 (iframe in the dev browser; Before → After
      pairs for the PR still to capture)

### Menu and settings layout (review, same branch)

- [x] Account menu: drop the Dark mode toggle (Settings → Appearance has
      Light / Dark / System); group as user · Away · Account settings,
      Documentation · Change server, Sign out
- [x] Settings list grouped: ACCOUNT (Account, Privacy) · APP (Appearance,
      Dates); `blocked` section renamed `privacy`; still opens on Appearance
- [x] Settings footer: Documentation, Privacy, Terms, Support (new tab) and
      `Wafflebase v<version>`; under the list on desktop, a bottom strip on
      a phone (one grid, no duplicate markup)
- [x] `DOCUMENTATION_URL` moved beside `SITE_PAGES` (`app/home/site-pages.ts`)
- [x] Tests: footer links + version, grouped order, privacy id, menu has no
      Dark mode

### Settings list polish (/impeccable, same branch)

- [x] Group headings were uppercase tracked kickers ("ACCOUNT", "APP"),
      against DESIGN.md's Label rule, and "ACCOUNT ▸ Account" said one
      thing twice: groups now part by a 1px rule
- [x] The list column takes a zinc tonal step + rule (reads as navigation)
- [x] One header: the title heads the list column, sharing a line box with
      the category's Section title; no full-width header bar
- [x] Rows match the app sidebar: 32px, 16px icon, 44px on coarse pointers
- [x] Footer: an aligned list with a new-tab mark, help before legal
- [x] Checked dark/light desktop and 393×659; detector clean

## Review

- `pnpm verify:fast` passes. Two unrelated flakes on the way (core
  `chat-markdown` 20ms perf bound, slides `region.test.ts` import timeout)
  and a stale local Prisma client (`prisma generate`) — none touched here.
- Browser (dev, dark): the boot splash mark and the in-app `Loader` land at
  the same coordinates (435, 255 in a 909×585 viewport); the Loader carries
  a document-clock phase; workspace and docs editor layouts unchanged with
  `#root` as a flex column.
- Not run: `verify:browser:docker` visual baselines (a loader screenshot
  baseline, if any, will need regenerating); PDF overlay checked by unit
  test only.
- Browser (dev, dark, 1279×729): the switcher row shows the 20px mark and
  the workspace name; no link in the header; "Documentation" sits above the
  user row and points at https://wafflebase.io/docs in a new tab. A long
  workspace name now truncates a few characters earlier (the mark's width).
- Settings modal (dev, dark): opens from the account menu over the page
  switches categories in place and closes on ✕ and Escape; Account and Blocked users
  load their real data. At 393×659 it fills the screen and the four
  categories fit one row. Opening first put a focus ring on the active
  category, then on the dialog frame: focus now goes to the dialog with no
  outline, and Tab lands on the active category.
- Local dev stalls on load with three or more app tabs open: each holds
  two long-lived streams (chat, notifications), and Chrome allows six
  HTTP/1.1 connections per host. Pre-existing; not caused by this branch.
