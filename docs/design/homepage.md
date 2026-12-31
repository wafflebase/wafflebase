---
title: homepage
target-version: 0.4.0
---

# Homepage Landing Page

## Summary

Public-facing landing page for Wafflebase, plus the comparison pages under
`/compare/`. The page carries one idea: **your team and its AI agents, in
the same live document, on servers you own**. It proves it with a live
in-page demo, then opens one door per audience: the hosted workspace, an AI
agent, a developer integration and a self-hosted server. Replaces the
original "login button only" page for unauthenticated visitors.

The page applies the **Butter & Maple** design system: cream-and-syrup palette,
Fraunces + Inter + JetBrains Mono typography, word-ruler backdrop motif, and
ruled ledger layouts instead of icon-tile card grids.

## Goals

- Present Wafflebase's value proposition with the locked Butter & Maple
  design language, led by people and AI agents sharing one live document.
- Showcase Sheets, Docs, and Slides via three live iframes (Spreadsheet /
  Word processor / Presentation) inside a tabbed demo card.
- Give each audience its own door: "Start a workspace", "Connect an AI
  agent" and "Self-host" in the hero, and a closing router into the docs.
- Provide developers with MCP, REST API and CLI examples in a tabbed dark
  card.
- Compare Wafflebase with the suites teams weigh it against, fairly and
  with dated sources, on pages of their own.
- Preserve the existing auth flow ("Start a workspace" → `/login`, or
  "Go to workspace" if already signed in).
- Support light/dark theme via a single sun/moon toggle in the header,
  honoring `prefers-color-scheme` on first visit.

## Non-Goals

- No SaaS pricing — Wafflebase is OSS, no seats / metering / "talk to sales".
- No fictional partner logo "social band" — would imply trust signals the
  project does not currently have.
- No star, download or user counts — they go stale, and none is a figure
  the page can keep honest.
- No blog or `/about`. The only marketing routes besides `/` are the
  comparison pages; deeper content lives under `/docs`.
- No root-relative `/docs/...` links. The docs are a separate VitePress
  site that only wafflebase.io serves beside the app, so every link into
  them is built by `docsUrl(page)` (`site-pages.ts`), which picks the English
  or Korean edition from the UI language when the link renders; pages more
  than one section links to are functions in `docs-links.ts`. Paths below are docs
  pages, written short. `__tests__/docs-links.test.ts` checks each
  `docsUrl("...")` page in the app exists in both languages
  and fails on any quoted root-relative `/docs` link.

## Design

### Visual Style — Butter & Maple

CSS custom properties in `packages/frontend/src/index.css`. Colors are hex
values from the locked design handoff. Tokens are mapped into Tailwind via
`@theme inline` (`--color-wb-*`).

```css
/* Light (:root) */
--wb-bg:         #FBF6EC;  /* cream paper background */
--wb-paper:      #FFFDF7;  /* cards, panels, sheet cells */
--wb-ink:        #2A1E12;  /* primary text */
--wb-sub:        #6B584A;  /* secondary text */
--wb-rule:       #E8DCC4;  /* borders, dividers, grid lines */
--wb-syrup:      #B8651A;  /* primary accent (CTAs, links) */
--wb-syrup-deep: #8A4A12;  /* hover, emphasis */
--wb-butter:     #F4C95D;  /* tertiary fill (chips, highlights) */
--wb-berry:      #C2484C;  /* alerts, formula ƒ glyph */
--wb-leaf:       #5A7A3A;  /* success, "engine ready" indicator */

/* Dark (.dark) — see index.css for full table */
--wb-bg:         #1C1610;
--wb-paper:      #241D14;
--wb-ink:        #FBF6EC;
/* syrup brightens to maple-amber, butter stays gold, leaf cools to olive */
```

Typography (Google Fonts, loaded via `index.html`):

| Family | Role | Tailwind utility |
|---|---|---|
| Fraunces (500/600/700) | Display headings, stat values | `font-display` |
| Inter (400/500/600/700) | Body | `font-body` |
| JetBrains Mono (400/500) | Code, file names, footer headings, template category chip | `font-code` |

Headings use `font-feature-settings: 'ss01' on, 'ss02' on` (rounded `g`,
alternate `a`) and tightened tracking (`-0.025em` h1, `-0.01em` h2).

Theme system uses the existing class-based Tailwind mechanism (`light` /
`dark` on `<html>`) via `ThemeProvider`. localStorage key
`vite-ui-theme`. Default = `prefers-color-scheme`.

### Page Sections (top to bottom)

One idea, its proof, then a door per audience. `page.tsx` composes them:

