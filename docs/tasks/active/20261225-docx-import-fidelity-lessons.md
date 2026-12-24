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
- When measurer and importer disagree, look before fixing the importer: the
  last bold mismatch was the measurer ignoring that toggles cancel between a
  paragraph and a character style.
