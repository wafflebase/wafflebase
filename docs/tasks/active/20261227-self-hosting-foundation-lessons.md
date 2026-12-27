# Self-hosting foundation: lessons

- A single public origin removes the need for runtime config at every call
  site: the build can point `import.meta.env.*` at one global.
- `docker-compose.yaml` runs Yorkie without MongoDB. That is fine for
  development and loses every document on restart, so it cannot be the base of
  a self-hosting guide.
- `node dist/main` loads `packages/backend/.env` even from another working
  directory. To test "variable not set", export it empty; `unset` lets the
  file fill it in and the check passes for the wrong reason.
- Stale engine `dist` fails `nest build` with type errors in files nobody
  touched. Rebuild core, docs, sheets, slides and board after main moves.
- A Yorkie version is part of the contract. 0.7.27 sends webhooks unsigned, so
  the backend refuses every document; 0.7.29 signs with the project secret;
  0.7.34 signs with a separate key. Probe the real server before pinning.
- One origin means the app and the API share a path space. `/s/:id` is both
  the spreadsheet editor and the share redirect, and an API-only smoke test
  passed while reloading a sheet was broken. Check pages as well as routes.
- Work done before the server listens cannot use anything that calls back
  into it. The first account got no welcome note because Yorkie's webhook was
  refused; it is seeded once the server answers.
- A native form post shows the raw answer. The rate limiter's JSON reached the
  person signing in; only a real browser made that visible.
- The grid and the slide editor cancel Mod+C / Mod+V and call
  `navigator.clipboard` themselves. Only docs text uses clipboard events, so
  "keyboard copy still works over http" held for docs alone.
- Cancelling the Mod+V keydown also cancels the `paste` event, so a fallback
  that waits for the event has to leave the key alone.
- Moving the document selection resets a focused input's caret. jsdom does not
  show it; Chromium did.
- One origin also shares cookies. The session cookie went to Yorkie with every
  edit until the proxy dropped it.

## Self-review

- Round 1 blocked on three findings. Fixed: the session cookie reached Yorkie,
  and the grid's paste tests bypassed its listeners. For the third (any pod can
  forge a client address behind an ingress) the chart got `networkPolicy.webFrom`.
  Also fixed: an expired paste key, a retry on Yorkie's 404, an address held by
  two accounts, and stale design docs.
- `/impeccable harden` on the sign-in form, plus phone width and keyboard only:
  the invite page said "create an account" above the sign-in form. Fixed.
- Round 2 fixed: the service worker did not know `/backend/`, so a slow
  sign-in could get the cached app shell; it did not keep `config.js`, so a
  same-origin build could not open offline; Yorkie's password was in the
  process list; Compose never ran the image as a non-root user, as Helm does.
  Disputed or deferred, with reasons in the PR: `execCommand` after `await`,
  sign-up with any address, per-account limits, `curl | sh`, and a cluster test
  for `lookup`.
- Round 3 (the bound) fixed: an image copied from a page pasted as HTML over
  plain http. The rest repeated earlier findings, one of them (the cookie)
  already fixed. Left for the human reviewer in the PR.
