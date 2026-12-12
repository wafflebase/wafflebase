# Chat custom emoji — lessons

- **A new object stored on a shared spine inherits that spine's routes.**
  Emoji images first went under the workspace image prefix, which any member
  can DELETE through `/api/v1/workspaces/:wid/images/:id` — silently
  bypassing "uploader or owner". Store feature-owned objects under a prefix
  the generic routes cannot address, and serve them from the feature.
- **A byte cap is not a pixel cap.** 256 KB of PNG can declare a canvas every
  viewer must allocate. Read the header dimensions server-side when there is
  no image library.
- **Every `staleTime: Infinity` list kept fresh by a stream event needs a
  heal on reconnect** (`ready` invalidation), or one missed NOTIFY is stale
  forever.
- **Parallel agents in one working tree work when file ownership is
  disjoint and the shared contract is committed first.** Hold commits until
  all are done: the pre-commit gate tests the whole tree.
- **A backend image URL is rendered through `resolveImageUrl`, always.**
  Custom emoji restated the SPA/API origin join locally; the comment on
  `app/spreadsheet/image-upload.ts` already records a second copy drifting.
  Before writing a small join or parse helper, search for the rule.
- **A test that passes alone but fails in the full pre-commit run** is
  usually asserting outside `waitFor` on state that settles over several
  ticks — fold those assertions into the `waitFor`.
- **A container header is not the decoder's allocation.** A `VP8X` WebP
  declares only a canvas; the frames inside carry their own sizes, and
  libwebp allocates from those. Bound every frame, not the wrapper.
- **When a second caller needs the same byte parser, move it to core on the
  spot** instead of copying it with a "keep these in sync" comment — the
  copies had already drifted (GIF prefix, zero size, length floor) before
  review caught it.
