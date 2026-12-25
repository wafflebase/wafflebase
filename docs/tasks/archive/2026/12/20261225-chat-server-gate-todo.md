# Enforce the workspace chat setting on the server

`Workspace.chatEnabled` (#1349) only hid chat in the web app. The chat API,
the MCP tools, the CLI's bot commands and the share extension still worked in
a workspace with chat off, and chat notifications were still written.

## Plan

- [x] `ChatDisabledException`: 403, `message` for web / share / MCP, plus the
      `error: { code: CHAT_DISABLED }` envelope the CLI forwards
- [x] Gate `ChatChannelService.resolve` and a new `assertChatMember`; keep
      `assertWorkspaceMember` for non-chat callers (comment reports, folders)
- [x] Bot tasks: refuse `next` and `reply`; claim nothing if chat goes off
      during a poll; keep `complete`
- [x] Share extension: empty channel list, so folders still load
- [x] Notifications: chat writers reach nobody while chat is off
- [x] Tests: unit, plus an e2e sweep of every registered chat route, API key,
      MCP tools, bot, share, notifications; each off and back on
- [x] Docs: design, backend README, user docs, listen skill

## Out of scope

- The per-user `/chat/stream`, presence and recent-emoji routes name no
  workspace and carry no messages; they stay open.
- "Most discussed" in workspace analytics still counts past channel shares.
- Bell rows written before chat went off stay in the bell.
