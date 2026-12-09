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
