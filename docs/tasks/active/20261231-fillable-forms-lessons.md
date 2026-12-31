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

## Self-review log

- Round 1: `docs` blocked, saying the feature does not exist; disputed, as that
  lens saw only the documentation hunks. Fixed from the non-blocking findings:
  page count taken from the export itself, a cap on returned link uses, unknown
  keys repeated in an error, `seed:templates` skipping field lists, the class
  of `docs_export_pdf` in `remote-mcp.md`, and missing tests.
- UI: only two labels on the audit log page changed (`clarify`): the Korean one
  now says 다운로드, as the rest of the app does.
- Round 2: the round 1 dispute was upheld. `correctness` blocked on a choice
  half struck by hand, whose line was never removed; fixed with a test. A row
  of a value is now limited in width as lists are.
