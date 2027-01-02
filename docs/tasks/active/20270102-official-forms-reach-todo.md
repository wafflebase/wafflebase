# Official forms: readable in dark mode, found by search

## White page in dark mode

Official forms and other documents imported from Hangul could not be read in
dark mode: their text is stored as `#000000` and the page was `#2b2b2b`
(1.48:1). Seen on the public template preview.

- [x] Find the cause (stored colors made for white paper on a dark page)
- [x] Keep the page white for a document from Hangul, the surroundings dark
- [x] Tone the white down, so that it does not glare (the maintainer's point)
- [x] Keep the switch to the document's own frame: slides read the same theme
- [x] Tests through the real editor; the design doc
- [x] Compare a published form before and after in a browser

Not in scope: DOCX imports have the same literal black
(`docs/design/docs/docs-named-styles.md`), and gallery thumbnails have a light
margin baked into the picture.

## Template pages for crawlers

`/templates` and `/t/:id` answered 404 on GitHub Pages and there was no
sitemap, so no form could be found by search or show its own link preview.

- [x] A page per public listing, `sitemap.xml` and `robots.txt` at deploy time
- [x] A daily rebuild; pages of withdrawn listings removed
- [x] Tests for the pages, the API walk and the cleanup step
- [x] A real build against the live API, served as GitHub Pages does
- [x] Self-review (three rounds)
- [ ] After the deploy: register the sitemap with Google and Naver (maintainer)
