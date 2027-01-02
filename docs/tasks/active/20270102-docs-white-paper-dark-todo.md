# White page for Hangul documents in dark mode

Official forms and other documents imported from Hangul could not be read in
dark mode: their text is stored as `#000000` and the page was `#2b2b2b`
(1.48:1). Seen on the public template preview.

- [x] Find the cause (stored colors made for white paper on a dark page)
- [x] Keep the page white for a document from Hangul, the surroundings dark
- [x] Keep the switch to the document's own frame: slides read the same theme
- [x] Tests through the real editor; the design doc
- [x] Compare a published form before and after in a browser
- [ ] Self-review, PR

Not in scope: DOCX imports have the same literal black
(`docs/design/docs/docs-named-styles.md`), and gallery thumbnails have a light
margin baked into the picture.
