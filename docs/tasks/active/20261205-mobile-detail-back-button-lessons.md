# Lessons: mobile detail back button

- Swapping one 36px icon for another frees no header width; the change is
  about the navigation model, so argue it on that and not on space.
- `NavigationGuardProvider` guards `push` and `go` only; `replace` passes
  unguarded on purpose (URL fix-ups). A user-initiated "leave" must therefore
  be a push, even when replacing the entry looks tidier.
