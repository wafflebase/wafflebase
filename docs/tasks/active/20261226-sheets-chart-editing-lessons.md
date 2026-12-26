# Sheets chart editing: lessons

- A URL rewritten with `sed` for a scratch database silently did not match
  (BSD syntax), so `prisma migrate deploy` ran against the dev database. It had
  nothing to apply. Print the database name and stop unless it is the scratch
  one before any migration.
- A panel made of buttons needs its keys kept from the selected object: the
  document-level shortcut hook exempted only text fields, so Backspace on a
  panel button deleted the chart. Tests of single controls did not show it;
  doing the task with the keyboard alone did.
- `parseRef` accepts any text before the digits as a column. Check user input
  against a cell pattern first.
- After adding a CLI command run `pnpm cli build:plugin`, or `verify:fast`
  fails on the generated files.

## Self-review rounds

- Impeccable `harden` + `clarify`: 15 findings. Fixed 13 of them or in part;
  deferred the legend overflow (shared engine); kept "X-axis" in Setup, which
  is Google's name for the column picker.
