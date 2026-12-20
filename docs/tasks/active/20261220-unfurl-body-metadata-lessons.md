# Lessons — chat unfurl body metadata

- A `failed` / `none` preview left no log line, so production showed
  nothing; reproduce with `fetchLinkPreview` locally before guessing.
- Next.js serves metadata in `<head>` only to its bot allowlist; a parser
  tested with hand-written head-only fixtures will miss it. Test with the
  streaming shape.
