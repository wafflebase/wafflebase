# Chat Slack-gap polish — Lessons

Paired with [20261203-chat-slack-polish-todo.md](20261203-chat-slack-polish-todo.md).

- **Researchers over-claim gaps that are documented decisions.** 5 of 35
  P0/P1 items were refuted or narrowed by a skeptic pass that grepped
  docs/design/chat*.md, not just code. Rule: a gap list is not a plan until
  every item was checked against the design docs' non-goals and decisions.
- **Browser audits leave data behind.** The usability agent created a scratch
  channel in the dev workspace; tell audit agents to archive what they create.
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
