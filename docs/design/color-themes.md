---
title: color-themes
target-version: 0.6.22
---

# Color Themes

## Summary

Today the app has one look in two modes (light, dark, or follow the system).
This adds **13 color themes** that a user picks independently of the mode,
the way Slack separates "Appearance" from "Theme". A theme gives the app
personality by coloring the **sidebar only**; everything else — editor
chrome, the syrup accent, and every Canvas engine — keeps following plain
light/dark.

Why: personality. Users should be able to make their workspace feel like
theirs. It is not an accessibility feature (see Non-Goals).

### Goals

- A user chooses a **mode** (Light / Dark / System, as today) and,
  separately, a **theme** from 13. Every theme works in both modes, so a
  dark-mode user can pick any of the 13 and System mode keeps working.
- A theme recolors the sidebar surface: background, text, hover, active
  item, border and the sidebar focus ring.
- Every theme, in both modes, passes the same WCAG checks the default
  tokens pass today (AA text, 3:1 graphics), asserted in tests.
- The default theme (**Maple**) is today's neutral sidebar, byte-for-byte:
  a user who never opens the picker sees no change.

### Non-Goals

- Recoloring the primary button, focus ring, `selected` wash outside the
  sidebar, links, charts, document-type hues, or anything inside a Canvas
  editor. Syrup stays the one accent (DESIGN.md, One Accent Rule). The
  engines hard-code syrup from `palette.ts`; that stays untouched.
- Changing `resolvedTheme` / `ThemeMode` (`'light' | 'dark'`). The 51
  `resolvedTheme` consumers and every engine's `ThemeMode` are unchanged.
- Brand surfaces (homepage, sign-in, template gallery) and the docs site.
- Accessibility themes (color-vision-deficiency, high contrast). Worth doing,
  but they recolor status and accent, which this design deliberately does
  not touch.
- Custom themes (user-entered hex), per-workspace themes, server-side
  persistence of the choice.

### Anti-goals

- A theme that makes any sidebar text, icon or the active item fail
  contrast in either mode.
- Two accents on one screen: a theme must never put a competing color on a
  button or focus ring next to a syrup cell frame.
- Any change for users who never pick a theme.

## Approaches considered

1. **Theme bound to a mode** (each theme is light *or* dark, picking a theme
   picks the mode). 13 token sets. Rejected: loses System mode, and a
   dark-mode user only gets the dark half of the list.
2. **Mode and theme independent** (chosen). Each theme ships a light and a
   dark variant: 13 × 2 sets, mostly derived from one hue. Matches Slack,
   keeps System, every user gets all 13.

And for *how far* a theme reaches:

- **Sidebar only** (chosen) — strongest personality per unit of risk, keeps
  the one accent, no engine work.
- Sidebar + primary/ring — puts a green button beside an orange cell frame.
- Everything incl. Canvas selection — needs an accent channel into four
  engines; beyond "chrome only".

## Proposal Details

### The 13 themes

Named from the Butter & Maple breakfast world so the set reads as one
family. Slack's set is the benchmark for spread (one classic neutral, then
a ring of distinct hues plus a gray and a near-black). Hues are proposals;
exact values are tuned in implementation against the contrast tests and a
rendered review.

| # | Name | Hue family | Slack analogue |
|---|------|-----------|----------------|
| 1 | Maple (default) | today's neutral zinc | Gray / default |
| 2 | Plum | aubergine purple | Aubergine |
| 3 | Blueberry | deep blue | Mood Indigo |
| 4 | Lagoon | teal-cyan | Lagoon |
| 5 | Matcha | green | Jade |
| 6 | Mint | pale green-teal | — |
| 7 | Honey | warm yellow-amber | Banana |
| 8 | Cinnamon | rust orange | Clementine |
| 9 | Strawberry | rose red | Barbra |
| 10 | Lavender | soft violet | — |
| 11 | Espresso | dark brown | — |
| 12 | Earl Grey | cool slate | Gray |
| 13 | Midnight | near-black navy | — |

### Sidebar style (my call)

Non-default themes paint the sidebar as a **solid, saturated fill in both
modes**, like Slack: a deep tone of the hue with light text. In dark mode
the fill is darker and less saturated so it sits beside the zinc canvas
without glowing. Pale tints were considered and rejected: on a white app a
tinted sidebar barely registers, which defeats the purpose.

