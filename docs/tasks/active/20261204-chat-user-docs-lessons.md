# Document workspace chat — lessons

- Design docs are a map, not the truth. `chat.md` says archiving refuses
  deletes, but owners can still delete. Verify every user-facing claim in
  code before writing it.
- Check where a setting lives, not where it sounds like it lives: Blocked
  users is under **Account settings** (account menu), not the workspace's
  **Settings**.
- A collapsed (reported or blocked) message has no ⋯ menu. A docs step that
  starts from a message's menu must say to click **Show** first.
- Run an independent fact-check pass on new docs pages; it caught six
  wrong claims that read plausibly.
- A failing `verify:fast` in a package you didn't touch is often stale
  `node_modules` after a dependency was added; `pnpm install` first.
- Round 1: security lens didn't run (usage limit 429); others approved. Fixed the stale docs-site.md outline (minor). Deferred: sidebar link test (minor), homepage feature card (nit), flat sidebar entries (nit).
- Round 2: clean (all six lenses approved; loop stops). Fixed non-blocking: shared-file-in-private-channel warning, "no REST API" wording, Backspace delete key. Deferred: webhook bot `kind: "user"` (code bug), sidebar link test, Chat top-nav entry / own sidebar section, moderator cross-workspace note.
- After rebasing onto #1239 (chat-first) and #1241 (account settings dialog): added the editor toggle's dot, the remembered panel, the discussion chip link, Chat as the front door, and the **Privacy** tab for Blocked users.
