# Color themes — todo

Design: [docs/design/color-themes.md](../../../../design/color-themes.md)

Mode (light/dark/system) and 13 color themes chosen independently; a theme
colors the sidebar and the inset frame only.

## Parallel parts

- [x] A · core tokens: `themes.ts` (13 × 2), `sidebarHover` /
  `sidebarMutedForeground` / `sidebarMark` in `semantic.ts`, theme blocks in
  `build-css.ts`, rgba compositing in `contrast.ts`, contrast tests over
  every theme × mode, snapshot update
- [x] B · frontend plumbing: `theme-provider.tsx` colorTheme,
  `index.html` pre-paint script, `index.css` Tailwind registrations,
  sidebar hover/muted/mark classes, `nav-user.tsx` muted text
- [x] C · settings UI: Mode segmented control + 13-swatch theme picker
- [x] D · docs: DESIGN.md sidebar section, design README link

## Integration

- [x] Build core, `pnpm verify:fast`, frontend typecheck on touched files
- [x] Visual check every theme × mode (impeccable detect + screenshots)
- [x] `/self-review`, PR via ship-pr with Before → After

## Review

- Shipped as #1234. Three parallel agents (core tokens, frontend plumbing,
  settings UI) against the contract in the design doc; docs by hand.
- Self-review round 1 clean (0 blocking); minors fixed in one follow-up.
- Chunk budget 276 → 277: one existing icon re-hoisted, eager set unchanged.
- Known limitation kept: Maple light muted-on-hover is 4.39:1 (unchanged).
