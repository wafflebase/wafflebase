# Chat gap designs — Lessons

Paired with [20261202-chat-gap-designs-todo.md](20261202-chat-gap-designs-todo.md).

- **Parallel design agents disagree at the seams, not inside their docs.**
  Each doc was internally sound; the one real conflict (mention tokens before
  vs inside the markdown parser) only showed when reading two seam sections
  side by side. Rule: after a parallel fan-out, grep every "Interactions with
  sibling designs" section against the sibling's actual decision before
  calling the set done.
- **Verify names before writing a registry.** The first draft of the chat.md
  bus-kind table guessed SSE event names (`message-updated`) instead of
  reading `chat-stream.ts:34-62` (`update`, `channel`; `mem` never reaches
  SSE). A table that exists to prevent collisions must be copied from code.
- **Hand each agent a free migration slot.** Two agents picked timestamps
  independently and one used a placeholder; a pre-assigned slot per doc
  avoids the renumbering pass.
- Self-review round 1: 4 of 6 lenses failed on infra (usage limit mid-run); correctness found a swept presence row 404-ing a live tab's heartbeat forever — fixed by re-creating the row for the caller (e2e first).
- Self-review round 2: correctness (3) + test-adequacy (1) blocked — tail error hid a landed window (fixed), date landing marked handled before its row (guarded), @here confirm counted an unloaded presence store as 0 (load at send time), setChannelExhausted untested (real-hook tests added).
- Self-review round 3 (bound): 4 lenses infra-failed again (usage limit); the 3 carried correctness findings were already fixed in c260b0e8e; one new — recordSentEmoji built the emoji index outside its try, so a data read failure could fail a committed post — fixed test-first. design-fit/blast-radius/security last ran clean in round 2.
- Archiving a task moves its files: design docs that cite `docs/tasks/active/<task>` by path break verify:entropy at the next push. Repoint them in the archive commit.
