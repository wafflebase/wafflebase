# Lessons: footnotes and landscape sections

- Two clients that each create `root.notes` lose the notes of one of them: the
  reference stays, its note is gone. Create the tree before the first note.
- Undo and redo of "add a footnote" bring the note back as it was added. What
  another person typed in it in between is lost. Both sides still converge.
- Yorkie undoes `styleByPath` by giving attributes their old values back. One
  that was not there before stays. Undoing a merge left the start of a section
  on two paragraphs until the store wrote a value that reads as none first.
- A corpus run that got worse can be the measuring page: it laid the whole
  document out in one width, so landscape pages wrapped at the portrait one.
