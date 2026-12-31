# Homepage navigation and docs language

**Goal:** the site's main paths work for a signed-in reader and in Korean.

**Done when:** Features and Agents open their homepage section from any public
page, signed in or not; every docs link opens in the UI language; both are
checked in a browser.

## Found

- `HomeOrRedirect` ignored the hash, so `/#features` and `/#agents` sent a
  signed-in reader to their workspace.
- Docs links were English constants. `docs-site.md` recorded that as a choice
  when the Korean edition shipped; it is reversed here.
- On wafflebase.io, signed out too, the demo sheet took focus as it loaded and
  pulled the page from the section back to the demo.
- On a server without the demo documents, the demo section collapsed after the
  scroll, which ended 962px past Features.
- `/templates` and `/t/:id` kept the previous page's tab title.

## Plan

- [x] Failing tests, then fixes, for each of the above
- [x] Browser check with a stub backend: templates, compare, footer, Back
- [x] All 29 Korean docs URLs answer 200 in Korean, with their anchors
- [x] `pnpm verify:fast`
- [x] Self-review (1 round, clean), phone and keyboard pass, PR

## Left alone

- The logo links to `/`, which still opens the workspace for a signed-in
  reader.
- `/privacy`, `/terms` and `/support` are English only.
