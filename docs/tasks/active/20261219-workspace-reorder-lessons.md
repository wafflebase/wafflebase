# Workspace Reorder — Lessons

- The workspace list's first row is load-bearing: about ten call sites
  use `workspaces[0]` as the fallback/landing workspace. Any change to the
  list order changes where `/` lands.
