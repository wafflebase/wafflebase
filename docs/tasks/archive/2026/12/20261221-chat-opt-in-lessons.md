# Workspace chat opt-in — lessons

- A per-workspace switch over an app-wide feature touches many surfaces;
  an inventory sub-agent first (sidebar, routes, editors, list, stream,
  switcher, settings, onboarding) kept the gate list complete.
- Gate at the provider, not the leaves: `ChatPanelProvider` taking
  `workspaceId` made the toggle, panel, `?chat=` and "Send to chat" go
  inert with one prop per page.
- Adding a required field to a shared type turns every fixture red;
  `tests/` is outside `tsconfig.app.json`, so tsc does not list those —
  run the full Vitest suite, not just tsc.
- Frontend files use double quotes, but a bare `prettier --write` picks up
  the repo root's single-quote config; use `--no-config` (or skip it).
- A server-confirmed switch that waits for a refetch feels broken; show
  the pending value and write the answer into the detail cache.

## Self-review

- Round 1: docs (workspaces.md implied #general membership depends on chat;
  it is unconditional) → reworded. Correctness (ChatPage blank forever if
  the workspace list fails) → gate only while pending, fall through on
  error. Test-adequacy (no test for the chat-off redirect) → added.
  Blast-radius (bell/push chat links bounce silently) → redirect now
  toasts why; stopping chat notifications server-side deferred with the
  server-gate follow-up.
- UI check: `/impeccable clarify` on the Chat setting and the chat-off
  toast → the hint now says turning chat off keeps messages, and a failed
  toggle names chat instead of "the workspace". 393×659 captures (home,
  settings, templates) and a keyboard pass (Tab reaches the named switch
  with a visible ring, Space toggles, focus stays) found nothing else.
- Round 2: test-adequacy (Away-menu gating untested) → nav-user tests for
  chat off (no Away) and on (Away offered).
- Round 3: all six lenses clean; loop stopped.
