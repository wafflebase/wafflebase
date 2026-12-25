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
