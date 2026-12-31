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

## Self-review rounds

- Round 1 (panel, on the diff without the translated pages): 1 blocking. The
  parity test ran only in `scripts:tests`, which a docs-only change does not
  select, so the change most likely to break parity skipped it. It is now its
  own lane. Also fixed: Korean `llms.txt` title and links, a link
  inside a heading losing `/ko/`, one missing label hiding other reports.
  Rejected: "the logo drops Korean readers onto the English docs". VitePress
  does not prefix `logoLink` with `base`, so it opens the product homepage;
  the suggested `/ko/` would be a 404.
- Round 2: all six lenses approved, 0 blocking. Fixed the cheap minors: the
  desktop download-link test covers the Korean page, and an unused constant
  and two stale comments are gone. The rest is in the PR's known limitations.
