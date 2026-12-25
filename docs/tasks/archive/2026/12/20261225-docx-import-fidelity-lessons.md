# DOCX import fidelity: lessons

- A permissive stub hides a policy failure: the measuring uploader accepted
  every image, so the five aborted imports only showed once it enforced the
  backend's MIME allowlist.
- Compare against an independent read of the source, and check the pairing
  first: merged table cells broke it for 33 files, nearly all Korean, which
  would have skewed the result.
- Self-review round 1: one blocker (field marks inside tracked deletions were
  ignored, so a link could leak onto later text), fixed with the minor findings
  that held up: toggles against document defaults, `hanging="0"`, header list
  counters, orphaned pictures counted as skipped, progress past its total.
- Self-review round 2: wrong numbers after a text label at a deeper level
  (`1.`, `1.1`, `1.`). Counting list items per file had not caught it; a
  randomized test against the editor's own counters now does. Disputed
  `eaFontFamily`: the document codec does not store it.
- Self-review round 3: `w:val="off"` read as on once styles reached the older
  mapper; both now share one reader. Disputed that authored spacing blocks
  named styles: applying one clears the markers, now covered by a test. Bound
  reached; the fixes after it were re-verified by tests, not a fourth round.
- PR review: seven more OOXML edge cases, all real and none in the 100 files.
  A corpus shows what is common; the specification's own switches
  (`lvlRestart`, `startOverride`, field marks inside a run) need tests of
  their own.
- When measurer and importer disagree, look before fixing the importer: the
  last bold mismatch was the measurer ignoring that toggles cancel between a
  paragraph and a character style.
