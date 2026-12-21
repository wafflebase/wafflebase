# Lessons — recents row scroll

- The row renders `null` below three documents, so a plain `useRef` read in a
  mount-only effect can miss the list; a callback ref keyed into effect deps
  attaches exactly when the list mounts.

## Self-review log

