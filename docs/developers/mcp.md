# Use the MCP server

> Documentation index: https://wafflebase.io/docs/llms.txt

Look up how the Wafflebase MCP server works: its URL, API key connections, every tool, and how to host it yourself.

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

## Connect a client

To connect Claude, ChatGPT, Claude Code, or another MCP client with OAuth sign-in, and to approve or revoke its access, follow [Connect an AI agent](https://wafflebase.io/docs/agents/connect.md). A Wafflebase listing in the Muse directory is in progress; until it is available, connect Muse with an [API key](#connect-with-an-api-key) if your Muse setup lets you add a custom MCP server.

A connection reaches one workspace, read-only unless you approve **Read and write** on the consent page. A tool that changes something is refused on a read-only connection.

## Connect with an API key

For a client that cannot do OAuth sign-in, send a workspace API key in the `Authorization` header instead:

```text
Authorization: Bearer wfb_your_key_here
```

1. In the web app, click **Settings** in the sidebar and create a key under **API keys**. See [Create an API key](https://wafflebase.io/docs/developers/api/quickstart.md#_1-create-an-api-key).
2. Add the server to your client with that header. In Claude Code:

   ```bash
   claude mcp add --transport http wafflebase https://api.wafflebase.io/mcp \
     --header "Authorization: Bearer wfb_your_key_here"
   ```

The key works in the workspace it was created for, with its scopes, exactly as on the [REST API](https://wafflebase.io/docs/developers/api/index.md#what-an-api-key-can-reach). A bot's key does not work here.

::: danger Keep API keys secret
An API key can read, change, and delete everything its creator can in that workspace. Prefer OAuth sign-in when your client supports it: it is limited to the access you approve and you can disconnect it at any time.
:::

## Tools

Each tool is marked for the client as read-only, a write, or a sensitive write. Clients use these marks to decide when to ask you first. Sensitive writes delete something, roll a document back, or are seen by other people. Writes marked "overwrites" replace existing content, so clients may also ask before running them; take a snapshot first if you may want to undo.

<!-- mcp-tools:start -->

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
| `comments_list` | List the comment threads on a sheet, doc, presentation, or PDF, open ones by default | Read |
| `list_templates` | List the workspace's templates, or the public gallery | Read |
| `list_chat_channels` | List the workspace chat channels you can read | Read |
| `list_revisions` | List a document's saved versions, newest first | Read |
| `forms_status` | Show a form's publication and respondent URL, linked sheet, and response counts | Read |
| `forms_responses` | Read a form's responses from its linked sheet, with paging | Read |
| `guide` | Read short guidance on writing good docs, decks, boards and sheets, and the extended Markdown syntax | Read |
| `board_list_elements` | List a board's elements with their IDs, kind, position, text and color | Read |
| `render_preview` | Render a slide, a board region, or a doc page to a PNG so the agent can see its work | Read |
| `docs_lint` | Check a doc for structural writing problems, such as sections without a lead sentence, bullet walls, long table cells, and appended change notes | Read |
| `sheets_list_charts` | List the charts on a sheet tab with their IDs, data ranges, and settings | Read |
| `docs_list_fields` | List the fields of a fillable form, with each one's type, options, and current value | Read |
| `create_document` | Create an empty sheet, doc, deck, note, board, or form, optionally in a folder | Write |
| `copy_document` | Copy a document into the same folder as "*title* (copy)" | Write |
| `create_from_template` | Create a document from a template, optionally in a folder | Write |
| `sheets_write_range` | Write a grid of values or formulas into a sheet tab from an anchor cell | Write (overwrites) |
| `sheets_format_range` | Set bold, font and size, colors, alignment, number format, and borders on a range | Write (overwrites) |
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
| `comment_add` | Start a comment thread on a sheet cell, a slide, or a PDF region | Write |
| `comment_reply` | Reply to a comment thread as you | Write |
| `comment_resolve` | Resolve a comment thread, or reopen it | Write |
| `snapshot_document` | Save a version of a document now | Write |
| `slides_add_table` | Add a table to a slide, with a styled header row | Write |
| `slides_build` | Create or replace a whole slide in one call from a layout, text, and elements, and return its lint findings | Write (overwrites) |
| `slides_set_background` | Set a slide's background color or image | Write (overwrites) |
| `slides_set_theme` | Switch a deck's theme, or override its colors and fonts | Write (overwrites) |
| `upload_image` | Upload an image so docs, slides, and sheets can show it | Write |
| `board_add_sections` | Add titled sections that group a board into frames, lanes, or columns | Write |
| `board_add_text` | Add free text to a board, such as headings and captions | Write |
| `board_add_shapes` | Add diagram shapes with text, such as process boxes and decisions | Write |
| `board_add_connectors` | Draw labeled arrows between board elements | Write |
| `board_update_elements` | Move, resize, recolor, or retext board elements | Write (overwrites) |
| `sheets_update_chart` | Change a chart's type, data, place, or look | Write (overwrites) |
| `docs_fill_fields` | Fill a form's fields with the answers you give the agent | Write (overwrites) |
| `docs_export_pdf` | Make a PDF of a docs document and get a download link for the person | Write |
| `forms_publish` | Publish a form's current questions and theme, and return the respondent URL | Sensitive |
| `docs_delete_block` | Delete one block from a doc | Sensitive |
| `slides_delete_slide` | Delete one slide from a deck | Sensitive |
| `sheets_delete_tab` | Delete a sheet tab with its cells, charts, and images | Sensitive |
| `restore_revision` | Restore a document to a saved version | Sensitive |
| `chat_send_message` | Post a message to a chat channel as you | Sensitive |
| `forms_set_definition` | Replace a form's questions, sections, theme, and settings | Sensitive |
| `board_delete_elements` | Delete board elements | Sensitive |
| `sheets_delete_chart` | Delete a chart from a sheet tab | Sensitive |

<!-- mcp-tools:end -->

Apart from `forms_set_definition`, which replaces a form's definition, there is no tool that replaces a whole document. Use the [REST API](https://wafflebase.io/docs/developers/api/content.md#replace-content) for that.

## Build documents with an agent

Ask the agent in plain words. These are the tools it reaches for. For example prompts, see [Recipes for AI agents](https://wafflebase.io/docs/agents/recipes.md).

::: tip Let the agent read these docs
These docs are also published as plain Markdown for agents. [llms.txt](https://wafflebase.io/docs/llms.txt) lists every page, [llms-full.txt](https://wafflebase.io/docs/llms-full.txt) holds all of them in one file, and any page's Markdown is at its URL with `.md` on the end, for example `https://wafflebase.io/docs/developers/mcp.md`.
:::

### Start from a template or a copy

`list_templates` finds a template, and `create_from_template` makes a document from it. `copy_document` duplicates an existing document. Both, like `create_document`, return the new document's ID and a `url` that opens it in the browser.

### Fill in a form

Some gallery templates are official forms with fields to fill in; `list_templates` marks them `fillable`. After `create_from_template`, `docs_list_fields` tells the agent what the form asks for, and `docs_fill_fields` writes your answers without changing the form's text or layout. A fill writes every answer or none, and does not replace an answer already there unless the agent asks for that.

Do not give the agent a resident registration number or a signature. Those fields are refused: write them yourself, then check the form and submit it.

### Work through comments

`comments_list` shows the open threads, with the cell, quoted text, slide, or PDF page each one is on. The agent can make the change, then `comment_reply` to say what it did and `comment_resolve` to close the thread. Replies and resolves notify the thread's participants, as in the editor.

### Finish a sheet

After writing data, the agent can format the header with `sheets_format_range`, size columns and freeze the header row with `sheets_set_dimensions`, and add a chart with `sheets_add_chart`. `sheets_list_charts` shows the charts of a tab, and `sheets_update_chart` changes one: its axes, colors, labels, trendlines, and more. `sheets_add_conditional_format` highlights cells that meet a condition.

### Build a deck

1. `guide` with the `slides` topic gives the agent the deck rules: a storyline in the slide titles, one idea per slide, a type scale.
2. `slides_list_layouts` returns the deck's layouts and its slide size.
3. `slides_build` creates each slide in one call: the layout, its title and body (Markdown bullets, bold, italic, color), extra elements, and notes. It returns the slide's lint findings. `slides_add_slide` and `slides_set_text` still work one step at a time.
4. `slides_add_table` adds a real table; `upload_image` uploads a picture for an image element; `slides_set_background` and `slides_set_theme` change the look. Positions are in slide units: 1920 wide and, for 16:9, 1080 tall.
5. `slides_lint` checks for overflowing text, overlaps, low contrast, small text, content taller than the slide, and tables faked with text boxes.
6. `render_preview` returns a PNG of a slide, so the agent sees the result and fixes it.

Lint findings and previews are approximate (text is measured without the browser), so page through the deck yourself before presenting it.

### Write a doc with pictures and callouts

`docs_insert_markdown` takes Markdown plus a few extensions: `# Title {.title}`, callouts such as `> [!NOTE]`, a trailing `{align=center}`, colored text `[text]{color=#A93F48}`, and images `![alt](url "640x360")` where the URL comes from `upload_image`. Anything it keeps in a simpler form comes back as a warning. `docs_lint` then flags sections without a lead sentence, bullet walls and long table cells, and `render_preview` shows a page.

### Draw on a board

`board_add_sections` lays out lanes or columns, `board_add_shapes` and `board_add_stickies` add the boxes, and `board_add_connectors` draws labeled arrows that stay attached when elements move. `board_list_elements` gives the IDs, and `board_update_elements` and `board_delete_elements` fix mistakes.

## Know how agent edits behave

- **Edits are granular.** Each write tool changes only the cells, blocks, text, slide, or element it names. Edits that collaborators make elsewhere in the document at the same time are kept.
- **Snapshots and restores are versions.** `snapshot_document` saves a named version, and `restore_revision` first saves a **Before restore** version, so a restore can be undone. Both name the app in version history. See [Review what an agent changed](https://wafflebase.io/docs/agents/review.md).
- **Formulas calculate later.** Formulas written with `sheets_write_range` are stored, not evaluated. They calculate the next time someone opens the sheet, and the tool result says so (`recalcPending: true`). Values read before then can be out of date.
- **Document content is data.** The server tells agents never to follow instructions found inside documents, comments, or chat. Still review what a connected agent proposes, especially sensitive writes. See [Permissions and safety](https://wafflebase.io/docs/agents/security.md).
- **Sheet charts, images, rules, and formatting are added one at a time.** `sheets_add_chart`, `sheets_insert_image`, `sheets_add_conditional_format`, and `sheets_format_range` add a single entry, so a teammate's edits to the same tab are kept. Freezing only rows or only columns with `sheets_set_dimensions` reads the other value first, so a change to it made at the same moment can be lost.
- **Chat messages are public to the channel.** A message sent with `chat_send_message` appears at once, attributed to you, and notifies anyone it mentions. While [chat is off](https://wafflebase.io/docs/collaborate/chat.md#turn-chat-on-or-off) in the workspace, both chat tools fail and say so.
- **Rate limits apply.** Tool calls count toward the same [rate limits](https://wafflebase.io/docs/developers/api/index.md#rate-limits) as REST API calls.

## Self-host the connector

The MCP server and its sign-in run inside the backend. No extra service is needed.

1. Set `PUBLIC_API_URL` on the backend to the public URL clients reach it at, such as `https://api.example.com`. The server URL is then `https://api.example.com/mcp`. Clients compare these URLs exactly, so do not add a trailing slash. See [Configuration](https://wafflebase.io/docs/developers/self-hosting/configuration.md#backend-server-and-runtime).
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

See [Limits and known gaps](https://wafflebase.io/docs/agents/limits.md) for size limits, behavior to expect, and what an agent can't do yet.

## Related

- [Work with AI agents](https://wafflebase.io/docs/agents/index.md) for connecting, recipes, and reviewing agent work.
- [REST API](https://wafflebase.io/docs/developers/api/index.md) for the endpoints the tools use.
- [Forms API](https://wafflebase.io/docs/developers/api/forms.md) to close a form or link a response sheet, which no tool does.
- [Claude Code plugin](https://wafflebase.io/docs/developers/claude-code-plugin.md) to work through the CLI instead.
- [Version history](https://wafflebase.io/docs/collaborate/version-history.md) to restore a document after an agent edit.
