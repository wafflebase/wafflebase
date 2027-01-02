# @wafflebase/documentation

VitePress-based documentation site for Wafflebase. Serves user guides and developer documentation at the `/docs/` subpath. The site root is [`index.md`](index.md), the landing page.

## Content

The tables below mirror the sidebar in [`.vitepress/config.ts`](.vitepress/config.ts) — same sections, same order. A page added to one belongs in the other. Writing rules live in [`STYLE.md`](STYLE.md).

The top nav groups the site by audience without moving any page: **Use Wafflebase** (editors: Get started through Files below), **Work with AI** (`/agents/`), **Build** (`/developers/`), and **Self-host** (`/developers/self-hosting/`). Each of the last three has its own sidebar. A page lives in one sidebar; another audience's sidebar may link to it (the Work with AI sidebar links the Claude Code plugin, MCP, and bot pages listed under Build) but never copies it. The landing page's audience cards live in [`.vitepress/theme/components/AudienceCards.vue`](.vitepress/theme/components/AudienceCards.vue), and per-client tabs on the Connect page in [`ClientTabs.vue`](.vitepress/theme/components/ClientTabs.vue); the cards hold their own links, so update them when a page they name moves.

Moved pages stay behind as `search: false` stubs that meta-refresh to their new URL (for example `guide/collaboration.md` → `/collaborate/share`), so old links keep working. Do not add content to them.

