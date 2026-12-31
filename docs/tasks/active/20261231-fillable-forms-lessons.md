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
