---
paths:
  - "packages/frontend/**"
  - "packages/documentation/**"
---

# UI design

- UI design work uses the committed Impeccable skill (`/impeccable audit|polish|critique|live …`). Its engine binary is gitignored and fetched on first run.
- Before the PR, a UI change gets the matching `audit|clarify|harden|polish` check; `/self-review` ("UI changes") says which.
- Its design hook is on for the project (`.impeccable/config.json`), but consent and harness wiring are per developer: run `.claude/skills/impeccable/scripts/impeccable hooks on` once.