Light-hue themes (Honey, Mint, Lavender) may need a *light* fill with dark
text instead to keep their character; that per-theme call is left to the
implementer, bounded by the contrast tests.

### The frame (decided)

Pages that use the `inset` sidebar variant (docs, slides, notes, board,
file detail, the document list) paint the sidebar wrapper with
`bg-sidebar`, which shows as an 8px gutter above, right of and below the
content pane (`sidebar.tsx`, `has-data-[variant=inset]:bg-sidebar`). A
theme therefore frames the whole window, Slack-style: the themed rail and
gutter wrap a rounded light/dark content pane. No extra frame token.

### Tokens

- `packages/core/src/tokens/themes.ts` (new): `colorThemes` — an ordered
  list of `{ id, label, light: SidebarTokens, dark: SidebarTokens }`, where
  `SidebarTokens` is the sidebar subset below. `maple` is built by reading
  `semantic.light`/`semantic.dark`, so the default cannot drift. Exported
  from `@wafflebase/core/tokens`.
- Per theme the overridable tokens are the existing eight sidebar tokens
  (`sidebar`, `sidebarForeground`, `sidebarPrimary`,
  `sidebarPrimaryForeground`, `sidebarAccent`, `sidebarAccentForeground`,
  `sidebarBorder`, `sidebarRing`) **plus three new ones**:
  - `sidebarHover` — today the menu button hovers with the app's `bg-muted`
    (zinc), which is wrong on a colored fill. Maple's value equals `muted`.
  - `sidebarMark` — the waffle mark's color inside the sidebar (the
    `.wordmark` text keeps `sidebarForeground`, as today).
    Maple's value is today's `--wb-syrup` for the mode (syrup / syrup
    bright). Themes use syrup where it clears 3:1 on the fill, otherwise
    `sidebarForeground`.
  - `sidebarMutedForeground` — secondary text in the sidebar. Today only
    `nav-user.tsx` uses `text-muted-foreground` inside the sidebar (group
    labels already use `text-sidebar-foreground/70`). Maple's value equals
    `mutedForeground`.
- `build-css.ts` emits, after `:root` and `.dark`, one block per non-default
  theme per mode:
  `[data-color-theme="plum"] { … }` and
  `.dark[data-color-theme="plum"] { … }` (attribute and class both on
  `<html>`). Maple emits nothing extra.

### What stays syrup and butter (my call)

The sidebar's *interaction* signals keep the brand accent in every theme:
the active item is the butter `selected` wash with butter/syrup-deep text
(composited over the theme fill), `sidebarPrimary` and `sidebarRing` stay
syrup (bright syrup on dark fills). A theme changes the fill, text, hover
and border only. This keeps the One Accent Rule true across the sidebar
edge — the sidebar's focus ring matches the editor's — and Slack does the
same (its active-item highlight is a separate, constant color). Where
butter on a given fill misses contrast, the active text may step to
`sidebarForeground` with the butter wash kept as the fill.

### Contrast checks

Extend `contrast.test.ts` to loop over every theme × mode:

- `sidebarForeground` on `sidebar` ≥ 4.5:1.
- `sidebarMutedForeground` on `sidebar` and on `sidebarHover` ≥ 4.5:1 —
  except Maple light, which is today's zinc `mutedForeground` on `muted`
  (4.39:1) and is pinned there rather than changed, since Maple must not
  move.
- `sidebarAccentForeground` on `sidebarAccent` composited over `sidebar`
  ≥ 4.5:1. `contrastRatio` parses only hex and oklch today, so add an
  `rgba`-over-opaque compositing helper in `contrast.ts`.
- `sidebarPrimaryForeground` on `sidebarPrimary` ≥ 4.5:1.
- `sidebarRing` on `sidebar` ≥ 3:1.
- The sidebar mark (`--wb-syrup`) on `sidebar` ≥ 3:1 — or, where a
  hue makes that impossible, the mark takes `sidebarForeground` inside a
  themed sidebar (one-color mark rule allows it).

### Frontend

