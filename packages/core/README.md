# @wafflebase/core

Shared foundation package for Wafflebase. Holds the engine-level primitives
that would otherwise be duplicated across `@wafflebase/sheets`,
`@wafflebase/docs`, and `@wafflebase/slides` — design tokens, geometry, and
URL helpers.

The package is **subpath-only**: there is no root `.` barrel export. Import
exactly the leaf you need so bundlers tree-shake the rest.

## Subpaths

| Import | Contents |
|--------|----------|
| `@wafflebase/core/tokens` | Design tokens — `palette`, semantic colors, `radius`, `typography`, `contrast` helpers |
| `@wafflebase/core/tokens.css` | Generated CSS custom properties for the tokens (built by `scripts/build-css.ts`) |
| `@wafflebase/core/geometry` | `Point` / `Rect` / `Size` types, bounding-box math, hit-testing |
| `@wafflebase/core/url` | Safe-protocol hyperlink gating (`SAFE_PROTOCOLS`, `isSafeUrl`) shared by every renderer/exporter across sheets and docs |
| `@wafflebase/core/image` | `loadImage`, the CORS-then-plain-retry image loader the engines' image caches share |
| `@wafflebase/core/document-link` | The document-URL grammar (type → route letter, uuid id rule, path parse) and the chat `?at=` anchor types, limits and codec — read by the backend's chat ref sync and the frontend alike |
| `@wafflebase/core/chat-markdown` | Slack-style chat markdown: the linear parser, plain-text projection, code masking, links and caret helpers, plus the `@[username](userId)` mention-token grammar (re-exported by sheets) — read by the chat renderer, composer and the backend alike |
| `@wafflebase/core/notification` | `notificationSentence` / `notificationHref`: the sentence a notification reads as and the route it opens — the frontend's bell and the backend's APNs push alike |
| `@wafflebase/core/uuid` | `randomUuid`: a v4 UUID that also works over plain http, where `crypto.randomUUID` is missing |
| `@wafflebase/core/clipboard` | `copyText`: put text on the clipboard, also over plain http, where `navigator.clipboard` is missing |

`@wafflebase/tokens` is folded into this package as the `./tokens` subpath.

> **Roadmap:** `./canvas`, `./ooxml`, and `./ooxml/drawingml` subpaths are
> planned but not yet shipped — see the design doc below. The exports map in
> the design doc describes the target shape, not the current one.

## Usage

```typescript
import { palette } from '@wafflebase/core/tokens';
import { rectsIntersect, type Rect } from '@wafflebase/core/geometry';
import { isSafeUrl } from '@wafflebase/core/url';
```

Classic CJS resolvers ignore the `exports` map. The backend's build
(`tsconfig.build.json`) maps `@wafflebase/core/*` to `dist/*/index.d.ts`, and
its `tsconfig.json` paths and both jest configs' `moduleNameMapper` (the unit
one in `package.json` and the e2e one in `test/jest-e2e.json`) map it to
source, all by wildcard, so a new subpath needs nothing there — only an
`exports` entry here.
Do not add a `typesVersions` map instead: the agent jobs' install refuses
`package.json` fields it does not know. The backend's runtime image copies
`dist/` (see the root `Dockerfile`).

## Build

```bash
pnpm --filter @wafflebase/core build
```

## Further Reading

- [shared-core-extraction.md](../../docs/design/shared-core-extraction.md) —
  the extraction audit, subpath design, and 3-PR rollout plan.
