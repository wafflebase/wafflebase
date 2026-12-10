# Lessons: iPhone Duo tablet breakpoint

- Simulator Safari resolves `localhost` to `::1` first; Vite listens on
  IPv4 only, so open `127.0.0.1:5173`.
- An iOS app built with the iOS 26 SDK runs in an iPhone-sized window on
  the Duo's inner display; rebuild with Xcode 27.1+ to fill it.
- `simctl io screenshot` needs `--display` on the Duo (two panels) and
  returned black frames after a fold; Device Hub's own Screenshot works.

## Self-review

- Round 1 blocked on 3: sheets `setMobileMode` raced across overlapping
  fold resizes (fixed: queue calls, apply the last mode asked for);
  side panels docked from 641px once `md` moved (fixed: separate `dock`
  breakpoint at 768); a history-restore remount committed an open text
  edit into the restored root (fixed: discard on restore). Minors on the
  mobile store disposal order and share-link writes checked and found
  harmless (`dispose()` only unsubscribes; view mode mounts no editor).
- Moving a global Tailwind breakpoint moves every consumer: audit each
  `md:`/`max-md:` group by what it lays out, not only the shell.
- Impeccable audit (sidebar, index.css, document list): 19/20, no
  P0/P1; dark mode and keyboard order checked at 669px.
- Round 2 did not run: five lenses failed on the account usage limit
  (infra), so it found nothing and counts for nothing. A separate
  code-reviewer pass that round raised chat and notes squeezing at
  640–767 and iOS input zoom at md; both fixed (dock line, fine-pointer
  14px).
- Round 3 (the bound) blocked on 4: slides teardown save could throw past
  `detach()` and committed on the share-link read-only downgrade (fixed);
  the fold effect's preview guard had no test (added); sheet touch
  gestures stop at 640 on an unfolded foldable (deferred: iPad at 768+
  already runs without them; listed as a known limitation).
- A teardown that writes is a new side effect on every path that runs
  that cleanup (restore remount, permission downgrade), not just the one
  it was added for: enumerate the effect's deps before adding a write.
