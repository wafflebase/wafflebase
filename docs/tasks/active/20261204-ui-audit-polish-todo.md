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
- [ ] Checkbox: `block` in table cells instead of `translate-y-[2px]`
      (WebKit baseline drop), indeterminate renders a dash,
      `border-input-border` edge, coarse 44px hit area
- [ ] Radio / Switch: same baseline and edge fixes
- [ ] Table: selected row takes `bg-selected`, not the hover wash
- [ ] Input, SelectTrigger, TabsList/Trigger: coarse-pointer 44px floor
- [ ] Dialog: `showCloseButton` prop; header left-aligned
- [ ] Button/Badge destructive hover presses darker, not `/90`

### B. Settings and analytics
- [ ] Account settings dialog on phone: reachable close/back below the
      safe area; browser/swipe back closes it
- [ ] Workspace settings: sticky scroll-spy section nav with active state,
      44px targets, General and Danger zone included
- [ ] Members / API keys tables on phone: no mid-word email breaks
- [ ] One primary action per view (name/URL Save)
- [ ] Analytics layout aligned with other pages
- [ ] Webhook detail title on the type ramp; destructive headings neutral

### C. Documents list, trash, templates
- [ ] Bulk-action bar holds its height on phone (✕ in the count row)
- [ ] Row "…" and checkbox touch targets 44px on coarse pointers
- [ ] Type filter label inset/muted; filter count badge not syrup
- [ ] Template gallery filters lay out cleanly on phone, matched heights
- [ ] Consistent empty states; Trash hides header when empty
- [ ] Upload panel respects the bottom safe area

### D. Chat, sidebar, notifications
- [ ] Composer bottom padding does not double the safe area
- [ ] User-menu trigger open state uses hover, not the selected wash;
      Dark mode / presence rows aligned
- [ ] Workspace switcher marks the current workspace as selected, aligned
- [ ] Notifications as a phone-width surface; Mark all read 44px
- [ ] Chat channel header height matches the list header on phone
- [ ] "Message someone" reads as an actionable row

### E. Editor chrome
- [ ] Board Map toggle no longer overlaps the dock
- [ ] Slides phone toolbar, sheet tab bar, mobile edit panel: 44px targets
- [ ] Share dialog: Create link beside its fields; 44px link actions
- [ ] Notes overflow menu items aligned; ⋮ placement consistent
- [ ] Title rename target 44px on coarse pointers
- [ ] Raw inputs ≥16px on mobile (no iOS zoom)
- [ ] Board DOM overlays use tokens (no hard-coded hex/purple)

### F. Public routes
- [ ] 404 route for unknown paths
- [ ] Invite link survives sign-in (`returnTo`)
- [ ] Invite accept and shared-link error pages on the brand layer,
      no raw error messages
- [ ] Phone nav targets 44px; macOS download hidden on phones;
      hero buttons equal width

## Out of scope (follow-ups)
- Consolidating the six tab/segmented-control implementations.
- Codemod of the 113 bare `rounded` utilities.

## Review
(filled in at the end)
