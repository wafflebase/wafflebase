# Lessons: presence document location

- A data source that has to be asked about every document (Yorkie admin
  `GetDocuments`) does not scale to "who is where". Invert it: each tab
  reports its own document on the presence row it already heartbeats.
- Push a "changed" signal, not the data, when what a recipient may see
  depends on their access: the `loc` frame carries only the user id and
  the endpoint decides the title per viewer.
- A local Postgres shared with another checkout must not take this
  branch's migration: give integration runs their own database and pass
  `DATABASE_URL` per command.
- Cookies ignore ports: signing a test user into `localhost` in the user's
  Chrome would replace another checkout's session. Use an isolated browser
  (puppeteer) for seeded sessions.
- A popover placed `side="right"` of a sidebar that becomes a left-pinned
  sheet on a phone has nowhere to flip; check placement at 393px whenever
  something new goes in a sidebar card.

## Self-review log

- Round 1: blocked on correctness (`loc` fired only when a row's own
  document changed, but `location` ranks rows, so a state change or a
  closing tab could change the answer silently; route changes against a
  30/min throttle), test-adequacy (no test for a tab that opens on a
  document) and blast-radius (an older strict backend 400s `documentId`
  while the frontend ships first). Fixed all: `loc` now compares a
  placement signature before/after every write, `movedAt` makes the rank
  stable, in-workspace documents rank first, throttle 60/min, the client
  drops `documentId` after a 400, tests added. Also took the non-blocking
  doc findings (backend README, Privacy section, index, user docs).
- Round 2: blocked on security only: `loc` reached every co-member even
  when the person moved between documents of a workspace they do not
  share, a timing side channel. Fixed: compare the answer per workspace
  and route `loc` to the members of the workspaces whose answer changed.
- Lesson: when a reader's answer is a *ranking* over rows, notify on any
  change to the ranked inputs, not on the one column that looks like the
  answer.
- A "refetch" signal still leaks *timing*. Scope it to the audience whose
  answer changed, not to everyone who could ask.
