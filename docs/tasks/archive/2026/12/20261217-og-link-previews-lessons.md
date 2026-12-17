# OG link previews — lessons

- Check link previews with the crawler's user agent
  (`curl -A facebookexternalhit/1.1`), not a browser: crawlers do not run
  JS, so an SPA fallback page carries no tags for them.
- A composer only builds a preview when a URL is pasted; text typed by
  automation never triggers one, so it says nothing about the page's tags.
- Parallel agents in one working tree work when each owns disjoint files
  and is told never to run state-changing git; the coordinator commits.
- Check a new URL prefix against the SPA's own routes before adding it to
  a shared list: `/s/` was both the share preview route and the sheet route.
- Never build a cacheable response from `Host` or `X-Forwarded-Proto`;
  fall back to configured origins or degrade the response instead.
