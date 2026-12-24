# DOCX import fidelity: lessons

- A permissive stub hides a policy failure: the measuring uploader accepted
  every image, so the five aborted imports only showed once it enforced the
  backend's MIME allowlist.
- Compare against an independent read of the source, and check the pairing
  first: merged table cells broke it for 33 files, nearly all Korean, which
  would have skewed the result.
- When measurer and importer disagree, look before fixing the importer: the
  last bold mismatch was the measurer ignoring that toggles cancel between a
  paragraph and a character style.
