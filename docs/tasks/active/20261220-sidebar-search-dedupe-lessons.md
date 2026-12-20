# Sidebar search dedupe — lessons

- When a feature gains a shell-wide entry point, audit the page-level
  entry points it subsumes in the same PR.
- Deleting a test can expose a hidden order dependency in its neighbours:
  RTL's auto-cleanup runs after a file's own afterEach, so mocks cleared
  there still collect the previous test's unmount calls.
- Self-review round 1: 4 of 6 lenses hit HTTP 429 (infra, not findings);
  correctness/docs clean. Round 2: all six ran, no blocking. Fixed two
  minor stale-doc findings (design/chat.md, chat-reference.md). Left the
  test-adequacy minors: the "no Jump to" guard is the intended regression
  check, and ChannelList wiring is covered in channel-list.test.tsx.
