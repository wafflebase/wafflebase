# Lessons — Fillable public forms through MCP

- **"Filled without an error" is not "filled in the right place".** The first
  run put the special terms inside clause 7 and reported success; only looking
  at the page showed it. A fill must refuse an ambiguous place, and a trial must
  end with a look at the rendered page.
- **Try a format on the hard cases before writing it down.** Text before and
  after a blank looked sufficient until a line with two dates was checked.
- **Do not let a script write results beside its inputs under the same name.**
  The trial overwrote its own job files with `.json` output.
- **Unit tests do not show cost.** Every test of the writer passed while a real
  form took four seconds. Run the largest real input through the real server
  before calling a write path done.
- **A default `omit` turns a missing read into a silent no.** With `fieldList`
  omitted globally, code that read it off the row saw "no list" and no error.
  Give such a column one accessor and use only that.
- **Ask how large the data can get before choosing where it lives.** Ten forms
  as files looked natural beside the existing templates; the plan was 300,000.
  The user moved them out after the pull request was open. For anything that is
  collected rather than written, ask for the expected number at design time.

## Self-review log

Three rounds, the bound. Every code finding that blocked is fixed.

- Round 1: page count taken from the export itself, a cap on returned link
  uses, unknown keys no longer repeated in an error, field lists written by
  `seed:templates`, the class of `docs_export_pdf`, and missing tests.
- Round 2: a choice half struck by hand kept its line; a row of a value is
  limited in width as lists are.
- Round 3: no code blocked. A failed PDF is no longer reported as a dead link,
  a removed strike takes its style with it, and the size limit counts unknown
  fields too.
- UI: only two labels on the audit log page changed (`clarify`): the Korean one
  now says 다운로드, as the rest of the app does.
