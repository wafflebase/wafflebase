# Lessons — sticky text while editing anywhere on a board

- The board reuses the slides editor, so any use of `SLIDE_WIDTH` or
  `slideHeight()` as an edge there is suspect: a board has no edges.
- Two PPTX import tests assert wall-clock limits and fail while other sessions
  load the machine (load average ~200); alone they pass. Wait for the load to
  drop before committing instead of touching the tests or skipping the hook.
