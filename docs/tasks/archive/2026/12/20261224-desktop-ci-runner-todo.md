# Desktop CI: stop failing when GitHub has no Mac

`verify-desktop (macOS)` failed CI whenever GitHub had no Mac free. Of 19 runs
that ended this way, 11 had the desktop gate closed, 7 were full runs that did
not touch `packages/desktop`, and 1 changed it.

- [x] Tried: `continue-on-error` plus a job that reads the jobs API. Dropped, see
      the lessons
- [x] Ask for a Mac only when `packages/desktop` changed, else no-op on Ubuntu
- [x] Tests for `desktopChanged` and the ci.yml wiring

## Review

A desktop change during a shortage still fails and needs a re-run. Full runs
that leave the package alone no longer check it on macOS; Windows still does.
