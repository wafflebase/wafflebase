# Lessons — chat unfurl body metadata

- A `failed` / `none` preview left no log line, so production showed
  nothing; reproduce with `fetchLinkPreview` locally before guessing.
- Next.js serves metadata in `<head>` only to its bot allowlist; a parser
  tested with hand-written head-only fixtures will miss it. Test with the
  streaming shape.
- Reading body metadata key-by-key widens the trust boundary: a body may
  hold user-written HTML. Fall back to the body only when the head names
  nothing, as a whole section.
- An unsalted hash of a URL in logs is a confirmation oracle for secret
  links; log the host only.

## Self-review

- Round 1: security (major) blocked on body metadata filling a site's card;
  fixed with the head-or-body section rule and foreign-content skipping.
  Also fixed: host-only logs (hash oracle), the unlogged image `none` path,
  head-vs-body title test, truncation test name, design doc logging lines.
  Deferred: 512 KB cap unchanged (naver metadata sits at ~19 KB).
- Round 2: security (major) blocked again: on a streaming page, user markup
  earlier in <body> beat the streamed card under first-value-wins. Fixed by
  counting only body-top metadata (children of <body> or of a top-level
  `<div hidden>`), where React emits it; verified on the real naver HTML.
- Round 3 (bound): test-adequacy blocked: body-side foreign tests did not
  exercise FOREIGN (the body-top rule already excludes them); added a
  head-side math/template row, mutation-checked. Correctness/security
  blocked on stray close tags escaping the body-top rule; deferred as a
  known limitation (needs unsanitized raw user HTML on the linked site),
  documented in the code comment and design doc Risks.
