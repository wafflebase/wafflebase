# Lessons: token-bearing URLs in error reports

- A page route and the API route behind it carry the same credential under
  different names (`/invite/:token` and `/invites/:token/accept`). When adding
  one to the redaction list, look up what the page calls.
- A loop that rewrites the array it matches against can hide the next match.
  Match on a copy of the input.
- An allow-list of attribute names goes stale with each SDK release. Scan every
  string and keep the named lists only for values that need special parsing.
- "The SPA never loads this URL" does not mean Sentry never sees it: click
  breadcrumbs copy `title` and `aria-label`, and chat puts link URLs there.
- Self-review: the panel could not run (the cloud container got no response from
  the API), so one independent reviewer read the diff instead. Nothing blocking.
  It ran the real SDK and found that INP spans reach neither `beforeSend` nor
  `beforeSendTransaction`. Fixed, with the basename, escaped `/s/`, nesting and
  `extra` cases. Left as is: `documents/<uuid>` in prose is still redacted.
- Before trusting a send hook to cover an SDK, list the envelopes it sends.
