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
