# Agent usability pass

Source: `/impeccable critique` of the bot-member journey (23/40,
`.impeccable/critique/2026-11-29T03-39-52Z__packages-frontend-src-app-workspaces-bots.md`).
Scope chosen: every P1 and P2; "Just me" bots stay visible to everyone but
say whether they will answer. Added mid-task: keep listen-mode approvals to
a minimum.

## Items

- [x] Mentions that go nowhere (P1)
  - [x] `useWorkspaceBots` hook shares `['workspaces', id, 'bots']` with
        Settings → Bots
  - [x] Mention listbox: a bot row says Listening / Offline / owner-only
  - [x] Composer notice: a drafted mention (or a DM) of a bot that will not
        act says why — not yours to ask, or not connected
  - [x] Document-comment mentions leave bots out (comments feed no task)
- [x] Dead "On a server" path (P1)
  - [x] Folded behind a "Pair a script instead" disclosure that says no
        always-on runner ships yet
- [x] Hosts can be seen and disconnected (P1)
  - [x] `DELETE /workspaces/:ws/bots/:botId/hosts/:apiKeyId` (owner or
        workspace owner; revokes that host's key)
  - [x] Host rows under each bot with status and Disconnect
  - [x] Docs + CLI copy now point at UI that exists
- [x] Claude Code handoff (P2)
  - [x] Copy the whole `/wafflebase:listen CODE` line, button confirms
  - [x] Countdown expiry; expired state re-evaluates
  - [x] Prerequisites line (plugin + CLI signed in to this server) + docs link
  - [x] A listening bot opens to a success state, no code minted; "Message
        <bot>" opens the DM
  - [x] Offline hint: resume with `/wafflebase:listen <bot>`
  - [x] listen skill: pair HTTP_ERROR also names the server mismatch case
- [x] Bots out of Members (P2)
  - [x] Members table lists people; a line points to Bots
  - [x] Channel members dialog counts people and bots separately
  - [x] DM picker labels bots
- [x] Listening uses the `success` token
- [x] Listen approvals minimized: approving `agent pair` is the listen
      consent; `--version` / `--help` / `agent list` never ask
- [x] Design docs: chat.md § Bot Members, agent-runner.md, claude-plugin.md
- [x] Tests, `pnpm verify:fast`, browser check

## Review

- Backend: `DELETE /workspaces/:ws/bots/:botId/hosts/:apiKeyId` (+3 specs).
- Frontend: `bot-status.ts` gains `botStatus` (no live host = not
  connected), `botReach`, `unansweredBotNotices`, `dmBotIds`;
  `ConnectBotDialog` split out with listening / code / paired views; host
  rows + Disconnect; Members table lists people only; channel count says
  people and bots; DM picker labels bots; comment mentions skip bots.
- Plugin guard: a fresh `/wafflebase:listen CODE` went from up to three
  prompts (version check, pairing, first poll) to one.
- Browser (local dev, real CLI): created a bot, paired it with
  `agent pair` (dialog showed *Paired*), one `agent next` (*Listening*,
  row and host row green), Connect on a listening bot minted no code,
  *Message* opened the DM, the `@` list showed Listening then Offline, and
  the composer said "offline, will pick this up" before sending. Test bot
  deleted afterwards.
- Not covered: a viewport under 500px (the Chrome floor); the two-hour
  approval cap is unchanged.
