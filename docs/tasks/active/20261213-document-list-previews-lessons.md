# Document list previews — lessons

- `flexRender` mounts a function `cell` as a React component. A `columns`
  array rebuilt each render therefore remounts every cell; memoise column
  definitions whenever a cell owns state or effects.
- Parallel builders each ran eslint on their own files, but only
  `verify:fast` runs `lint:arch`: the backend `src/user` layer may not import
  `src/document/*`. Run `pnpm backend lint:arch` after touching a
  cross-module import, not just the main eslint config.
- A Radix modal marks the rest of the page `aria-hidden`; tests that assert
  on list controls while quick look is open need `{ hidden: true }`.
- Parallel agents on one worktree work when ownership is by file and the
  shared contract (types + API client) lands before the fan-out; the
  integration step still found a cross-module rule (`lint:arch`) that no
  single agent's checks covered, so always end with the full `verify:fast`.
- Playwright `page.goto` is a full navigation: React unmount effects do not
  run, so "capture on unmount" must be tested through an in-app route
  change, and needs an idle/visibility trigger for real tab closes.
