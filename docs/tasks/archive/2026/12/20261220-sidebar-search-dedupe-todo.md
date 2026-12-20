# Sidebar search dedupe — todo

The quick switcher (#1323) added a "Search ⌘K" row to the app sidebar.
Chat still showed its own "Jump to… ⌘K" button opening the same dialog,
and the documents list's box read "Search documents", so three controls
on two pages looked like one feature.

## Plan

- [x] Chat: drop the channel list's "Jump to…" button (same
      `quickSwitcher.open()` as the sidebar row). Mod+K and Alt+↑/↓ stay.
- [x] Chat: keep the shortcut sheet reachable — a quiet footer row in the
      channel list (fine pointer only), Mod+/ beside it.
- [x] Documents: keep the list box (full results, scope bar, `?q=`
      target of "Show all matching documents") but name it for what it
      does: "Find documents by title" / "제목으로 문서 찾기".
- [x] Phone: confirm the chat list still reaches the switcher via the
      site header's sidebar trigger → Search row.
- [x] Update tests (channel-list, chat-page) and
      `docs/design/quick-switcher.md` § Entry points.
- [x] `pnpm verify:fast`; browser check; Before → After at 393×659.

## Review

- Chat list: "Jump to…" gone; "Keyboard shortcuts ⌘/" footer row on a fine
  pointer. Phone chat list reaches Search through the site header's
  sidebar trigger (screenshot at 393×659).
- Documents: placeholder now "Find documents by title".
- chat-page.test.tsx: the removed "no Jump to" test had been absorbing the
  previous test's unmount (RTL cleanup ran after `vi.clearAllMocks`), so
  the focus-restore test's unregister count leaked. afterEach now calls
  `cleanup()` before clearing mocks.
- User docs (chat.md, chat-catch-up.md) point at sidebar Search.
- `pnpm verify:fast` green.
