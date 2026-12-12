# Document list usability — lessons

- Dev user 360 (`critique-bot`) is `kind: 'bot'`; `jwt.strategy.ts` rejects
  bot sessions, so `capture-before-after.mjs --user 360` lands on sign-in.
  Review agents had to mock the API with Playwright `page.route`. Pick a
  person account (or a mocked harness) for screenshot reviewers up front.
- TanStack Table defaults bite in a polled list: `pageSize` 10,
  `autoResetPageIndex` on every `data` change, and `toggleAllRowsSelected`
  reaching every page. Set all three explicitly whenever `data` refetches.
- A truncating flex child with a `min-w-11` touch floor overflows its
  shrunk parent instead of truncating ("Home" drew over the next crumb).
  Keep touch floors on height, or stop the parent shrinking below them.