- `components/theme-provider.tsx`: add `colorTheme` + `setColorTheme`
  alongside the existing `theme`. Stored in `localStorage` under a new key
  (`wb-color-theme`; mode stays under the existing `vite-ui-theme`), read with the same try/catch and validated against
  the known ids (an unknown value falls back to `maple`, exactly as the
  existing mode reader does). Applied as `data-color-theme` on
  `document.documentElement`; Maple removes the attribute. Not written from
  inside an iframe, same as mode.
- No pre-render theme step exists today: `.dark` is added in a
  `useEffect`, so mode already flashes on load. Add a small inline script
  to `index.html` that applies **both** the stored mode class and the
  stored `data-color-theme` before first paint, with the same validation
  and try/catch as the provider (my call — a colored sidebar flashing from
  zinc is far more visible than today's flash, and fixing only half would
  still flash the dark variant). The provider effect stays the source of
  truth afterwards.
- Embedded views (iframes driven by `?theme=` / `postMessage`) always
  render Maple; the message protocol is unchanged (my call — embeds have
  no sidebar of their own).
- `components/ui/sidebar.tsx`: hover uses `bg-sidebar-hover`; sidebar
  secondary text uses `text-sidebar-muted-foreground`. Register both in the
  `@theme inline` block of `index.css`.
- `app/settings/page.tsx`: replace the dark-mode switch with
  - **Mode**: a three-way segmented control (Light / Dark / System).
  - **Theme**: a grid of 13 swatches, each a miniature sidebar (fill + a
    text bar + an active-item bar) rendered in the *current* mode, with the
    name under it. Radio-group semantics, keyboard navigable, the selected
    one carries the `selected` ring.
- `components/nav-user.tsx` keeps its quick light/dark switch unchanged.

### Docs

- DESIGN.md: a "Color themes" subsection under Navigation → Sidebar stating
  that the sidebar is the one themeable surface, and amend the sidebar
  token comment in `semantic.ts` ("intentionally neutral") to say Maple is
  neutral and themes may color it.
- `docs/design/README.md`: link this doc.

### Risks and Mitigation

- **Stray zinc tokens inside the sidebar** (`text-muted-foreground` in
  `nav-user.tsx`, `bg-muted` hover, `bg-background` on the outline menu
  variant) will look wrong on a colored fill. Mitigation: audit every class inside `AppSidebar`,
  `NavMain`, `NavSecondary`, `NavUser`; visual check of each theme in both
  modes (impeccable detector + screenshots).
- **Popovers that portal out of the sidebar** (workspace menu, user menu)
  must stay on the normal popover surface — they do, because they render
  outside `[data-sidebar]` and read the app tokens.
- **Mobile**: the sidebar is a sheet on phones; it uses the same tokens, so
  it themes too. Check at 393px.
- **Snapshot tests** (`build-css` snapshot) change; update intentionally.

## Left to the implementer

- Exact color values for all 26 variants, within the contrast tests.
- Whether each light-hue theme uses a dark or light sidebar fill.
- Swatch grid layout details (columns per breakpoint).

## Contract between the parts

- `@wafflebase/core/tokens` exports `COLOR_THEME_IDS` (ordered):
  `maple, plum, blueberry, lagoon, matcha, mint, honey, cinnamon,
  strawberry, lavender, espresso, earl-grey, midnight`; `type ColorThemeId`;
  `isColorThemeId(v): v is ColorThemeId`; `type SidebarTokens`; and
  `colorThemes: ReadonlyArray<{ id; label; light: SidebarTokens; dark:
  SidebarTokens }>`.
- `SidebarTokens` keys → CSS vars: `sidebar` `--sidebar`,
  `sidebarForeground` `--sidebar-foreground`, `sidebarMutedForeground`
  `--sidebar-muted-foreground`, `sidebarHover` `--sidebar-hover`,
  `sidebarPrimary` `--sidebar-primary`, `sidebarPrimaryForeground`
  `--sidebar-primary-foreground`, `sidebarAccent` `--sidebar-accent`,
  `sidebarAccentForeground` `--sidebar-accent-foreground`, `sidebarBorder`
  `--sidebar-border`, `sidebarRing` `--sidebar-ring`, `sidebarMark`
  `--sidebar-mark`.
- `<html>` carries `data-color-theme="<id>"` for any non-Maple theme;
  absent means Maple.
- `useTheme()` returns `{ theme, resolvedTheme, setTheme, colorTheme,
  setColorTheme }`.