Every page also exists in Korean under [`ko/`](ko/index.md), served at `/docs/ko/`. After editing a page, update its Korean twin and run `node packages/documentation/scripts/sync-ko.mjs`; see [Korean pages](STYLE.md#korean-pages). The tables below list the English files only.

### Get started

| Page | Description |
|------|-------------|
| [Getting started](start/getting-started.md) | Sign in, find your way around your workspace, build a small contact list in a sheet, share it with a link, and watch a second person edit it live. |
| [Concepts](start/concepts.md) | How workspaces, documents, folders, share links, templates, and the Trash fit together, and who can see and change what. |
| [Keyboard shortcuts](start/keyboard-shortcuts.md) | Show the shortcut list on any screen, see shortcut hints on buttons, and use the quick switcher and documents list from the keyboard. |
| [Use Wafflebase on a phone](start/phone.md) | What you can do in each editor on a phone, where the header and toolbar controls move, and which touch gestures apply. |
| [Use the desktop app](start/desktop.md) | Install the Wafflebase desktop app on a Mac, sign in, connect it to your team's server, work in tabs and windows, and keep it up to date. |
| [Use the iPhone and iPad app](start/ios.md) | Install the Wafflebase app on an iPhone or iPad, sign in, connect it to your team's server, and manage notifications. |
| [Troubleshooting](start/troubleshooting.md) | Fix common problems with signing in, saving, share links, uploads, templates, version history, sheets, docs, forms, chat, and the desktop and iPhone apps, by the message you see. |

### Collaborate & organize

| Page | Description |
|------|-------------|
| [Manage workspaces and members](collaborate/workspaces.md) | Create and switch workspaces, invite and remove members, and see what owners and members can do. |
| [Share a document](collaborate/share.md) | Create a share link so people outside your workspace can view or edit a document, and copy or revoke links later. |
| [Edit together](collaborate/edit-together.md) | See who else is in a document, jump to where they are working, see which channel is discussing it, and check that your edits are saved. |
| [Comment and mention people](collaborate/comments.md) | Comment on cells, text, slides, board items, and PDFs, mention teammates with @, and follow up from the notifications bell. |
| [Chat with your team](collaborate/chat.md) | Talk with your workspace in channels, direct messages, and threads, mention people, react to messages, and share files. |
| [Discuss a document in chat](collaborate/chat-and-documents.md) | Open chat beside a document, send a link to a cell range, text, or slide to a channel, and open shared documents from chat. |
| [Catch up on chat](collaborate/chat-catch-up.md) | Find unread messages, mark messages read or unread, search messages, jump to a date, share a link to a message, and see who is active. |
| [Chat formatting and shortcuts](collaborate/chat-reference.md) | The formatting you can type in a chat message, the limits that apply, and every keyboard shortcut on the Chat page. |
| [Report a message and block someone](collaborate/report-and-block.md) | Report a chat message or comment to moderators, block someone so their messages are hidden and they can't message you, and unblock them later. |
| [Use version history](collaborate/version-history.md) | Look back at earlier versions of a document, name the current one, and restore an older version. |
| [Use and publish templates](collaborate/templates.md) | Start a new document from a template, publish your own document as a template, and submit it to the public gallery. |
| [Organize documents in folders](collaborate/folders.md) | Organize a workspace's documents into folders, find documents in the list, and move, rename, copy, or delete them. |
| [Delete and restore documents](collaborate/trash.md) | Move documents to the Trash, restore them, and delete them forever. |
| [Check who changed access](collaborate/audit-log.md) | See who shared, moved, or deleted documents and who joined or left a workspace, and download the list. |

### Sheets

| Page | Description |
|------|-------------|
| [Overview](sheets/index.md) | Sheets is a spreadsheet for formulas, charts, and live data that your team edits together. |
| [Build a budget](sheets/build-a-budget.md) | Build a monthly budget that totals your spending, flags overspending, and formats the amounts as currency. |
| [Edit and format cells](sheets/edit-and-format.md) | Enter, fill, move, and find data in a sheet, and format cells with number formats, colors, borders, and alignment. |
| [Work with rows, columns, and tabs](sheets/rows-columns-tabs.md) | Insert, delete, hide, freeze, move, and resize rows and columns, and add, rename, duplicate, reorder, or delete tabs. |
| [Sort and filter](sheets/sort-and-filter.md) | Turn a table into a filtered range, then sort it by a column or show only the rows that match values or a condition. |
| [Write formulas](sheets/formulas.md) | Type = in a cell to calculate a value from numbers, other cells, and functions. |
| [Function reference](sheets/functions.md) | Every function you can use in a Sheets formula, grouped by category, with its syntax and a short description. |
| [Add a chart](sheets/charts.md) | Turn a range of cells into a bar, line, area, pie, or scatter chart, and place images on a sheet. |
| [Summarize data with a pivot table](sheets/pivot-tables.md) | Group and total a range of data on its own tab with a pivot table. |
| [Add checkboxes, dropdowns, and validation](sheets/data-validation.md) | Add checkboxes, dropdown lists, and date pickers to cells, and flag or block values that break a rule. |
| [Highlight cells with conditional formatting](sheets/conditional-formatting.md) | Color, bold, or underline cells automatically when their values match a rule. |
| [Connect a database](sheets/connect-a-database.md) | Run a SQL query against a PostgreSQL database and see the results in a read-only tab of your sheet. |
| [Read lakehouse tables](sheets/lakehouse.md) | Read an Apache Iceberg or Delta Lake table from object storage into a read-only tab, and look at earlier versions with time travel. |
| [Keyboard shortcuts](sheets/keyboard-shortcuts.md) | Keyboard shortcuts for moving, selecting, editing, and formatting in a sheet. |

### Docs

| Page | Description |
|------|-------------|
| [Overview](docs-editor/index.md) | Docs is a page-based word processor where you write, format, and lay out documents with your team. |
| [Write a project proposal](docs-editor/write-a-proposal.md) | Build a one-page project proposal with a title, headings, a list, a budget table, an image, a link, and page numbers. |
| [Format text](docs-editor/format-text.md) | Style text in a doc with bold, fonts, colors, headings, alignment, line spacing, and links. |
| [Use lists and indents](docs-editor/lists-and-indents.md) | Make bulleted and numbered lists in a doc, nest list items, and set paragraph indents with the toolbar or the ruler. |
| [Insert and edit tables](docs-editor/tables.md) | Insert a table in a doc, add and delete rows and columns, merge cells, color cell backgrounds, and resize columns. |
| [Add and edit images](docs-editor/images.md) | Upload, paste, drag, or link an image into a doc, then resize, copy, or delete it. |
| [Set up pages, headers, and footers](docs-editor/page-layout.md) | Set a doc's paper size, orientation, and margins, insert page breaks and horizontal lines, and add headers, footers, footnotes, and page numbers. |
| [Fill in an official form](docs-editor/fill-in-a-form.md) | Fill in the blanks of an official Korean form from a list beside the page. |
| [Find text and check spelling](docs-editor/find-and-spelling.md) | Find and replace text in a doc and fix misspelled words from the right-click menu. |
| [Paste from other apps](docs-editor/paste-from-other-apps.md) | Paste text, tables, and images into a doc from web pages, spreadsheets, Markdown, and other documents, with or without formatting. |
| [Keyboard shortcuts](docs-editor/keyboard-shortcuts.md) | Every keyboard shortcut in the Docs editor, for Mac and for Windows and Linux. |

### Slides

| Page | Description |
|------|-------------|
| [Overview](slides/index.md) | Slides is the Wafflebase presentation editor, where you build a deck with your team and present it full screen. |
| [Build a deck](slides/build-a-deck.md) | Build a three-slide project update deck with a theme, a content slide, a shape, and a transition, then present it. |
| [Add content](slides/add-content.md) | Add and manage slides, then fill them with text, images, shapes, tables, and connector lines. |
| [Style and arrange objects](slides/style-and-arrange.md) | Change how shapes, images, and text boxes look, and place, align, group, and order them on a slide. |
| [Change themes and layouts](slides/themes-and-layouts.md) | Apply and customize a deck theme, edit layout placeholders, and set slide backgrounds. |
| [Add animations and transitions](slides/animations.md) | Add slide transitions and object animations to a deck, set their timing, and preview them in the editor. |
| [Present a deck](slides/present.md) | Write speaker notes, present a deck full screen, and download it as PowerPoint or PDF. |
| [Keyboard shortcuts](slides/keyboard-shortcuts.md) | Keyboard shortcuts and drag modifiers for the Slides editor and slideshow. |

### Notes

| Page | Description |
|------|-------------|
| [Overview](notes/index.md) | A note is a Markdown document you write with a live preview, together with your team in real time. |
| [Write and format a note](notes/write-and-format.md) | Write a note in Markdown, format it from the toolbar, and set up the editor the way you like. |
| [Markdown reference](notes/markdown-reference.md) | The Markdown syntax a note's preview renders, including math, diagrams, and the HTML tags it allows. |
| [Keyboard shortcuts](notes/keyboard-shortcuts.md) | Every keyboard shortcut in the note editor, for formatting, editing, finding text, and folding. |

### Board

| Page | Description |
|------|-------------|
| [Overview](board/index.md) | A board is an infinite canvas where you arrange sticky notes, shapes, drawings, and images with your team. |
| [Run a retro on a board](board/run-a-retro.md) | Run a Start, Stop, Continue retrospective on a board, from the template to a voted list of action items and a PDF. |
| [Add stickies, shapes, and connectors](board/stickies-shapes-connectors.md) | Add sticky notes, shapes, text boxes, images, and connectors to a board, then style and arrange them. |
| [Draw on a board](board/draw.md) | Sketch on a board with the marker and highlighter, decorate it with stickers, erase strokes, select with a lasso, and point with the laser. |
| [Group ideas with sections](board/sections.md) | Group sticky notes and other items on a board into titled sections that move together, and hide or lock a section. |
| [Facilitate a session](board/facilitate-a-session.md) | Run a live session on a board with a shared timer, dot voting, stamps, follow and spotlight, cursor chat, emotes, and comments. |
| [Export and import a board](board/export-and-import.md) | Download a board or a selection as a PNG or PDF, and import an existing Miro board as a new board. |
| [Keyboard shortcuts](board/keyboard-shortcuts.md) | Every keyboard shortcut on a board, for tools, sticky notes, navigation, selection, editing, and collaboration. |

### Forms

| Page | Description |
|------|-------------|
| [Overview](forms/index.md) | A form collects answers from people inside or outside your workspace, and every response becomes a row in a sheet you can analyze. |
| [Run a workshop sign-up form](forms/run-a-sign-up-form.md) | Build a workshop sign-up form with bookable session times, publish it to your workspace, test it, and close it when the seats run out. |
| [Build a form](forms/build-a-form.md) | Add questions to a form, pick their types, mark them required, check answers, and preview the form the way respondents see it. |
| [Add sections and branches](forms/sections-and-branching.md) | Split a form into pages with sections, and send respondents to a different section based on their answers. |
| [Ask for a date and time](forms/date-and-time.md) | Let respondents pick one time slot, such as an interview time or a booking, and limit how many people each slot takes. |
| [Change how a form looks](forms/themes.md) | Change how the respondent page looks with a preset theme, a header image, an accent color, fonts, and a background. |
| [Publish a form and collect responses](forms/collect-responses.md) | Choose who can respond, publish a form, send its link, and collect every response as a row in a linked sheet. |
| [Review responses](forms/review-responses.md) | See a summary of a form's answers, page through individual responses, get notified of new ones, and analyze or export them. |
| [Keyboard shortcuts](forms/keyboard-shortcuts.md) | Keyboard shortcuts for the form builder, for the outline, question titles, options, and editing. |

### Files

| Page | Description |
|------|-------------|
| [Upload files](files/upload.md) | Upload any file to a workspace and see what each file type becomes. |
| [Read and comment on PDFs](files/pdfs.md) | Read a PDF in the browser, copy its text, comment on text or a region of a page, and download the original. |
| [View images](files/images.md) | View an uploaded image, zoom in and out, page through the images in a folder, and download the original. |
| [Import and export files](files/import-export.md) | Which file formats each Wafflebase editor imports and exports, what each conversion keeps, and the size limits. |

### Work with AI

The sidebar's second group, **Claude Code and MCP**, links the Claude Code plugin, MCP server, and bot pages listed under Build.

| Page | Description |
|------|-------------|
| [Overview](agents/index.md) | Connect Claude, ChatGPT, Claude Code, or another AI agent to a workspace so it drafts documents that you and your team then review and finish together. |
| [Connect an AI agent](agents/connect.md) | Add Wafflebase to Claude, ChatGPT, Claude Code, or another MCP client, approve access to one workspace, and disconnect it later. |
| [Recipes for AI agents](agents/recipes.md) | Example prompts that get a connected AI agent to build a doc, a budget sheet, a deck, a document from a template, a form, and comment replies, and what to check afterward. |
| [Review what an agent changed](agents/review.md) | See which versions an AI agent saved, take a snapshot before a big edit, restore an earlier version, and send feedback through comments. |
| [Permissions and safety](agents/security.md) | What a connected AI agent can reach in Wafflebase, which actions ask you first, how document text is kept from steering it, and how to revoke access. |
| [Limits and known gaps](agents/limits.md) | Size limits on what an AI agent reads and writes in Wafflebase, behavior to expect, and the things an agent can't do yet, with workarounds. |

### Build

| Page | Description |
|------|-------------|
| [Overview](developers/index.md) | Script Wafflebase from the terminal, call it over HTTP, connect an AI agent over MCP, let Claude Code work in your workspace, or run your own server. |
| [Use the MCP server](developers/mcp.md) | The Wafflebase remote MCP server for AI agents, with its URL, API key connections, every tool it offers, how agent edits behave, and how to self-host it. |
| [Claude Code plugin](developers/claude-code-plugin.md) | Install the Wafflebase plugin for Claude Code so Claude can find, read, and edit your documents, with your confirmation before every change. |

### CLI

| Page | Description |
|------|-------------|
| [Install and sign in](developers/cli/index.md) | Install the wafflebase command-line tool, sign in to your workspace, and set the options every command shares. |
| [Documents and notes](developers/cli/documents.md) | Command reference for managing documents, docs, notes, folders, comments, and templates with the wafflebase CLI. |
| [Sheets](developers/cli/sheets.md) | Command reference for reading and writing sheet tabs, cells, rows and columns, formatting, charts, and images with the wafflebase CLI. |
| [Slides and boards](developers/cli/slides-and-board.md) | Command reference for decks, individual slides, PowerPoint import and export, deck checks, and board elements with the wafflebase CLI. |
| [Forms](developers/cli/forms.md) | Command reference for creating forms, replacing their definition, publishing them, linking a response sheet, and reading or submitting responses with the wafflebase CLI. |
| [Files and images](developers/cli/files-and-images.md) | Command reference for storing any file as a document and managing the workspace images that documents embed, with the wafflebase CLI. |
| [Automation and agents](developers/cli/automation.md) | Run the wafflebase CLI from scripts, CI jobs, and AI agents with API keys, dry runs, machine-readable output, and error codes. |

### REST API

| Page | Description |
|------|-------------|
| [Overview](developers/api/index.md) | The Wafflebase REST API reads and writes the documents in a workspace over HTTP, with an API key or a signed-in session. |
| [Make your first API call](developers/api/quickstart.md) | Create an API key, list your documents, and write cells into a new sheet with curl. |
| [Documents and folders](developers/api/documents-and-folders.md) | Endpoints to list, search, create, rename, copy, file, trash, and restore documents, start documents from templates, save and restore versions, manage folders, and upload files and images. |
| [Sheets](developers/api/sheets.md) | Endpoints to manage a sheet's tabs, read and write cells, edit rows and columns, and set worksheet formatting, rules, charts, images, filters, and pivots. |
| [Document content](developers/api/content.md) | Endpoints to read and replace the content of docs, decks, notes, and boards, edit blocks and text in place, edit a deck's slides, and work with comment threads. |
| [Boards](developers/api/board.md) | Endpoints to read a board's elements, add sticky notes, sections, and text, and move or resize elements without replacing the board. |
| [Forms](developers/api/forms.md) | Endpoints to read and replace a form's definition, publish it, open or close it, link a response sheet, read responses, and submit responses to a published form. |
| [Chat](developers/api/chat.md) | Endpoints to list the workspace chat channels you can read and post a message to one of them. |

### Events and bots

| Page | Description |
|------|-------------|
| [Webhooks](developers/webhooks.md) | Get a signed HTTP request when a document, folder, or member changes in a workspace, and react to it from n8n, a script, or an agent. |
| [Put a bot to work](developers/bots.md) | Create a workspace bot, connect it to your Claude Code session, and give it work by mentioning it in chat. |

### Self-host

| Page | Description |
|------|-------------|
| [Overview](developers/self-hosting/index.md) | Run Wafflebase on your own infrastructure so your documents, accounts, and files stay on servers you control. |
| [Install with Docker Compose](developers/self-hosting/docker-compose.md) | Run a complete Wafflebase on one machine with one command, then put it on a domain, invite your team, back it up, and upgrade it. |
| [Deploy on Kubernetes](developers/self-hosting/kubernetes.md) | Install Wafflebase on Kubernetes with one Helm command, then add an ingress, TLS, external databases, and sign-in providers. |
| [Local development](developers/self-hosting/local-development.md) | Start the full Wafflebase stack on localhost with Docker Compose and the dev servers. |

### Run it in production

Numbered in the sidebar as a path to follow in order.

| Page | Description |
|------|-------------|
| [1. Deploy to production](developers/self-hosting/deploy.md) | Build the backend image and the frontend with your own URLs, run migrations, connect storage, and turn on access control. |
| [2. Configuration](developers/self-hosting/configuration.md) | Every backend environment variable and frontend build-time variable a Wafflebase deployment reads. |
| [3. Sign-in providers](developers/self-hosting/sign-in.md) | Configure password accounts, single sign-on with OpenID Connect, GitHub, GitHub Enterprise, Google, and Apple sign-in, limit who can sign up, suspend accounts for a self-hosted Wafflebase, and make cookies, CLI sign-in, and desktop and iOS app sign-in work over HTTPS. |
| [4. Optional features](developers/self-hosting/optional-features.md) | Turn on view analytics, database and lakehouse connections, error tracking, webhooks, and the public template gallery on a self-hosted Wafflebase. |
| [5. Troubleshooting](developers/self-hosting/troubleshooting.md) | Fix common startup, sign-in, sync, upload, and feature errors on a self-hosted Wafflebase. |

The sidebar's last group, **Connect agents**, links [Self-host the MCP connector](developers/mcp.md#self-host-the-connector).

## Development

```bash
pnpm install                                      # Install dependencies (from monorepo root)
pnpm --filter @wafflebase/documentation dev       # Dev server at localhost:5174
pnpm --filter @wafflebase/documentation build     # Static site build
pnpm --filter @wafflebase/documentation preview   # Preview built site
```

## Configuration

Site configuration is in `.vitepress/config.ts`:

- **Base path**: `/docs/` (deployed as subpath of the main site)
- **Search**: Local search provider (no external service)
- **Navigation**: Three sidebars. `/agents/` gets its own (AI agents, plus links to the MCP server and Claude Code plugin pages) and `/developers/` gets its own (Developers, CLI, REST API, Self-hosting) so the user-facing tree stays short; every other page shares one with Get started, Collaborate & organize, Sheets, Docs, Slides, Notes, Board, and Files. Editor sections open collapsed. The top nav carries one entry per product plus Get started, AI agents, and Developers
- **`srcExclude`**: keeps this README and `STYLE.md` out of the built site — neither has a sidebar entry, so each would otherwise publish as an orphan page (`/docs/README.html`) and enter the local search index
- **Languages**: `locales` serves English at the root and Korean under `/ko/`. [`.vitepress/ko.mjs`](.vitepress/ko.mjs) derives the Korean nav and sidebars from the English ones and holds their labels
- **Theme**: Default VitePress theme with custom CSS overrides
- **Agent-readable output**: `buildEnd` runs [`.vitepress/llms.mjs`](.vitepress/llms.mjs), which writes `llms.txt` (an [llmstxt.org](https://llmstxt.org) index grouped by the sidebar), `llms-full.txt` (every page's Markdown in one file), and a raw `.md` copy of each page beside its HTML (`/docs/developers/mcp.md`). Links in the copies are absolute and point at other pages' `.md`. `transformHead` adds a `<link rel="alternate" type="text/markdown">` to each page. Pages with `search: false`, `draft: true`, `unlisted: true`, or `llms: false` are left out. A sidebar link with no page fails the build; `scripts/test/docs-llms.test.mjs` covers the generator

## Tech Stack

| Layer | Technology |
|-------|------------|
| Framework | VitePress 1.6.4 |
| Styling | Default theme + custom CSS |
| Search | Built-in local search |
| Assets | Static images in `public/images/` |

## Further Reading

- [docs-site.md](https://github.com/wafflebase/wafflebase/blob/main/docs/design/docs-site.md) — Design document for the documentation site setup and deployment