| Order | Section | Purpose |
|---|---|---|
| 1 | NavBar | Sticky header, waffle logo, nav links, theme toggle, primary CTA |
| 2 | Hero | `<h1>` headline + sub + three audience CTAs + one line of deploy facts |
| 3 | DemoSection | `id="demo"`. Sheets / Docs / Slides tab card — three tabs embed live `/shared/{token}` iframes (Docs + Slides tabs lazy-mount on first activation) with theme sync via `postMessage` |
| 4 | AgentsSection | `id="agents"`. The remote MCP connector: clients that connect, three request → document examples, how agents stay in check |
| 5 | JobsSection | `id="features"`. The suite as a ledger of six jobs, each with the editor that does it and the products it stands in for |
| 6 | ChatSection | `id="chat"`. Tabbed screenshot frame in the demo frame's shell (beside / channel / bot scenes) + a ruled list of four shipped chat specifics |
| 7 | DeveloperSection | `id="developers"`. Dark code card with MCP / REST API / CLI tabs + a ruled list of four integrations |
| 8 | OwnSection | `id="own"`. Self-host + open source callout with the facts ledger; the apps row (`id="apps"`) sits under it |
| 9 | RoutesSection | `id="start"`. "What do you want to do?" — a ruled two-by-two of docs entry points, one per audience |
| 10 | Footer | Brand block + 3 link columns + Compare column + bottom row with site pages and language picker |

The Google Workspace comparison table, the use-case cards, the
import/export matrix and the repo-map open-source card are gone. The
comparison moved to `/compare/google-workspace` (see *Comparison pages*);
format support now lives in each JobsSection row.

#### NavBar

Sticky header (`top-0 z-50`), backdrop-blur, `--wb-bg` at 80% opacity. Border-bottom
appears only after `scrollY > 8` (subtle scroll affordance). 28×28 `<WaffleLogo>` +
Fraunces "Wafflebase" wordmark. Links: Features (`/#features`) / Agents
(`/#agents`) / Templates (`/templates`) / Documentation / GitHub, repeated in
the mobile menu. Right: `<ThemeToggle>` (sun/moon icon) + primary
`<WbButton>` ("Sign in" or "Go to workspace" depending on auth).

#### Hero

Single column, centered, max-width 1040px, padded `pt-16 md:pt-28 pb-14 md:pb-20`.

