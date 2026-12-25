# Lessons — repaint phone slides when assets arrive

- A surface without a render loop must wire every async source itself. Compare
  the desktop and phone mounts line by line; #476 fixed only view mode.
- "Font not loaded" has two causes: the face is late, or nobody asked for it.
  Count the requests before adding a repaint.
- A repaint signal can hide a missing first paint. Block the other signals when
  checking one of them.
- `vi.useFakeTimers()` replaces a stubbed `requestAnimationFrame`.
