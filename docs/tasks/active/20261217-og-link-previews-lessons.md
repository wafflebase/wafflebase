# OG link previews — lessons

- Check link previews with the crawler's user agent
  (`curl -A facebookexternalhit/1.1`), not a browser: crawlers do not run
  JS, so an SPA fallback page carries no tags for them.
- A composer only builds a preview when a URL is pasted; text typed by
  automation never triggers one, so it says nothing about the page's tags.
