# Lessons: widening the PPTX corpus

- The Common Crawl index is a poor source of Korean decks: 327 blocks of
  `*.kr` held one PPTX. One deck per public GitHub owner gave 54 in two minutes.
- A fixture written from the reader's own understanding of a format proves
  nothing. The MTX test font had the same wrong field order as the reader, so 28
  tests passed while 213 of 214 real fonts were refused. Try one real file first.
- One source of decks hides whole classes of bugs: Canva does not compress its
  fonts, has no links, and never uses table styles.
- `docProps/thumbnail.jpeg` is slide 1 as PowerPoint drew it: a free reference,
  though sometimes stale or blank.
- Fixing one bug can uncover the next: once fonts loaded, a duplicated bold part
  turned bold text regular. Repaint and look again after each fix.
