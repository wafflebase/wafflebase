# Retake the docs screenshots that no longer match the app

Most images in `packages/documentation/public/images/` dated from #1177 and
#1262, before the board tool dock (#1312), the phone reading mode and bottom
bar (#1382), and the move of Data sources from the sidebar to Settings.

## Plan

- [x] Run an isolated local stack with sample data only
- [x] Retake the board images and put the three removed ones back in
      `board/draw.md` and `board/index.md`
- [x] Retake the phone images of start, docs, slides, notes and sheets
- [x] Compare every other image with the running app and retake what differs
- [x] Walk through the phone steps in `start/phone.md` at 393x659
- [x] Correct alt text in English and Korean
- [x] `sync-ko.mjs --check`, the docs build and `pnpm verify:fast`
- [x] Merge the PR

## Kept as they were

- The ten `forms/` images: the builder still looks the same.
- `start/ios-change-server.png`: the picker page changed only its viewport tag.
- `start/overview-documents-list.png`: no page shows it.

## Known limitations

- `start/ios-ipad-layout.png` is Chromium at the iPad's size, not a device.
- In `developers/self-hosting/sign-in-providers.png` the Google button comes
  from a patched `/auth/providers` answer; no Google client was configured.
