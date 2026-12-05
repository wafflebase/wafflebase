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
