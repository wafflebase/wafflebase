# Lessons: move a folder to another workspace

- "Folder permission" read as an access permission when offered as a choice.
  Folders have none; they only have an author, who may move and delete. Name
  the concrete consequence (whose documents move, who loses access) instead.
- A list view cannot derive its workspace from its rows: a view with only
  folders has no document to read it from.
- A row lock does not stop a writer that already passed its check; it only
  delays it until after the change. Adding `FOR UPDATE` widened that race from
  milliseconds to the length of the move. The waiting writer has to re-read
  after it gets through.

## Self review

- Round 1 blocked on two findings, both right and both fixed: the bulk
  sample-key drop was covered by an operation count only, and a filing write
  racing the move could strand a document between workspaces.
