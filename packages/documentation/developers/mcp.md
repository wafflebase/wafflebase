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
| `slides_list_layouts` | List a deck's layouts and its slide size, which element positions use | Read |
| `slides_lint` | Check a deck for overflowing text, off-slide or overlapping elements, low contrast, and small text | Read |
| `comments_list` | List the comment threads on a sheet, doc, or PDF, open ones by default | Read |
| `list_templates` | List the workspace's templates, or the public gallery | Read |
| `list_chat_channels` | List the workspace chat channels you can read | Read |
| `list_revisions` | List a document's saved versions, newest first | Read |
| `forms_status` | Show a form's publication and respondent URL, linked sheet, and response counts | Read |
| `forms_responses` | Read a form's responses from its linked sheet, with paging | Read |
| `create_document` | Create an empty sheet, doc, deck, note, board, or form, optionally in a folder | Write |
| `copy_document` | Copy a document into the same folder as "*title* (copy)" | Write |
| `create_from_template` | Create a document from a template, optionally in a folder | Write |
| `forms_publish` | Publish a form's current questions and theme, and return the respondent URL | Write |
| `sheets_write_range` | Write a grid of values or formulas into a sheet tab from an anchor cell | Write (overwrites) |
| `sheets_format_range` | Set bold, colors, alignment, number format, and borders on a range | Write (overwrites) |
| `sheets_set_dimensions` | Set column widths and row heights, and freeze header rows or columns | Write |
| `sheets_add_tab` | Add an empty tab to a sheet | Write |
| `sheets_rename_tab` | Rename a sheet tab | Write |
| `sheets_add_chart` | Add a bar, line, area, pie, or scatter chart of a range | Write |
| `sheets_add_conditional_format` | Add a conditional formatting rule to a range | Write |
| `sheets_insert_image` | Place an image over a sheet tab at a cell | Write |
| `docs_insert_markdown` | Insert Markdown as new blocks into a doc, after a block or at the start or end | Write |
| `docs_replace_text` | Find and replace plain text in a doc, keeping its formatting | Write (overwrites) |
| `notes_append` | Append Markdown to the end of a note | Write |
| `notes_replace_text` | Find and replace plain text in a note | Write (overwrites) |
| `slides_add_slide` | Add a slide from a layout | Write |
| `slides_set_text` | Replace the text of one text box or shape on a slide | Write (overwrites) |
| `slides_add_element` | Add a text box, shape, or image to a slide | Write |
| `slides_set_notes` | Replace one slide's speaker notes | Write (overwrites) |
| `slides_duplicate_slide` | Copy a slide, with its elements and notes, right after it | Write |
| `slides_move_slide` | Move a slide to another position | Write |
| `board_add_stickies` | Add sticky notes to a board in free space or beside an element | Write |
| `comment_add` | Start a comment thread on a sheet cell or a PDF region | Write |
| `comment_reply` | Reply to a comment thread as you | Write |
| `comment_resolve` | Resolve a comment thread, or reopen it | Write |
| `snapshot_document` | Save a version of a document now | Write |
| `docs_delete_block` | Delete one block from a doc | Sensitive |
| `slides_delete_slide` | Delete one slide from a deck | Sensitive |
| `sheets_delete_tab` | Delete a sheet tab with its cells, charts, and images | Sensitive |
| `restore_revision` | Restore a document to a saved version | Sensitive |
| `chat_send_message` | Post a message to a chat channel as you | Sensitive |
| `forms_set_definition` | Replace a form's questions, sections, theme, and settings | Sensitive |

Apart from `forms_set_definition`, which replaces a form's definition, there is no tool that replaces a whole document. Use the [REST API](/developers/api/content#replace-content) for that.

## Build documents with an agent

Ask the agent in plain words. These are the tools it reaches for.

::: tip Let the agent read these docs
These docs are also published as plain Markdown for agents. [llms.txt](https://wafflebase.io/docs/llms.txt) lists every page, [llms-full.txt](https://wafflebase.io/docs/llms-full.txt) holds all of them in one file, and any page's Markdown is at its URL with `.md` on the end, for example `https://wafflebase.io/docs/developers/mcp.md`.
:::

### Start from a template or a copy

`list_templates` finds a template, and `create_from_template` makes a document from it. `copy_document` duplicates an existing document. Both, like `create_document`, return the new document's ID and a `url` that opens it in the browser.

### Work through comments

`comments_list` shows the open threads, with the cell, quoted text, or PDF page each one is on. The agent can make the change, then `comment_reply` to say what it did and `comment_resolve` to close the thread. Replies and resolves notify the thread's participants, as in the editor.

### Finish a sheet

After writing data, the agent can format the header with `sheets_format_range`, size columns and freeze the header row with `sheets_set_dimensions`, and add a chart with `sheets_add_chart`. `sheets_add_conditional_format` highlights cells that meet a condition.

### Build a deck

1. `slides_list_layouts` returns the deck's layouts and its slide size.
2. `slides_add_slide` adds a slide from a layout, and `slides_set_text` fills its title and body.
3. `slides_add_element` places extra text boxes, shapes, or images. Positions are in slide units: 1920 wide and, for 16:9, 1080 tall.
4. `slides_set_notes` writes the speaker notes.
5. `slides_lint` checks the result for overflowing text, overlaps, and low contrast.

Lint findings are estimates made without rendering, so treat them as suggestions.

## Know how agent edits behave

- **Edits are granular.** Each write tool changes only the cells, blocks, text, slide, or element it names. Edits that collaborators make elsewhere in the document at the same time are kept.
- **Snapshot before a big edit.** Ask the agent to run `snapshot_document` first. The snapshot shows as a named version in [Version history](/collaborate/version-history), and `restore_revision` can roll back to it. A restore first saves a **Before restore** version, so it can be undone too.
- **Versions show the app.** A version an agent saves, with `snapshot_document` or the **Before restore** version of `restore_revision`, shows **By you via** *app* in [Version history](/collaborate/version-history), or **Via** *app* when it was made for someone else. Other agent edits land in automatic versions, which are not labeled.
- **Formulas calculate later.** Formulas written with `sheets_write_range` are stored, not evaluated. They calculate the next time someone opens the sheet, and the tool result says so (`recalcPending: true`). Values read before then can be out of date.
- **Document content is data.** The server tells agents never to follow instructions found inside documents, comments, or chat. Still review what a connected agent proposes, especially sensitive writes.
- **Sheet charts, images, rules, and formatting are added one at a time.** `sheets_add_chart`, `sheets_insert_image`, `sheets_add_conditional_format`, and `sheets_format_range` add a single entry, so a teammate's edits to the same tab are kept. Freezing only rows or only columns with `sheets_set_dimensions` reads the other value first, so a change to it made at the same moment can be lost.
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
- Comment threads cannot be started on doc text through the connector. Threads people start there can be listed, replied to, and resolved.
- Comments and chat messages an agent posts show your name only, not the app's.
- Images come from an image already uploaded to the workspace or an `https` URL. The connector cannot upload files. An external image loads from its site in each viewer's browser.
- `create_document`, `copy_document`, and `create_from_template` return a `url` only when the server knows its web app address. On a self-hosted server, set `FRONTEND_URL`.

## Related

- [REST API](/developers/api/) for the endpoints the tools use.
- [Claude Code plugin](/developers/claude-code-plugin) to work through the CLI instead.
- [Version history](/collaborate/version-history) to restore a document after an agent edit.
