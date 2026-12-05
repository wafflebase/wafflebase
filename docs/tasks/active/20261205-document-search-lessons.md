# Document search — lessons

- A text input whose value round-trips through the URL (`setSearchParams`)
  drops the syllable a Korean IME is composing: typing 회의 left 의. Keep
  the box's text in local state and push to the URL from it; only adopt a
  URL value the box did not send (Back, folder navigation).
- Two app instances on one dev origin (an iframe of the app inside the app,
  or several tabs) hold four SSE connections, and Chrome's 6-per-host cap
  queues the rest: a search request sat pending for seconds. That is the
  dev server, not the endpoint (it answers in ~10 ms).
- Hot reload while a request is in flight can leave a query in "Searching…";
  reload the page before calling that a bug.

## Self-review

- Round 1 blocked on correctness (search box adopted a lagging echo of
  an older keystroke as an outside change — fixed with a queue of
  unacknowledged sends) and test adequacy (no real-DB coverage, no
  cross-workspace folder test, no controller test — added
  `test/document-search.e2e-spec.ts` and controller cases). Also fixed:
  stale rows hiding the retry after a failed search; debounce, error and
  echo tests. Deferred: per-IP throttle shared with every route, and the
  non-concurrent index build (same as the chat search migration).
- Impeccable harden: capped the box at the endpoint's 200 characters,
  collapsed deep folder paths to root + two nearest folders (full path in
  the accessible name). Clarify: no copy changes. Keyboard-only pass and
  393px pass done in the browser.
- Round 2 blocked on test adequacy only: the page's URL state (q/in,
  replace-while-typing, leaving search on folder navigation) had no test.
  Moved it into pure `search-params.ts` edits with unit tests.
- Round 3 (the bound) blocked on test adequacy: bulk actions in search
  mode had no test. Added one after the round; no fourth round was run.
- The list's column `cell` renderers are inline functions, so TanStack's
  `flexRender` remounts every cell's content on each render: an element a
  test found can be detached by the time it is clicked. Let renders
  settle and query at click time. (Pre-existing; worth memoising the
  columns in a follow-up.)

## Review

- TanStack's `placeholderData` receives the last query that had data,
  not the previous key: clearing a search and typing a new one showed
  the finished search's rows. Tag results with a session and settle an
  empty debounce at once.
- Matching URL echoes against the newest send breaks on a repeated
  value (a, ab, a); echoes arrive in order, so match the oldest.
- A two-step read (ids, then rows) must carry the same scope predicate
  on the second read, or a row that moved between them leaks.

