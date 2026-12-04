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
