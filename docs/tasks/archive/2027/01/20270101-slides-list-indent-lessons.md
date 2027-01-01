# Keep list markers clear of large text — Lessons

- An indent in px next to text in pt is only right at one size. Slides reuse
  the Docs engine at two to five times its text size, so constants tuned there
  need a look at slide sizes.
- The indent depends on the *painted* size. The PPTX exporter scales blocks
  first, so the indent has to be worked out before that, not after.
- An indent belongs to the list, not to the item: sizes differ between levels.
- "No margins" in a PPTX file means something. The round-trip test caught an
  export that spelled out margins for imported lists too.