- Fraunces `clamp(40, 6.4vw, 76)px` H1 in two lines: "Office for your team"
  / *"and its agents"* (Korean: "팀과" / *"에이전트를 위한 오피스"*). The
  second line is true italic 500 in syrup-deep (the italic face is loaded
  explicitly and synthesis is off); `text-balance` keeps the lines even.
  The headline says one thing, what the product is and who it is for; the
  sub carries the live document and the servers you own. (A three-line
  "Your team and its AI agents, in the same live document, on servers you
  own." shipped first and ran to five lines on a phone.)
- Sub copy 17–19px, max-width 660px: "Sheets, docs, slides and forms your
  team edits in real time, while Claude or ChatGPT works in the same file.
  Open source, so you choose where it runs."
- Three doors in a `role="group"` (`aria-label` "Get started"), one filled:
  primary "Start a workspace →" (or "Go to workspace →" if signed in), then
  ghost "Connect an AI agent" (spark icon, `/docs/agents/connect`,
  `connectAgentUrl`) and ghost "Self-host" (server icon,
  `/docs/developers/self-hosting/deploy`, `selfHostDeployUrl`). The two ghost
  doors are plain `<a href>`, since `/docs` is a separate site. On a phone
  they stack as one column of equal width (max 320px) instead of wrapping
  into pills of uneven width.
- Under the CTAs, one line of facts in sub ink: "Use it on wafflebase.io or
  on your own servers" · "Apache-2.0 on GitHub" (a link). GitHub is a fact
  here, not a fourth door.
- For a Mac visitor the line adds "Also on Mac, iPhone and iPad →", for an
  iPhone or iPad visitor "Also on iPhone and iPad →", a quiet link to
  `/#apps` (see AppsSection). Absent on Windows, Linux and Android, where it
  would nudge toward a build they cannot run, and inside the app shells
  (macOS and iOS), which get no nudge toward themselves.
- No eyebrow above the H1 and no stats row under it: both read as template
  scaffolding (DESIGN.md bans kickers outright). The figures live in the
  OwnSection's facts ledger.
- `<RulerBackdrop>` motif behind the copy (opacity 0.55 light / 0.4 dark).

Live product preview lives in the DemoSection directly below — the hero stays
focused on messaging instead of duplicating the demo.

**Share card and meta tags.** The headline is also the link preview.
`packages/frontend/index.html` sets `og:title` and `twitter:title` to
"Wafflebase — office for your team and its agents", and
`description` / `og:description` / `twitter:description` to the hero sub.
`homeMessages().pageTitle` sets the same title once the app boots. The card
image is `packages/frontend/scripts/og-image.svg` (the headline beside a
drawn sheet), rasterized to `public/og-image.png` (1200×630) by `pnpm
frontend build:og-image`; `socialCard()` in `vite.config.ts` fills in
`og:url`, `og:image` and the twitter card from `VITE_FRONTEND_URL`. Change
the headline, the SVG and the meta tags together.

#### DemoSection

`id="demo"`. Centered `<SectionHead>`: "Try it live", sub saying these are
real Wafflebase documents, the same kind a connected agent edits while the
team has them open — the hero's claim, proven in place.

Section frame: `--wb-paper` rounded card (18px), syrup-deep drop shadow.

- **Tab bar** — `Spreadsheet` / `Word processor` / `Presentation` icon + label
  tabs, shortened to `Sheet` / `Doc` / `Slides` below `sm` so a phone-width
  bar stays one line tall. Active tab gets butter-tinted `--wb-paper` bg +
  `--wb-syrup` 2px bottom border; inactive uses `--wb-sub` text. Default
  active tab is `sheet`.
- **Sheet tab** — live iframe `/shared/{VITE_DEMO_SHARED_TOKEN}` (default
  `bed3dbe8-…`). Loaded eagerly on mount.
- **Doc tab** — live iframe `/shared/{VITE_DEMO_DOC_SHARED_TOKEN}` (default
  `08fe575d-…`). Mounted lazily on first activation.
- **Slides tab** — live iframe `/shared/{VITE_DEMO_SLIDES_SHARED_TOKEN}`
  (default `bf4e92f1-…`). Mounted lazily on first activation so the
  initial pageload only fetches the sheet demo. Once mounted, all
  iframes stay alive across tab switches via `display` toggling — no
  reloads.
- **Theme sync** — all three iframes receive `{ type: 'theme-change', theme }`
  via `postMessage` whenever the homepage theme changes; the shared
  `ThemeProvider` inside the iframe applies the change without reload.
- **Footer** — tab-aware mono hint text on the left, `wafflebase@${__APP_VERSION__}`
  on the right (Vite injects the version from the root package.json at build
  time) (Slides hint: "Tip: arrow keys navigate. ⌘/Ctrl+Enter presents.").
- **Copy to my workspace** — once the demo documents are known to resolve,
  a link to `/demo/copy?token=<active tab's token>` gives the visitor an
  editable copy after sign-in (see [onboarding.md](onboarding.md)).

#### Daily reset

> **Needs Yorkie ≥ 0.7.28.** Before it, `RestoreRevision` failed on every
> real wafflebase document with `[invalid_argument] unsupported element`:
> Yorkie's YSON parser read any plain object with a string `type` field
> (`{type: "sheet"}` tab meta, slides elements) as a typed value
> (yorkie#2364, fixed in yorkie#2365). A MongoDB deployment that once ran
> yorkie#1582 may also still hold its unique index
> `revisions.doc_id_1_project_id_1_label_1`, which yorkie#1587 removed from
> the code but MongoDB keeps: while it exists a document can hold one
> revision per label, so the second "Before restore" safety revision fails
> with `E11000` and the restore never runs. Drop it by hand.

The three demo panes are **editor** share links to real documents, so every
visitor edits the same copy. `packages/backend/src/demo-reset/` puts them back
once a day:

- The good state is a revision — the history panel's "Name current version"
  — **pinned by id** in `WAFFLEBASE_DEMO_RESET_TARGETS` as
  `<shareToken>:<revisionId>` pairs (tokens = the `VITE_DEMO_*_SHARED_TOKEN`
  values).
- Pinned, never looked up by label: `CreateRevision` is not gated by the
  Yorkie auth webhook (see [revision-history.md](revision-history.md)), and
  these are editor links, so any visitor can name a revision `demo-golden`.
  A "newest with the label" rule would restore their content every day.
- Setup: list a token without `:<revisionId>`. It is never restored; at boot
  its newest revisions labelled `WAFFLEBASE_DEMO_RESET_LABEL` (default
  `demo-golden`) are logged with id and creation time. The operator matches
  the time against when they named it, pins the id, and redeploys. Changing
  the example is the same loop.
- Each token resolves through `ShareLinkService.findByToken`, so a revoked
  link or a trashed document simply fails that one reset.
- One in-process `setTimeout`, re-armed after every run, fires at
  `WAFFLEBASE_DEMO_RESET_HOUR_UTC` (default 15 = 00:00 KST). No scheduler
  dependency and no public endpoint. A restart re-arms instead of resetting,
  so a deploy never wipes a demo mid-day. Production runs one replica; with
  more, each restores the same revision to the same result.
- The restore attaches with the document-scoped service token and calls
  `RestoreRevision` through `YorkieService.withRevisions`, which never loads
  the document: every reset adds a full rewrite to its history, and replaying
  that through the SDK blocked the backend for seconds a night. Connected
  visitors see the content swap live. One document failing never stops the
  others.
- Measured on a local Yorkie server, a restore reaches an up-to-date client
  as an ordinary `remote-change`, even after 600 changes of graffiti. A
  client that has fallen past the server's snapshot threshold gets a
  `snapshot` event instead, so the sheet, docs and slides stores (and the
  sheet view and pivot hook that subscribe on their own) treat `snapshot`
  like `remote-change`, as board and notes already did. And because the
  restore can remove a tab a visitor added and is viewing, the owner
  spreadsheet editor re-picks its tab on every root change
  (`resolveActiveTabId`), as the share route already did.

#### AgentsSection

`id="agents"`, directly after the demo. Centered `<SectionHead>`: "Ask an AI
agent for the finished document", sub saying Claude, ChatGPT or another
agent connects to one workspace and builds docs, sheets, slides and forms
in the documents the team has open.

- **Works with** — a row of client names as pills: Claude, ChatGPT, Claude
  Code, Cursor, then a quiet "any MCP client". Names, not logos (no
  third-party marks ship); each opens `/docs/agents/connect`.
- **Examples** — three paper cards, one per editor the MCP tools can finish:
  a request in quotes ("Draft a project plan from my meeting notes", "Build
  a budget sheet from this CSV with a chart", "Turn this doc into a 6-slide
  deck") over the document it comes back as.
- **How agents stay in check** — a ruled one-row list of three: sees only
  what you can (acts as you, in one workspace, read-only unless allowed);
  works where you can watch (edits arrive live and merge; Claude and
  ChatGPT confirm before delete, overwrite or send); labeled and reversible
  ("By you via Claude" in version history).
- CTAs: primary "Add to Claude" to the live Claude directory listing
  (`claude.ai/directory/wafflebase`), ghost "See what agents can do →" to
  `/docs/agents/`. Only what ships: ChatGPT's listing is in review, so it
  gets no direct link.

#### JobsSection

`id="features"` (the id the nav and footer link to). Centered
`<SectionHead>`: "From the first number to the final deck", sub naming six
editors that share sharing links, comments and version history.

A ruled ledger, one row per job, each row a link into that editor's docs:
the verb in Fraunces in the margin, the editor and one line of what it
does, and "Replaces" with the products it stands in for. From `md` up the
row is a four-column grid (`160px / 1fr / 200px / arrow`); below, it
stacks. Product names live in `JOBS` in the component, not in the message
tables, since they read the same in every language.

| Verb | Editor | Replaces | Docs |
|---|---|---|---|
| Model | Sheets | Excel, Google Sheets | `/docs/sheets/` |
| Write | Docs | Word, Google Docs | `/docs/docs-editor/` |
| Present | Slides | PowerPoint, Google Slides | `/docs/slides/` |
| Collect | Forms | Google Forms, Typeform | `/docs/forms/` |
| Discuss | Chat | Slack | `/docs/collaborate/chat-and-documents` |
| Sketch | Notes and boards | Miro | `/docs/board/` |

Each description carries the format support the old InteropSection showed
(Sheets opens XLSX, CSV, JSON and Parquet and exports XLSX or CSV; Docs opens
DOCX and exports DOCX, HWPX or PDF; Slides opens PPTX and exports PPTX or PDF; boards import Miro).
Under the ledger, "Start any of them from a template →" links `/templates`.

#### ChatSection

`id="chat"`, after JobsSection. Centered `<SectionHead>`: "Talk about the
work where the work is", sub saying a message can point at a cell range, a
paragraph or a slide and opens the document there with the conversation
beside it.

- **Frame** — the DemoSection's frame reused (same `--wb-paper` 18px panel,
  tinted tab bar, syrup-deep shadow) so the two read as one family, but it
  holds screenshots (see *Screenshot media*), not a live app.
- **Tabs** — `Beside the document` / `In the channel` / `With a bot`,
  shortened to `Document` / `Channel` / `Bot` below `sm`. A WAI-ARIA tablist:
  roving `tabIndex`, Arrow/Home/End keys, each panel a `<figure
  role="tabpanel">` holding a `<Shot>` with descriptive alt text and a
  one-sentence `<figcaption>` (send a range to a channel; a document card
  naming the range or slide it points to; mention a bot and a Claude Code
  session answers as the bot). Default scene is `beside`.
- **Shipped specifics** — a ruled two-column list, four rows, each a plain
  `<a href>` into the docs site: Channels, threads and mentions
  (`/docs/collaborate/chat`); Files become documents (`…/chat#share-a-file`);
  See where a document is discussed (`…/chat-and-documents#…`); Jump
  anywhere, search every conversation (`…/chat-catch-up#search-messages`).
  Only shipped behavior is listed.

#### DeveloperSection

`id="developers"`. Centered `<SectionHead>`: "Build on the same live
documents", sub naming the MCP server, REST API, CLI and webhooks as ways a
script, a bot or an agent works alongside people.

Single `--wb-ink` dark card with three tabs: **MCP** (default; `claude mcp
add --transport http` against `api.wafflebase.io/mcp`, then the self-hosted
`/mcp` form), **REST API** and **CLI**. Tab header uses
`color-mix(--wb-ink 90% × --wb-syrup-deep)`. Active tab: butter color +
butter underline. Token color palette inside code blocks:

- `comment` → muted italic (`--wb-paper` 38%)
- `string` → `--wb-butter`
- `cmd` / `method` → `--wb-berry` bold
- `flag` → `--wb-leaf`
- `prompt` (`$`) → muted (`--wb-paper` 55%)
- `text` → default (`--wb-paper` 90%)

The footer link follows the active tab: "Read the MCP server guide →"
(`/docs/developers/mcp`), "View full API documentation →" or "View CLI
documentation →".

Under the card, a ruled two-column list of four integrations: "Remote MCP
server" (`/docs/developers/mcp`), "Bots in chat" (`/docs/developers/bots`),
"Outbound webhooks" (`/docs/developers/webhooks`) and "Docs an agent can
read" (`wafflebase.io/docs/llms.txt`; see [docs-site.md](docs-site.md)).
Only what ships: there is no chat API, so nothing here promises one.

#### OwnSection

`id="own"`. One `--wb-paper` rounded card (24px, large soft shadow), copy
on the left and the facts ledger on the right from `md` up:

- Left-aligned `<SectionHead>`: "Yours to run, read and change", sub saying
  you can use wafflebase.io or run the whole stack — every editor, the
  backend and the MCP server agents connect to — from one public repository.
- Actions: primary "Read the self-host guide" (`selfHostDeployUrl`), ghost
  "★ Star on GitHub", and a quiet "Contribute →" text link. One column of
  equal pills on a phone, as in the hero.
- **Facts ledger** — a ruled two-by-two `<dl>` (`aria-label` "Wafflebase by
  the numbers"), Fraunces values over sub-ink labels:

  | Value | Label |
  |---|---|
  | 440+ | spreadsheet functions |
  | 6 | editors in one workspace |
  | 45+ | tools your AI agents can call |
  | 23 | built-in slide themes |

  A line under the grid says "Apache-2.0 licensed, the whole stack": the
  license is a fact, not a figure, so it stays out of the numbers.
  Only figures that are true of the code today; the values are constants in
  `FACTS` in `own-section.tsx`. When the function catalog, the editor count,
  the MCP tool catalog (`scripts/test/docs-mcp-tools.test.mjs` fails if it
  drops below the stated count) or `BUILT_IN_THEMES` in
  `packages/slides/src/themes/index.ts` changes, update them. Never add star
  or user counts. The ledger sits here, not under the hero, where a row of
  figures would read as a stat strip.

The apps row renders inside this section, below the card.

#### AppsSection

`id="apps"` (`#desktop` aliased), now a compact region inside OwnSection
rather than a section of its own: an `<h3>` "On your Mac, iPhone and iPad"
with the sub "The apps open wafflebase.io or your team's own server." on
the same baseline, then three ruled rows side by side from `md` up
(`1fr / 1.3fr / 0.7fr`), stacked below. It has no device screenshots: the
iPad and iPhone shots (`deviceShots`) and their WebP files were removed.

It replaced the macOS-only DesktopSection (`id="desktop"`); links to
`/#desktop` are already out in the world, so `hash-scroll.ts` keeps a
`HASH_ALIASES` map (`desktop` → `apps`) and `scrollToHashTarget()` lands
them here. The desktop app ([desktop-app.md](desktop-app.md)) ships with
every server release, so the Mac link is GitHub's
`releases/latest/download/<asset>` redirect to the universal macOS disk
image, the name `scripts/test/desktop-release.test.mjs` pins. The links and
the platform choice live in `desktop-download.ts`.

- **iPhone and iPad** — "iOS 16.4 or later", "Sign in with GitHub or
  Apple", and Apple's official "Download on the App Store" badge
  (`src/assets/home/app-store-badge.svg`), used unmodified at its 40px
  on-screen minimum per Apple's marketing guidelines, so it is never
  restyled into a syrup button. `APP_STORE_URL` is region-neutral
  (`apps.apple.com/app/id…`, no `/us/`): Apple redirects it to the
  visitor's own storefront. One universal app for iPhone and iPad.
- **macOS** — "Apple silicon and Intel", the asset filename
  `Wafflebase_universal.dmg` in mono (the real file a visitor will see in
  Downloads), and a `<WbButton>` "Download for macOS". The Mac stays on the
  notarized `.dmg`: the iOS app's availability on Apple silicon Macs was
  turned off on 2026-12-10 ([desktop-app.md](desktop-app.md) §7), so the
  App Store row says iPhone and iPad only.
- **Windows and Linux** — "Coming later". The Windows build is not
  Authenticode-signed, so the release neither ships nor links it
  ([desktop-app.md](desktop-app.md) §7); its download returns with that
  build.

Below the rows, two guide links: "Mac install notes →" to
`/docs/start/desktop` and "iPhone and iPad guide →" to `/docs/start/ios`
(`iosGuideUrl`). The visitor's own platform's guide comes first in syrup
and the other stays quiet in sub ink — iPhone/iPad first on a phone, Mac
first elsewhere — ordered in the DOM so tab order matches.

- `detectDesktopPlatform()` returns `mac | windows | ios | android | other`:
  an iPhone/iPad/iPod UA is `ios`; a mobile client hint, `Android` or
  `Mobile` in the UA is `android` (any phone or tablet without an app);
  otherwise client hints (`navigator.userAgentData.platform`), then
  `navigator.platform`, then the UA pick `mac` or `windows`. iPadOS reports
  `MacIntel` and is told apart by `maxTouchPoints > 1` (no Mac has a touch
  screen), so it reads as `ios`. Windows stays its own answer so it is ready
  when that build ships.
- The filled action follows the visitor's platform: the `.dmg` button is
  primary on a Mac and ghost elsewhere on a desktop (never hidden, since a
  Windows user may be fetching it for a Mac); on `ios` or `android` the Mac
  row shows "Download it on a Mac" instead of a button, so a phone or tablet
  is never handed a disk image. For `ios` the App Store badge is the action.
  An `android` visitor alone gets one extra line above the rows: "There is
  no app for this phone yet. Wafflebase works in its browser."
- Every link is a plain `<a href>`: the downloads and the App Store are
  external and `/docs` is a separate VitePress site, which a router `Link`
  would route into the SPA.
- **Hidden inside any app shell.** The Tauri shell, macOS and iOS alike,
  renders this page when signed out, and offering the app to someone already
  in it is noise. The region, the hero link and the footer's "Apps" entry
  all go through `offerDesktopDownload()` (`desktop-download.ts`), which
  checks `isDesktopShell()` (the shell's `__WAFFLEBASE_DESKTOP__` marker).
- **Hidden until a release carries the app.** `releases/latest/download/…`
  answers 404 before the first release with desktop assets, and the frontend
  deploys from main on merge. So `offerDesktopDownload()` also requires this
  build's version (`__APP_VERSION__`, the root package version) to be at or
  past `FIRST_DESKTOP_RELEASE` (0.6.19): merging early shows nothing, and the
  entry appears with the release that publishes the assets. What is left is
  the time between the version bump landing on main and that release being
  published (the release procedure publishes right after the bump), plus
  the release's own desktop run, about half an hour. The docs guide tells a
  reader who hits a Not Found what it means.

#### RoutesSection

`id="start"`, the page's last word before the footer. Centered
`<SectionHead>`: "What do you want to do?", sub "Pick the path that fits.
Each one starts in the docs." Then a ruled two-by-two, each cell a plain
`<a href>` with a Fraunces goal, one line, and a syrup link label:

| Goal | Docs |
|---|---|
| Edit with my team | `/docs/start/getting-started` |
| Connect my AI agent | `/docs/agents/` |
| Build an integration | `/docs/developers/` |
| Run my own server | `/docs/developers/self-hosting/` |

The four routes match the docs site's audience groups (Use Wafflebase /
Work with AI / Build / Self-host; see [docs-site.md](docs-site.md)).

#### Footer

`--wb-bg` background with rule top border. Brand block (WaffleLogo +
Fraunces wordmark + tagline: "Self-hosted collaborative spreadsheets,
documents, presentations, notes, and boards, with team chat, real-time
editing and a REST API for automation.") + sitemap columns:

- **Product** — Features (`/#features`), Apps (`/#apps`), Chat
  (`/docs/collaborate/chat`), Documentation, REST API, CLI. "Apps" is
  dropped inside the app shells and before the first desktop release (same
  `offerDesktopDownload()` gate as the region).
- **Community** — GitHub, Issues, Discord. **Project** — License
  (Apache-2.0), Changelog, Contributing.
- **Compare** — one router `Link` per competitor (plain product names) plus
  "All comparisons" (`/compare/`).

Bottom bar: copyright, the site pages (`SITE_PAGES`), and the language
picker.

### Comparison pages

Fair, dated comparisons with the suites teams most often weigh Wafflebase
against. They replaced the homepage's WhySection table, which compared
against Google Workspace only and could not say where the other product is
stronger.

**Routes.** Registered in `App.tsx` as lazy routes, wrapped in
`<MarketingPage>` (the same nav and footer as `/`):

| Route | Component | Page |
|---|---|---|
| `/compare` (`/compare/`) | `compare-index-page.tsx`, rendered by `compare-page.tsx` when there is no slug, so both routes share one lazy chunk | Ruled ledger rows, one per competitor, each with its page's framing sentence |
| `/compare/google-workspace` | `compare-page.tsx` | Wafflebase or Google Workspace? |
| `/compare/onlyoffice` | `compare-page.tsx` | Wafflebase or ONLYOFFICE? |
| `/compare/notion` | `compare-page.tsx` | Wafflebase or Notion? |

An unknown slug renders the site's ordinary `NotFoundPage`. Links use the
trailing-slash index (`/compare/`), because GitHub Pages redirects
`/compare` to `/compare/`.

**Files** (`packages/frontend/src/app/home/compare/`):

- `pages.ts` — the page list as plain data with no imports: slug, product
  name, and the English `<title>` and meta description per page. Read by
  both the app (routes, footer, index) and the build plugin.
- `compare-data.ts` — the tables as data: `WAFFLEBASE_VERDICTS` (the same
  on every page), and per competitor the row groups (Hosting and license;
  Editors and files; Working together; AI agents and developers; Apps and
  the rest of the suite), each row's verdict (`yes | no | partial | info`),
  and the `sources` list of labeled URLs.
- `compare.messages.ts` — all copy, keyed by the same row ids so a verdict
  and its note cannot drift apart between languages: row labels,
  Wafflebase's note per row, and per page the framing sub, "Pick Wafflebase
  if" / "Pick {name} if" points, and the competitor's note per row.
- `compare-parts.tsx` — the shared header (question as title, framing
  sentence, "Last checked" date over the `<RulerBackdrop>`, no eyebrow),
  section heading and verdict cell.

**Page layout.** Header → two "Pick … if" panels side by side (the
reader came with a decision, so it leads; ours is butter-tinted with check
marks, theirs plain with arrows) → "Side by side" table → CTA card ("Start
a workspace" / "Self-host it") → other comparisons and the numbered source
list. The table is one semantic `<table>` at every width: a three-column
ledger from `md` up; below, each row restacks as a block with inline
product labels, so a 393px phone never scrolls sideways.

**Fairness rules.**

- A row appears on a competitor's page only when its claim was verified on
  that competitor's own website or documentation. Anything that could not
  be verified is left out, not marked "No".
- Every competitor note restates what that product's own site said, and
  each page lists those pages as its sources.
- Each page names where the other product is stronger: the "Pick {name}
  if" panel is written as honestly as ours, including Wafflebase's own gaps
  (pre-1.0, no offline editing, no charts in XLSX export), and Wafflebase's own "no"
  and "partial" verdicts stay in the table.
- Competitor names come only from `pages.ts`; no string in the messages is
  a bare brand name, and no third-party logos ship.
- The source page invites corrections: "Spotted something out of date?
  Open an issue on GitHub."

**"Last checked" dating.** Every page shows "Last checked: December 2026"
(`<time dateTime="2026-12">`), the source list is headed "Sources, checked
December 2026", and the meta descriptions in `pages.ts` say the same. The
date is the month the claims were last verified against the sources, not
the month the page was edited. Re-check a page's sources before changing
the date, and change every place it appears (`compare.messages.ts` in each
language, `compare-parts.tsx`'s `dateTime`, `pages.ts`, and the comment on
`sources` in `compare-data.ts`) together.

**Serving.** The frontend is an SPA on GitHub Pages, which answers an
unknown path with `404.html`; that bounces a person into the app fine but
gives a crawler or a link preview a 404. So `comparePages()` in
`packages/frontend/compare-pages/plugin.ts` (registered in
`vite.config.ts`, build only) copies the built `index.html` to
`compare/index.html` and `compare/<slug>.html` in `writeBundle`. Each copy
gets its page's `<title>`, `description`, `og:`/`twitter:` title and
description, and, when `VITE_FRONTEND_URL` is set, `og:url` and a canonical
link. The body and scripts are unchanged, so the same app boots and its
router renders the page, and a plain GET answers 200. `withPageHead()`
throws when `index.html` lacks a tag it rewrites, so renaming a meta tag
fails the build instead of shipping a comparison page with the homepage's
title. A self-hosted server with an SPA fallback serves `index.html` for
these paths and gets the same page, minus the per-page head.

### Screenshot media

ChatSection carries the page's only raster media; everything else is live
iframes, SVG or type. (The AppsSection's iPad and iPhone screenshots were
removed with its device mockup.)

- **Files** — `packages/frontend/src/assets/home/`: each chat scene in light
  and dark, each at 1x and 2x as WebP (`chat-{beside,channel,bot}-{light,dark}-
  {1280,2560}.webp`). Vite hashes the imports, so a re-captured file busts
  the cache on its own.
- **Manifest** — `shots.ts` exports `chatShots` (keyed by `ChatScene`), each
  a `Shot` of `{ light, dark, width, height }`: two `srcset` strings plus the
  1x pixel size.
- **`<Shot>`** (`primitives/shot.tsx`) — picks the light or dark `srcset`
  from `useTheme().resolvedTheme`, not `prefers-color-scheme`, so the nav's
  theme toggle swaps the picture with the page. Renders `width`/`height`
  from the manifest with `w-full h-auto`, so the box keeps its aspect ratio
  before the file arrives and nothing below shifts; `loading="lazy"`,
  `decoding="async"`, the 1x entry as the fallback `src`, and a caller-given
  `sizes` and `alt`.
- **Capture** — chat scenes with `packages/frontend/scripts/capture-before-after.mjs`
  (`--scale 2`, `--theme light|dark`) against a seeded **scratch** database,
  never the dev one. The seed contents and settings are in the task record
  `20261210-homepage-chat-ios-todo.md` (under `docs/tasks/`).
- **Keep the manifest in sync** — when a capture is redone at another size,
  update that shot's `width`/`height` in `shots.ts`. They are the reserved
  box: a stale pair stretches the image or shifts the layout on load.

### Theme System

| Concern | Implementation |
|---|---|
| Toggle UI | `<ThemeToggle>` icon button in NavBar (sun/moon, lucide) |
| Storage | `localStorage["vite-ui-theme"]` (existing key) |
| Default | `prefers-color-scheme` |
| Mechanism | `light`/`dark` class on `<html>`, applied by `ThemeProvider` |
| Iframe sync | NavBar toggle dispatches via `setTheme()`; DemoSection forwards `{ type: 'theme-change', theme }` to the live iframe via `postMessage`, avoiding reload |

### Routing

`/` resolves through `<HomeOrRedirect>`:

- Unauthenticated → render `<HomePage>`.
- Authenticated at `/` → redirect to default workspace.
- Authenticated at `/#<section>` → render `<HomePage>` with "Go to
  workspace". The nav and footer link sections from `/templates` and
  `/compare`, and someone following one is reading the site, not opening
  the app.

Two things used to move the page off the section it had scrolled to. The
demo's sheet takes focus as it loads, so the grid focuses its cell input with
`preventScroll`; and on a server without the demo documents the demo section
collapses, after which `DemoSection` scrolls to the section again.

`/login` route is unchanged.

`/compare` and `/compare/:slug` are public routes outside `PrivateRoute`,
like `/templates` (see *Comparison pages*).

### Accessibility

- All decorative SVGs (waffle logo, ruler backdrop, CTA icons) are marked
  `aria-hidden="true"`.
- Every section is a landmark labelled by its heading (`aria-labelledby`);
  nav and footer sit beside `<main>`, not inside it.
- Every screenshot carries alt text describing what it shows; the App Store
  badge's alt is "Download on the App Store".
- The ChatSection and DeveloperSection tabs are WAI-ARIA tablists (roving
  focus, Arrow/Home/End).
- The facts ledger is a `<dl>`; the comparison table is a real `<table>`
  with `scope`d row, column and group headers at every width.
- Theme toggle has dynamic `aria-label` ("Switch to light/dark mode").
- All copy meets WCAG AA contrast on Butter & Maple in both light and dark
  themes.
- Each demo iframe has a descriptive title ("Wafflebase live demo
  spreadsheet" / "document" / "presentation").

### File Structure

```text
packages/frontend/src/app/home/
├── page.tsx                                 # Composes all sections
├── nav-bar.tsx
├── hero-section.tsx                         # Headline + three audience CTAs
├── demo-section.tsx
├── agents-section.tsx                       # MCP connector: clients, examples, guardrails
├── jobs-section.tsx                         # Six-job ledger (id="features")
├── chat-section.tsx                         # Chat screenshots + shipped specifics
├── developer-section.tsx                    # MCP / REST / CLI code card + integrations
├── own-section.tsx                          # Self-host + facts ledger; hosts the apps row
├── apps-section.tsx                         # App Store / .dmg / coming-later rows
├── routes-section.tsx                       # Docs router, one route per audience
├── footer.tsx                               # Incl. the Compare column
├── messages.ts                              # Chrome, hero, demo, apps copy (en/ko)
├── sections.messages.ts                     # Content sections' copy (en/ko)
├── marketing-page.tsx                       # Nav + footer shell for public routes
├── desktop-download.ts                      # Download URLs, platform detection, shell/version gate
├── hash-scroll.ts                           # In-page hash scroll + #desktop → #apps alias
├── compare/
│   ├── pages.ts                             # Page list + English head tags (app and build)
│   ├── compare-data.ts                      # Verdicts, row groups, sources
│   ├── compare.messages.ts                  # Comparison copy (en/ko)
│   ├── compare-parts.tsx                    # Header with "Last checked", verdict cell
│   ├── compare-index-page.tsx               # /compare/
│   └── compare-page.tsx                     # /compare/:slug
└── primitives/                          # the logo is src/components/waffle-logo.tsx
    ├── brand-notice.tsx                     # One-message body (404, dead links)
    ├── ruler-backdrop.tsx                   # Hero word-ruler motif
    ├── shot.tsx                             # Theme-aware screenshot <img>
    ├── theme-toggle.tsx                     # Sun/moon icon button
    ├── wb-button.tsx                        # Pill-shape primary/ghost buttons
    └── section-head.tsx                     # h2 + sub (center/left), no kicker

packages/frontend/compare-pages/plugin.ts    # Build: a 200 HTML entry per comparison page
packages/frontend/scripts/og-image.svg       # Share card source → public/og-image.png

packages/frontend/src/assets/home/
├── shots.ts                                 # Chat screenshot manifest (srcsets + 1x size)
├── app-store-badge.svg                      # Apple's official badge, unmodified
└── chat-*-{light,dark}-<width>.webp         # 1x/2x WebP screenshots
```

### Dependencies

No new dependencies. Builds on existing TailwindCSS v4, Radix UI, lucide-react,
and the existing `ThemeProvider`.

## Risks and Mitigation

| Risk | Mitigation |
|---|---|
| Google Fonts blocked by network policy | `display=swap` + system serif/sans/mono fallbacks declared in the `--font-*` tokens |
| Iframe blocked by X-Frame-Options / CSP | Same-origin iframe; on iframe `error`, `<DemoFrame>` swaps to an inline message ("Demo unavailable. Try refreshing the page.") instead of a static screenshot, keeping the surface text-only |
| Iframe loads slowly on first visit | `loading="lazy"`, skeleton placeholder while loading |
| Shared demo token expires or data changes | Dedicated demo documents behind editor share links, so visitors' edits accumulate; the backend's `DemoResetService` restores each to an operator-pinned revision once a day (see *Daily reset*) |
