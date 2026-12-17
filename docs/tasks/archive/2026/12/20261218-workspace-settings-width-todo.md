# Workspace settings width on desktop

Workspace settings capped at `max-w-2xl` (672px), left-aligned, so a 1289px
window left 35% of the pane empty (60% at 1920px), its tables were squeezed
to 622px, and the sticky section index's rule stopped at 928px inside that box.

## Plan (option A)

- [x] Move the section index out of the measured box so it spans the pane.
- [x] Sections take `max-w-4xl` (896px); inputs keep `sm:max-w-sm`.
- [x] Section descriptions keep a 672px reading measure (`max-w-2xl`).
- [x] Loading skeleton matches the new measure.
- [x] Webhook detail page (a settings sub-page) moves from 768px to 896px.
- [x] Record the workspace page measures in DESIGN.md.

## Audit of other workspace pages (1440px window)

| Page | Measure | Verdict |
|---|---|---|
| Documents, Templates, Trash | full width | fine (lists) |
| Analytics, document analytics | `max-w-5xl` | fine, deliberate (trend charts) |
| Chat | full pane | fine |
| Webhook detail | `max-w-3xl` | aligned to settings (896px) |
| Account `/settings` | `max-w-3xl` panel | own two-column layout, left as is |

## Verification

- [x] ESLint + `vitest run src/app/workspaces` (148 tests) pass.
- [x] 1289px: index bar 1025px (full pane), body 896px, tables 846px,
  descriptions 672px, inputs 384px.
- [x] 393px phone: no horizontal overflow, index flush at x=0.

## Review

Pre-existing, not from this change (same on main): following the index's
"Webhooks" or "Danger zone" links leaves "Data sources" marked current,
because the 60dvh bottom padding is not enough to lift those short last
sections into the index's active band.
