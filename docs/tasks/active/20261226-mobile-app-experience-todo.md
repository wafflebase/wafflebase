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

- [x] 16px cell editor, formula bar and name box on touch; no focus on select
- [x] Edit panel: autocorrect off, Return commits and moves on, formula keys,
      tap inserts a reference
- [x] Active cell stays visible over the keyboard
- [x] Selection handles on tablets; resize and fill by touch
- [x] Find in the menu; side panels as bottom sheets; 44px targets

## 2. Docs

- [x] Reading mode with Edit/Done on phones; caret stays visible
- [x] Reflowed phone view; pinch sizes its text
- [x] Selection handles; Find in the menu; popovers and targets

## 3. Notes

- [x] 16px source, preview first on phones, Done

## 4. Slides

- [x] 16px notes and panel fields; text box follows the viewport and keyboard
- [x] View first on phones; presenter close control; landscape phone

## 5. Board

- [x] Two fingers over an element pinch; section title 16px
- [x] Sticky text over the keyboard; comment sheet; 44px targets

## 6. Chat, comments, photos

- [x] List stays pinned over the keyboard; thread back restores the place
- [x] Return key, drag to dismiss, reaction picker focus
- [x] Comment surfaces as bottom sheets; no reply autofocus
- [x] Lightbox and quick look: pinch, pan, swipe, drag to close

## 7. Shell and navigation

- [x] Bottom tab bar on phones; edge swipe back in the iOS app
- [x] Scroll restoration; header kept while a document loads
- [x] Rename / New folder as sheets; pull to refresh; `enterKeyHint`
- [x] iOS shell: no form accessory bar

## Verification

- [ ] `pnpm verify:self`, simulator pass, Before → After pairs
- [ ] `/self-review`, PR, CI, `@claude review`, merge
