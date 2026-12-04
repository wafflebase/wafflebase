# Legal Pages (Privacy, Terms, Support) — Lessons

- A public page that crawlers or reviewers must read cannot be an SPA route
  on GitHub Pages: the route is served by `404.html` and answers HTTP 404
  even though the browser ends up rendering it. Check with
  `curl -s -o /dev/null -w '%{http_code}'`, not by opening it in a browser.
- GitHub Pages resolves `/name` to `name.html` with 200, so a file in
  `packages/frontend/public/` is the cheapest way to get a short, stable URL.
- Links to those files must be plain `<a href>`, not router `Link`s: a
  client-side navigation never asks the server and lands on the SPA's own
  not-found handling.
- Same-origin pages that are websites rather than the app (docs, legal
  pages) must be routed to the system browser by the desktop/iOS shell, or
  a reader is stranded in a window with no back button.
