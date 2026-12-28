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
- Round 2 blocked on two more of the same kind, both fixed: a move that waited
  on another move did not re-read the subtree, and rename/delete authorized in
  one workspace could land after the folder had left it. Making a column mutable
  means auditing every write that was authorized by reading it. Trashing a
  document has the same window, but has had it since documents could change
  workspace; left alone here.
- Round 3 had no blocking findings. Fixed from its minor ones: a `null`
  workspace was a 500, the move had no cycle guard of its own, and the `409` and
  move-with-rename had no test. Left: a source webhook filtered on the moved
  folder keeps its id, as it already does when the folder is deleted.
