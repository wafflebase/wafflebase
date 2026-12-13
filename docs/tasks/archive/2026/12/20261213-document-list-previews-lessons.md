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
- Shared in-flight work must not inherit one caller's cancellation. A
  once-per-key attempt bound to the first caller's `AbortSignal` let one
  tile scrolling away cancel the download a still-visible tile had joined.
  Give the shared attempt its own controller and abort it only when every
  joined signal has aborted; a caller with no signal pins it.
- A row lock only serializes with readers that take it too. Reading blob ids
  inside the deleting transaction is not enough under READ COMMITTED: a
  concurrent `setThumbnail` holding `FOR UPDATE` commits new ids the plain
  read never sees. Read them with `FOR UPDATE` as well.
