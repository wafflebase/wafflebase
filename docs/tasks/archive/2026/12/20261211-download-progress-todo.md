# Download progress — show and confirm multi-file downloads

Multi-file download (`handleBulkDownload` in `document-list.tsx`) awaits each
file's whole blob and clicks `<a download>` with no progress, no success
state and no retry. Per platform:

- **Browser**: every `a.click()` after the first `await` runs without user
  activation, so Chrome asks for the "multiple downloads" permission and
  silently drops files until the user allows it.
- **macOS app**: `on_download` saves to `~/Downloads` silently; `Finished`
  is only logged, so the page never learns the outcome.
- **iOS app**: `dirs::download_dir()` is `$HOME/Downloads` inside the app
  container and Info.plist lacks `UIFileSharingEnabled`, so saved files are
  invisible in the Files app.

## Contract between frontend and shell

- The shell's `__WAFFLEBASE_DESKTOP__` marker gains `downloadEvents: true`.
  Older shells lack it; the page then treats "save requested" as done.
- On `DownloadEvent::Finished` the shell runs, in the window that started
  the download:
  `window.dispatchEvent(new CustomEvent('wafflebase:download-finished',
  { detail: { url: "<request url>", success: true|false } }))`.
  No filesystem path is sent to the remote origin.
- The page matches `detail.url` to the `blob:` URL it clicked.

## Plan

- [x] Frontend (`packages/frontend`)
  - [x] `download-queue.ts`: items `pending | downloading | saving | done |
        error`, streamed byte progress from `Content-Length`, retry.
  - [x] Browser, 2+ files: zip them (jszip) into one save.
  - [x] Shell with `downloadEvents`: per-file saves confirmed by the event;
        without it, `done` on click.
  - [x] Show downloads in the existing upload panel.
  - [x] Unit tests.
- [x] Shell (`packages/desktop/src-tauri`)
  - [x] Dispatch `wafflebase:download-finished` from `Finished`.
  - [x] `downloadEvents: true` in the marker.
  - [x] iOS: save to `Documents/`, add `UIFileSharingEnabled` +
        `LSSupportsOpeningDocumentsInPlace`.
  - [x] Rust tests; README + `docs/design/desktop-app.md` updated.
- [x] `pnpm verify:fast`, `cargo test`, /self-review, one PR (#1270).

## Review

Two agents built the frontend and the shell in parallel against the
contract above, then one PR (#1270). Self-review ran its three rounds; each
blocking finding was fixed (lessons file). The phone Before → After and an
Impeccable polish pass drove the header wording, the "waiting for the rest"
caption and the 8 s auto-dismiss. Not verified on a device: the macOS event
round trip and files in Files › On My iPhone.
