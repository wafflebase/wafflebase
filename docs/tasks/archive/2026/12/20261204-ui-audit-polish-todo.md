# UI audit polish (2026-12-04)

A six-lane Impeccable audit of every app screen (iPhone 15 WebKit 393×659 and
desktop Chromium 1440×900) scored the frontend 12/20. Screens built quickly
drift from DESIGN.md: the documents list checkbox drops below its row in
WebKit, workspace settings' section index reads as stray text, and the
Account settings dialog leaves no way out on a notched iPhone (its ✕ sits
under the status bar). This task fixes the findings in one PR, worked by
six parallel lanes with disjoint file ownership.

Report: `packages/frontend/.impeccable/audit/2026-12-04T14-15-42Z__project.md`
(main checkout).

## Lanes

### A. UI primitives (`src/components/ui/*`)
- [x] Checkbox: `block` in table cells instead of `translate-y-[2px]`
      (WebKit baseline drop), indeterminate renders a dash,
      `border-input-border` edge, coarse 44px hit area
- [x] Radio / Switch: same baseline and edge fixes
- [x] Table: selected row takes `bg-selected`, not the hover wash
- [x] Input, SelectTrigger, TabsList/Trigger: coarse-pointer 44px floor
- [x] Dialog: `showCloseButton` prop; header left-aligned
- [x] Button/Badge destructive hover presses darker, not `/90`

### B. Settings and analytics
- [x] Account settings dialog on phone: reachable close/back below the
      safe area; browser/swipe back closes it
- [x] Workspace settings: sticky scroll-spy section nav with active state,
      44px targets, General and Danger zone included
- [x] Members / API keys tables on phone: no mid-word email breaks
- [x] One primary action per view (name/URL Save)
- [x] Analytics layout aligned with other pages
- [x] Webhook detail title on the type ramp; destructive headings neutral

### C. Documents list, trash, templates
- [x] Bulk-action bar holds its height on phone (✕ in the count row)
- [x] Row "…" and checkbox touch targets 44px on coarse pointers
- [x] Type filter label inset/muted; filter count badge not syrup
- [x] Template gallery filters lay out cleanly on phone, matched heights
- [x] Consistent empty states; Trash hides header when empty
- [x] Upload panel respects the bottom safe area

### D. Chat, sidebar, notifications
- [x] Composer bottom padding does not double the safe area
- [x] User-menu trigger open state uses hover, not the selected wash;
      Dark mode / presence rows aligned
- [x] Workspace switcher marks the current workspace as selected, aligned
- [x] Notifications as a phone-width surface; Mark all read 44px
- [x] Chat channel header height matches the list header on phone
- [x] "Message someone" reads as an actionable row

### E. Editor chrome
- [x] Board Map toggle no longer overlaps the dock
- [x] Slides phone toolbar, sheet tab bar, mobile edit panel: 44px targets
- [x] Share dialog: Create link beside its fields; 44px link actions
- [x] Notes overflow menu items aligned; ⋮ placement consistent
- [x] Title rename target 44px on coarse pointers
- [x] Raw inputs ≥16px on mobile (no iOS zoom)
- [x] Board DOM overlays use tokens (no hard-coded hex/purple)

### F. Public routes
- [x] 404 route for unknown paths
- [x] Invite link survives sign-in (`returnTo`)
- [x] Invite accept and shared-link error pages on the brand layer,
      no raw error messages
- [x] Phone nav targets 44px; macOS download hidden on phones;
      hero buttons equal width

## Out of scope (follow-ups)
- Consolidating the six tab/segmented-control implementations.
- Codemod of the 113 bare `rounded` utilities.

## Review

- Six lanes landed in one branch with no file conflicts; ownership by file
  was enough to keep parallel agents from stepping on each other.
- Verified: `verify:self` (local and pre-push), Docker visual and
  interaction lanes (17 baselines refreshed), WebKit phone captures with
  simulated safe areas, keyboard-only pass on the settings surfaces.
- Self-review ran 3 rounds (one lost to an account usage limit). It caught
  invite tokens leaking through `?returnTo=` to Sentry/analytics and a
  one-click forced workspace join; both fixed. The account settings
  history-state finding was upheld twice and is documented in PR #1247
  as a known limitation for a human call.
- Deferred: desktop sidebar icon rail, consolidating six tab styles, the
  bare `rounded` codemod, focus return after Esc on Account settings.
