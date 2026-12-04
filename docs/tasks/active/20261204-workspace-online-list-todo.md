# Workspace Online List

Design: [chat-presence.md § Workspace online list](../../design/chat-presence.md#workspace-online-list).
An "Online · N" section in the app sidebar shows which workspace members are
active or away, with offline collapsed, on every route.

## Plan

- [x] Pure grouping/ordering + freeze logic with unit tests
- [x] `WorkspaceOnline` sidebar section, wired into `AppSidebar`
- [x] Component tests: groups, overflow, freeze, loading/unsupported/alone
- [x] `pnpm verify:fast` green
- [ ] Browser smoke: two users, active/away/offline transitions, ProfileCard → DM
- [ ] Phone Before → After (sidebar sheet)
- [x] Review pass (correctness + design/a11y lenses), findings fixed

## Review

Built by a parallel workflow: logic and UI agents against a fixed contract,
then integrate, two review lenses, and a fix pass (9 findings, all fixed).
Main-loop review added one more change: the section stays mounted with its
order frozen while a stream reconnect reloads the snapshot, instead of
vanishing and reappearing on every reconnect.

Browser smoke is pending: this checkout had no backend of its own, and the
running one only allows CORS from another checkout's frontend.
