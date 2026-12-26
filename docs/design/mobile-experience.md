---
title: mobile-experience
target-version: 0.7.4
---

# Mobile Experience

## Summary

On a phone or an iPad, in the iOS app and in a mobile browser, the app's
frame holds still and the content moves. This document is the contract every
surface follows; the per-surface documents hold the detail.

### Goals

- Nothing in the iOS app reads as a web page: no page zoom, no page scroll
  under the keyboard, no zoom on focus.
- Reading never raises the keyboard; editing keeps the caret and its tools in
  view.
- One implementation, the web frontend, so it reaches installed app versions
  on deploy.

### Non-Goals

- A native editor, or native navigation bars.
- Android-specific work beyond what the shared code gives it.

## Proposal Details

### 1. The frame never zooms (iOS app)

A script in `index.html` adds `maximum-scale=1, user-scalable=no` to the
viewport when the shell's marker says `ios`. WKWebView honours it, which stops
both the two-finger page zoom and WebKit's zoom on focusing a field under
16px. Editors' own pinch handlers still get their touch events. Browsers keep
page zoom (WCAG 1.4.4), so **every focusable field is still at least 16px on a
coarse pointer**: `md:pointer-fine:text-sm`, never a bare `text-sm`.

Measured on the iOS 27.2 simulator with the shipped shell:

| | before | locked |
|---|---|---|
| two-finger pinch on the page | zooms | scale 1 |
| focus a 14px field | scale 1.142 | scale 1 |
| touches and gesture events in an editor's pinch area | delivered | delivered |

The page zoom's replacement is **Settings > Appearance > Text size**
(`lib/text-size.ts`), 100–200% on the root font size. It scales the interface;
document content has the editors' own zoom.

### 2. The keyboard is part of the layout

`lib/keyboard-viewport.ts` publishes the keyboard's height:

- `--keyboard-inset` on `:root`, 0px while it is down; `data-keyboard="open"`
  on `<html>` (Tailwind: `in-data-keyboard:`); `--safe-bottom` is 0 meanwhile,
  since the keyboard covers the home indicator.
- `useKeyboardOffset()` for code that needs the number.

`h-app` and `min-h-app` subtract it, so an app-shaped screen ends where the
keyboard starts and its `ResizeObserver`s fire. A surface `fixed` to the
bottom edge uses `bottom-(--keyboard-inset)`; dialogs centre in what is left.
WebKit still scrolls the page to reveal the field; with the frame already
short enough, the module scrolls it back on the next frame. Pages that scroll
as a document (sign-in, a public form) are left alone.

`innerHeight - visualViewport.height` is not a keyboard height: after WebKit's
reveal scroll both shrink together and it reads 0.
`interactive-widget=resizes-content` would do part of this from iOS 27.3; one
mechanism for every supported version is simpler than two.

### 3. Reading first, editing on purpose

Tapping content to read or select it does not raise the keyboard on a phone.
Editing starts from an explicit control or a double tap, and ends with a
visible Done.

### 4. Gestures

One finger acts on the content (scroll, select, draw), two fingers always pan
and zoom it, a hold opens the item's menu. Every gesture has a visible
control that does the same. The one exception is pulling the document list
down to refresh it: the list also polls, so the gesture only hurries it.

### 5. Navigation

Phones get a bottom tab bar outside the editors; tablets keep the sidebar.
Layout follows the viewport (`useIsMobile`, under 640px). An editor that opens
for reading also counts a phone turned sideways, whose viewport is wider:
`isTouchPhone` for documents, `usePhoneSlides` for decks.
Back returns to the place left, scroll position included. In the iOS app a
swipe from the left edge goes back, and a link that would open a new tab
navigates in place (`newTabProps`), since the app has one window.

### Risks and Mitigation

| Risk | Mitigation |
|---|---|
| Locking zoom takes away the only text enlargement for the interface | Text size up to 200%, shipped with the lock |
| A field under 16px slips in and Safari zooms again | The rule is stated here and in the `Input` primitive |
| The page scroll reset fights a page that scrolls by itself | It only runs when the document fits its viewport |
