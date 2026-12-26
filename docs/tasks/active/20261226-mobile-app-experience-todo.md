# Mobile app experience — todo

Goal: the iOS app stops feeling like a browser. Reported: a two-finger pinch
and a focused field zoom the whole app. A seven-way audit (five surfaces, web
view internals, comparable apps) plus simulator measurements found three
causes: page zoom, page scroll under the keyboard, and web-style navigation.
Contract: [`docs/design/mobile-experience.md`](../../design/mobile-experience.md).
One PR, parallel workstreams with strict file ownership; the foundation first.

## 0. Foundation

- [x] iOS-only viewport lock; bundled pages too
- [x] `--keyboard-inset`, `h-app`, dialogs, sheets, side panels
- [x] Text size setting (100–200%)
- [x] Simulator probe: lock, pinch events, keyboard, header stays put

## 1. Sheets

- [ ] 16px cell editor, formula bar and name box on touch; no focus on select
- [ ] Edit panel: autocorrect off, Return commits and moves on, formula keys,
      tap inserts a reference
- [ ] Active cell stays visible over the keyboard
- [ ] Selection handles on tablets; resize and fill by touch
- [ ] Find in the menu; side panels as bottom sheets; 44px targets

## 2. Docs

- [ ] Reading mode with Edit/Done on phones; caret stays visible
- [ ] Reflowed phone view; pinch sizes its text
- [ ] Selection handles; Find in the menu; popovers and targets

## 3. Notes

- [ ] 16px source, preview first on phones, Done

## 4. Slides

- [ ] 16px notes and panel fields; text box follows the viewport and keyboard
- [ ] View first on phones; presenter close control; landscape phone

## 5. Board

- [ ] Two fingers over an element pinch; section title 16px
- [ ] Sticky text over the keyboard; comment sheet; 44px targets

## 6. Chat, comments, photos

- [ ] List stays pinned over the keyboard; thread back restores the place
- [ ] Return key, drag to dismiss, reaction picker focus
- [ ] Comment surfaces as bottom sheets; no reply autofocus
- [ ] Lightbox and quick look: pinch, pan, swipe, drag to close

## 7. Shell and navigation

- [ ] Bottom tab bar on phones; edge swipe back in the iOS app
- [ ] Scroll restoration; header kept while a document loads
- [ ] Rename / New folder as sheets; pull to refresh; `enterKeyHint`
- [ ] iOS shell: no form accessory bar

## Verification

- [ ] `pnpm verify:self`, simulator pass, Before → After pairs
- [ ] `/self-review`, PR, CI, `@claude review`, merge
