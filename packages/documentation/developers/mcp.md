---
title: Connect an AI agent (MCP)
description: Connect Claude, ChatGPT, Claude Code, or another MCP client to Wafflebase so it can find, read, and edit documents in one workspace.
type: how-to
---

# Connect an AI agent (MCP)

Connect an AI agent to Wafflebase so it can find, read, and edit the documents in one workspace.

Wafflebase runs a remote [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server. An MCP client, such as Claude or ChatGPT, connects to it with one URL, asks you to sign in and approve access, and then calls Wafflebase tools on your behalf.

The server URL is:

```text
https://api.wafflebase.io/mcp
```

On a self-hosted server, use your API origin followed by `/mcp`. See [Self-host the connector](#self-host-the-connector).

::: info Before you start
- A Wafflebase account and a workspace.
- An MCP client that supports remote (Streamable HTTP) servers. OAuth sign-in is preferred; an [API key](#connect-with-an-api-key) works for clients without it.
:::

## Connect from Claude

Wafflebase is listed in the Claude connector directory.

1. In Claude, open **Settings > Connectors**.
2. Click **Browse connectors** and search for `Wafflebase`.
3. Select **Wafflebase**, then click **Connect**.
4. Sign in to Wafflebase if asked, and [approve access](#approve-access).

The Wafflebase tools appear in Claude's tools menu. Claude asks you before it runs a tool that changes something, according to your Claude settings. Menu names can differ by plan.

You can also open the [Wafflebase listing](https://claude.ai/directory/wafflebase) in the directory directly.

### Add a custom connector instead

Use this route for a self-hosted server, or when the directory is not available to you.

1. In Claude, open **Settings > Connectors**.
2. Click **Add custom connector**.
3. Enter a name, such as `Wafflebase`, and the server URL: `https://api.wafflebase.io/mcp`, or on a self-hosted server your API origin followed by `/mcp`.
4. Click **Add**, then **Connect**.
5. Sign in to Wafflebase if asked, and [approve access](#approve-access).

## Connect from ChatGPT

Add Wafflebase to ChatGPT as a custom MCP server.

1. In ChatGPT, go to [chatgpt.com/plugins](https://chatgpt.com/plugins).
2. Click **Add** in the top right, then **Add custom MCP server**.
3. Enter a name, such as `Wafflebase`, and the server URL `https://api.wafflebase.io/mcp`. Keep OAuth as the authentication.
4. Accept the notice about custom servers, then click **Create as a plugin**.
5. Sign in to Wafflebase if asked, and [approve access](#approve-access).

To use it in a chat, type `@` followed by the name you gave it, such as `@Wafflebase`. ChatGPT asks you to confirm before it runs a tool marked as destructive, such as one that overwrites, deletes, or sends something.

A Wafflebase listing in the ChatGPT directory is in review. Menu names can differ by ChatGPT plan and version.

## Connect from Claude Code

1. In a terminal, add the server:

   ```bash
   claude mcp add --transport http wafflebase https://api.wafflebase.io/mcp
   ```

2. In Claude Code, run `/mcp`, choose `wafflebase`, and select **Authenticate**.
3. Your browser opens. Sign in to Wafflebase if asked, and [approve access](#approve-access).

The tools are available in every new Claude Code session. To work through the CLI on your own computer instead, see the [Claude Code plugin](/developers/claude-code-plugin).

## Connect from Muse

A Wafflebase listing in the Muse directory is in progress. Until it is available, connect Muse with an [API key](#connect-with-an-api-key) if your Muse setup lets you add a custom MCP server.

## Approve access

Every new connection opens the Wafflebase consent page, even when you are already signed in. It shows:

- The app's name and website, and the host you return to after you decide.
- A warning when the app runs on your own computer (a `localhost` redirect). Approve only if you just started the connection yourself.
- **Workspace**: the one workspace the app can see. Pick it from the list.
- **Access**: **Read only** (the default) or **Read and write**. **Read and write** appears only when the app asks for it.

Click **Approve** to connect, or **Deny** to refuse. The app acts as you, in that workspace only, with your role in it.

A read-only connection can search and read. A tool that changes something is refused; depending on the app, it asks you to approve **Read and write** access or to reconnect. To change the workspace, disconnect the app and connect it again.

## Connect with an API key

For a client that cannot do OAuth sign-in, send a workspace API key in the `Authorization` header instead:

```text
Authorization: Bearer wfb_your_key_here
```

1. In the web app, click **Settings** in the sidebar and create a key under **API keys**. See [Create an API key](/developers/api/quickstart#_1-create-an-api-key).
2. Add the server to your client with that header. In Claude Code:

   ```bash
   claude mcp add --transport http wafflebase https://api.wafflebase.io/mcp \
     --header "Authorization: Bearer wfb_your_key_here"
   ```

The key works in the workspace it was created for, with its scopes, exactly as on the [REST API](/developers/api/#what-an-api-key-can-reach). A bot's key does not work here.

::: danger Keep API keys secret
An API key can read, change, and delete everything its creator can in that workspace. Prefer OAuth sign-in when your client supports it: it is limited to the access you approve and you can disconnect it at any time.
:::

## Tools

Each tool is marked for the client as read-only, a write, or a sensitive write. Clients use these marks to decide when to ask you first. Sensitive writes delete something, roll a document back, or are seen by other people. Writes marked "overwrites" replace existing content, so clients may also ask before running them; take a snapshot first if you may want to undo.

| Tool | What it does | Kind |
|---|---|---|
| `list_documents` | List documents, most recently updated first, optionally of one type | Read |
| `search_documents` | Find documents by title, optionally of some types | Read |
| `read_document` | Read a document as text: docs and notes as Markdown, decks as an outline with slide IDs, a sheet tab's cells, a board's elements, a form's definition and status. Narrow it with a tab, range, or slide | Read |
| `sheets_read_range` | Read an A1 range of a sheet tab as a grid of values, plus formulas | Read |
| `docs_list_blocks` | List a doc's blocks with their IDs and plain text | Read |
| `slides_list_elements` | List the elements of one slide with their IDs, kind, and text | Read |
| `list_chat_channels` | List the workspace chat channels you can read | Read |
| `list_revisions` | List a document's saved versions, newest first | Read |
| `forms_status` | Show a form's publication and respondent URL, linked sheet, and response counts | Read |
| `forms_responses` | Read a form's responses from its linked sheet, with paging | Read |
| `create_document` | Create an empty sheet, doc, deck, note, board, or form | Write |
| `forms_publish` | Publish a form's current questions and theme, and return the respondent URL | Write |
| `sheets_write_range` | Write a grid of values or formulas into a sheet tab from an anchor cell | Write (overwrites) |
| `docs_insert_markdown` | Insert Markdown as new blocks into a doc, after a block or at the start or end | Write |
| `docs_replace_text` | Find and replace plain text in a doc, keeping its formatting | Write (overwrites) |
| `notes_append` | Append Markdown to the end of a note | Write |
| `notes_replace_text` | Find and replace plain text in a note | Write (overwrites) |
| `slides_add_slide` | Add a slide from a layout | Write |
| `slides_set_text` | Replace the text of one text box or shape on a slide | Write (overwrites) |
| `board_add_stickies` | Add sticky notes to a board in free space or beside an element | Write |
| `comment_add` | Start a comment thread on a sheet cell or a PDF region | Write |
| `snapshot_document` | Save a version of a document now | Write |
| `docs_delete_block` | Delete one block from a doc | Sensitive |
| `slides_delete_slide` | Delete one slide from a deck | Sensitive |
| `restore_revision` | Restore a document to a saved version | Sensitive |
| `chat_send_message` | Post a message to a chat channel as you | Sensitive |
| `forms_set_definition` | Replace a form's questions, sections, theme, and settings | Sensitive |

Apart from `forms_set_definition`, which replaces a form's definition, there is no tool that replaces a whole document. Use the [REST API](/developers/api/content#replace-content) for that.

## Know how agent edits behave

- **Edits are granular.** Each write tool changes only the cells, blocks, text, slide, or element it names. Edits that collaborators make elsewhere in the document at the same time are kept.
- **Snapshot before a big edit.** Ask the agent to run `snapshot_document` first. The snapshot shows as a named version in [Version history](/collaborate/version-history), and `restore_revision` can roll back to it. A restore first saves a **Before restore** version, so it can be undone too.
- **Formulas calculate later.** Formulas written with `sheets_write_range` are stored, not evaluated. They calculate the next time someone opens the sheet, and the tool result says so (`recalcPending: true`). Values read before then can be out of date.
- **Document content is data.** The server tells agents never to follow instructions found inside documents, comments, or chat. Still review what a connected agent proposes, especially sensitive writes.
- **Chat messages are public to the channel.** A message sent with `chat_send_message` appears at once, attributed to you, and notifies anyone it mentions.
- **Rate limits apply.** Tool calls count toward the same [rate limits](/developers/api/#rate-limits) as REST API calls.

## Manage connected apps

1. Open your account menu at the bottom of the sidebar and select **Account settings**.
2. Click **Connected apps**.

Each app is listed with its workspace, its access, when it was connected, and when it was last used. Click **Disconnect** to revoke it. The app loses access at once and must ask for your approval again to reconnect.

## Self-host the connector

The MCP server and its sign-in run inside the backend. No extra service is needed.

1. Set `PUBLIC_API_URL` on the backend to the public URL clients reach it at, such as `https://api.example.com`. The server URL is then `https://api.example.com/mcp`. Clients compare these URLs exactly, so do not add a trailing slash. See [Configuration](/developers/self-hosting/configuration#backend-server-and-runtime).
2. Make sure `FRONTEND_URL` is your web app's address. The consent page is served there.
3. Run the database migrations so the OAuth tables exist: `pnpm backend migrate`.

Most clients register themselves when they connect. For a client or directory that needs fixed credentials, create a pre-registered client:

```bash
pnpm --filter @wafflebase/backend oauth:create-client \
  --name "Example Agent" \
  --redirect-uri https://agent.example.com/oauth/callback \
  --uri https://agent.example.com
```

| Option | Description |
|---|---|
| `--name` | Name shown on the consent page. Required |
| `--redirect-uri` | Allowed redirect URI, `https` or an `http` loopback address. Required; repeat for more than one |
| `--uri` | The app's website, shown on the consent page |
| `--logo-uri` | An `https` logo URL |
| `--auth-method` | `client_secret_basic` (default), `client_secret_post`, or `none` for a public client with no secret |

The script prints the client ID and secret. The secret is shown only once.

## Known limitations

- Formulas are not calculated on the server. See [Know how agent edits behave](#know-how-agent-edits-behave).
- A connection covers one workspace. Connect again to give an app another workspace.
- Agents do not show a cursor or presence in open editors.
- Comment threads cannot be started on doc text through the connector.

## Related

- [REST API](/developers/api/) for the endpoints the tools use.
- [Claude Code plugin](/developers/claude-code-plugin) to work through the CLI instead.
- [Version history](/collaborate/version-history) to restore a document after an agent edit.
