# Workspace Online List

Design: [chat-presence.md § Workspace online list](../../../../design/chat-presence.md#workspace-online-list).
An "Online · N" section in the app sidebar shows which workspace members are
active or away, with offline collapsed, on every route.

## Plan

- [x] Pure grouping/ordering + freeze logic with unit tests
- [x] `WorkspaceOnline` sidebar section, wired into `AppSidebar`
- [x] Component tests: groups, overflow, freeze, loading/unsupported/alone
- [x] `pnpm verify:fast` green
- [x] Browser smoke: test users driven active/away/offline, freeze, overflow,
  Offline disclosure, ProfileCard → DM on Documents and in the docs editor
- [x] Phone Before → After (sidebar sheet), published to assets/pr-1244
- [x] Review pass (correctness + design/a11y lenses), findings fixed

## Review

Built by a parallel workflow: logic and UI agents against a fixed contract,
then integrate, two review lenses, and a fix pass (9 findings, all fixed).
Main-loop review added one more change: the section stays mounted with its
order frozen while a stream reconnect reloads the snapshot, instead of
vanishing and reappearing on every reconnect.

Browser smoke ran against this checkout's backend on :3001 and frontend on
:5180, with test users' streams held open by a script. It found one bug:
Message in the card did nothing inside an editor, because it selected the
chat panel's channel without opening the panel. Fixed with a test.
