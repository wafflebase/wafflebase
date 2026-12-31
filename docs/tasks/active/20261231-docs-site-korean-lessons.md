# Docs site in Korean: lessons

- **Give the mechanical half to a script.** Anchors, `/ko/` links, and container
  titles were written by `sync-ko.mjs`, so nine parallel translators could not
  disagree on them, and the same script became the CI check.
- **Bold before a Korean particle can break.** CommonMark does not close
  `**이동…**을`, because punctuation sits inside the mark and a letter outside.
  It hit most pages and no translator could see it in the source. Four of them
  found it separately, so it is now a check. Add a noun: `**이동…** 항목을`.
- **Look up UI labels, never translate them.** A table of the app's 5,500
  English/Korean message pairs, split per page, kept labels identical to the
  screen. Where it had several candidates, the feature it came from decided.
- **Fix titles and terms before fanning out.** Terms missing from the glossary
  (provider, thumbnail, self-hosted) came back in two spellings and needed a
  pass afterwards. The app's own word won.
- **Translating is a close read.** It turned up a dead anchor and about ten
  statements that no longer match the app.
