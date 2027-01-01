# Docs and comparison pages: January 2027 refresh

Bring the docs site and the homepage comparison pages up to date with the
code at `e5518f3d0` and with the competitors' own pages.

## Plan

- [x] Re-check every Google Workspace, ONLYOFFICE and Notion claim on the
      vendor's own site; update notes, verdicts and sources together
- [x] Add the "Hangul files" and "Single sign-on and audit log" rows
- [x] Correct our own claims (comments are not in every editor; 446 functions)
- [x] Audit the docs pages against the code; fix English and Korean together
- [x] Remove the three board images that contradict the new dock
- [x] `pnpm verify:fast`, the docs build and `sync-ko.mjs --check`
- [ ] Merge the PR

## Not in this change

- Retaking screenshots: most predate the board dock (#1312) and the phone
  reading mode (#1382). Separate task.
- The iOS share sheet: in the code, not confirmed in the App Store build.
