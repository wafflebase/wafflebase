# Chat Slack-gap polish — Lessons

Paired with [20261203-chat-slack-polish-todo.md](20261203-chat-slack-polish-todo.md).

- **Researchers over-claim gaps that are documented decisions.** 5 of 35
  P0/P1 items were refuted or narrowed by a skeptic pass that grepped
  docs/design/chat*.md, not just code. Rule: a gap list is not a plan until
  every item was checked against the design docs' non-goals and decisions.
- **Browser audits leave data behind.** The usability agent created a scratch
  channel in the dev workspace; tell audit agents to archive what they create.
- **A flat list cannot carry Slack's sticky day pill.** `position: sticky`
  is bounded by the parent, so per-day `li`s in one `ol` would all stick for
  the rest of the log and stack, wider labels peeking out. Rather than nest
  the log by day (B is changing its list semantics), one floating chip reads
  the last divider above the scroller's top on scroll.
- **An auto-loader needs a stop on failure.** An IntersectionObserver that is
  re-created after each page fires at once while the top is near; after a
  failed read that is a toast per render. Gate it on "last read failed"
  until the button succeeds.
- **Hide rows where the log's ids come from, not in the grouping.** The plan
  said to drop bare tombstones in `groupMessages`, but the roving ids, the
  unread divider and link landing all read `display`; filtering only the
  groups leaves ids naming rows that are never drawn (arrow keys stall, the
  divider vanishes). Filter the list every consumer reads (B).
- **A hook that reads one query should not demand a provider.** The
  `:shortcode:` ranking needed the emoji recents, but `useQuery` throws
  without a `QueryClientProvider`, and dozens of composer tests render bare.
  `useContext(QueryClientContext)` + `getQueryData` reads the cache when a
  client exists and degrades to no recents when it does not. Likewise a
  module-level `queryFn: fetchX` breaks any test that `vi.mock`s that API
  module without `fetchX`; wrap it (`() => fetchX()`) so it binds lazily.
- **Moving a store from `sessionStorage` to `localStorage` leaks between
  tests.** Every suite that only cleared `sessionStorage` started seeing the
  previous test's drafts; grep the tests for the old storage before the
  switch, not after the full run fails.
- **Declare a trigram index in the schema, not only in SQL.** Prisma 6
  writes `@@index([body(ops: raw("gin_trgm_ops"))], type: Gin)` as exactly
  the `CREATE INDEX … USING GIN ("body" gin_trgm_ops)` a hand-written
  migration has, so `migrate dev` sees no drift; only the `CREATE EXTENSION`
  has to live in the migration SQL alone.
- **Never run `prettier --write` on a frontend file.** The frontend has no
  Prettier gate and mixes quote styles; one `--write` on channel-list.tsx
  rewrote every line, which would have made the parallel bundles' merge a
  whole-file conflict. Format by hand there; Prettier is the backend's gate.
- Self-review round 1: 3 of 6 lenses infra-failed (usage limit). Correctness
  blocked on two composer upload losses — URLs computed from the DOM value
  dropped all but the last of a batch, and an upload landing after the
  conversation remounted wrote to storage under a live box; fixed test-first
  by routing each URL to the box live for that draft (`liveDrafts`) through a
  functional update. Also fixed: a failed DM bell read no longer 500s a
  committed mark-read; DM bell rows skip bots. Deferred: Mark unread does not
  reopen the folded `chat_dm` row; unread landing on a bare tombstone; sticky
  day chip recomputed only on scroll; optimistic Mark unread on failure;
  2-character search queries bypass the trigram index.
- Self-review round 2: all six lenses ran; correctness, security and docs
  clean. Three blocked, all on `chat_dm` not reaching every place the older
  bell types do: the access-loss trim (`dropUnreadableChatRows`) kept a DM row
  after leaving, posting in a DM advanced the poster's read position without
  clearing their own DM row, and the delete path's type list was untested.
  Fixed test-first. Rule: a new notification type is a grep for every
  `type: { in: [...] }` list of its siblings, not just the writer and reader.
- Self-review round 3 (bound): four lenses clean. Correctness blocked on
  `createChatDm`'s upserts: two posts racing to create one DM row can hit
  P2002 and fail every recipient's row and push; fixed test-first with one
  retry on the unique violation. Design-fit re-raised the round-2
  `dropUnreadableChatRows` finding as carried forward, but f9369b270 already
  adds `chat_dm` there (chat-channel.service.ts:72) with specs asserting it;
  disputed as stale, not re-run (no fourth round).
