# Workspace Online List — Lessons

## Findings

- `resetPresence()` clears `loaded` on every stream reconnect. A surface that
  gates its whole render on "snapshot loaded" therefore unmounts and remounts
  on each reconnect. A persistent surface (the sidebar) must gate only its
  first appearance and hold its last state while reloading.
- Removing the focused element (an expander that hides itself) fires no
  blur, so a focus-driven freeze must also re-check `document.activeElement`.
- Smoke-testing a branch needs its own backend: a backend from another
  checkout rejects a frontend on a different port (CORS allows one origin).
- The profile card's Message only *selected* the editor chat panel's
  channel, which was enough from the message log (panel already open) and
  did nothing from the sidebar (panel closed). Unit tests rendered the card
  only inside an open panel; the browser smoke found it. A shared component
  reused from a new entry point needs a test from that entry point's state.
