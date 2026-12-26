# Board stickers: lessons

- **The first element on an empty board moves the viewport.** The fit-on-open
  latch stays open while a board is empty, so the first sticker was framed and
  jumped off the pointer. jsdom tests passed; only a browser drag at the
  clicked point showed it. A tool that places at the pointer has to close the
  latch first.
- **A share-link mount disables the whole dock** because it has no workspace.
  A tool that uploads nothing should key on the editor instead.
- **Agents sharing a contract should not test against its stub data.** The
  placement tests used stub catalogue ids and broke when the real catalogue
  landed. Local fixtures fixed it.
- **Do not store the author's origin in shared content.** The first version
  stored an absolute URL to satisfy the export fetcher. Fixing the fetcher was
  one line, and a stored URL cannot be fixed after release.
- **Large generated assets starve the review panel.** With the SVGs in the diff,
  its bounded input ended before any code. Run `review-panel.mjs` on a diff that
  excludes them.

## Self-review

- Round 1 (SVGs excluded): five lenses passed, test adequacy blocked because no
  test covers the `board-view.tsx` wiring. That component has no test harness;
  the wiring was checked in a real browser and the gap is in the PR's known
  limitations. Fixed from the minor findings: stacked stickers on a double
  click, a finger already down on arming, the canvas menu leaving the tool
  armed, the stored origin, and the generator's silent failure.
- Round 2: the same single block, the same answer. Fixed: the design index still
  described an absolute URL, a double tap stacked two stickers, a run of quick
  clicks placed only one, and the SVG test missed attributes written `a = "b"`.
- Impeccable `harden` and `clarify`: nothing to fix.
