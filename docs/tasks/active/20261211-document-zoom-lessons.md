# Document Zoom — Lessons

- The Tauri macOS app runs WKWebView: a trackpad pinch arrives as Safari
  `gesturestart`/`gesturechange` events, never as ctrl+wheel. A zoom path
  that only handles ctrl+wheel is dead in the desktop app.
- Tauri v2 leaves `zoomHotkeysEnabled` off and our View menu zoom has no
  accelerators, so an unhandled `Cmd+=` in the desktop app does nothing at
  all; it does not fall back to page zoom as it does in a browser.
- An automatic fit-to-width scale cancels browser zoom (WCAG 1.4.4): page
  zoom shrinks the CSS container, so the fit factor drops and content barely
  grows. Desktop documents must open at an absolute size.
