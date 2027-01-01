# Docs and comparison refresh: lessons

- A UI change that touches no docs leaves the help pages wrong on every
  device it changed. #1312 and #1382 were most of this refresh. Grep
  `packages/documentation` for the old labels in the PR that renames them.
- Our own column goes stale as fast as the competitors'. Re-check both when
  the comparison date moves.
- Leave a comparison row out when the vendor does not state the fact
  (Google and Hangul files), rather than infer a "no".
- In Korean pages, `**항목…**를` does not render as bold: the closing `**`
  follows punctuation and touches a letter. Write `**항목…** 항목을`.

## Review rounds

- Round 1 (independent reviewer, diff against the code): 6 blocking, 6 minor,
  all confirmed in the source and fixed. The main miss: a header action read
  from the desktop slides layout does not exist in the phone layout. Check
  the component the phone actually mounts.
- The multi-lens panel (`spec-to-pr.mjs review`) was not run.
- PR review (CodeRabbit, 36 comments on about 20 points): all confirmed in
  the code and fixed. Most were one pattern: a step written for the default
  state ("tap **Edit**", "opens in the preview") that is wrong once a saved
  preference or a blank document changes that state. Look for the stored
  preference before writing what a page "opens" as.
- CodeRabbit left four threads open after the fix because each fix covered
  only part of the finding. Re-read the whole finding, and the lines around
  the edit, before answering "fixed".
