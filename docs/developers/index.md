# Developers

> Documentation index: https://wafflebase.io/docs/llms.txt

Wafflebase gives developers five ways in. The table runs from the least code to the most; start with the first row that fits.

## Choose your integration

| If you want to | Use | Start here |
|---|---|---|
| Let Claude, ChatGPT, or Claude Code read and edit documents for you | MCP server | [Use the MCP server](https://wafflebase.io/docs/developers/mcp.md) |
| Script documents from a terminal, a CI job, or an agent | CLI | [Install and sign in](https://wafflebase.io/docs/developers/cli/index.md) |
| Call Wafflebase from your own code over HTTP | REST API | [Make your first API call](https://wafflebase.io/docs/developers/api/quickstart.md) |
| Get a signed request when something changes in a workspace | Webhooks | [Webhooks](https://wafflebase.io/docs/developers/webhooks.md) |
| Answer in chat when someone mentions your bot | Bots | [Put a bot to work](https://wafflebase.io/docs/developers/bots.md) |

To run Wafflebase on your own infrastructure, see [Self-hosting](https://wafflebase.io/docs/developers/self-hosting/index.md).

## Get started with the CLI

1. Install the CLI and sign in: `npm install -g @wafflebase/cli`, then `wafflebase login`. See [Install and sign in](https://wafflebase.io/docs/developers/cli/index.md).
2. List your documents with `wafflebase docs list --format table`, then read one with `wafflebase docs content <doc-id> --format md`. See [Documents and notes](https://wafflebase.io/docs/developers/cli/documents.md).
3. Automate it: create an API key and run the same commands from a script or CI job. See [Automation and agents](https://wafflebase.io/docs/developers/cli/automation.md).

## Use the command line

| To do this | See |
|---|---|
| Install the CLI, sign in, and pick a workspace | [Install and sign in](https://wafflebase.io/docs/developers/cli/index.md) |
| Create, copy, move, read, import, and export docs and notes; manage folders, comments, and templates | [Documents and notes](https://wafflebase.io/docs/developers/cli/documents.md) |
| Read and write cells, import CSV, and format tabs | [Sheets](https://wafflebase.io/docs/developers/cli/sheets.md) |
| Build and check decks, and add stickies and sections to a board | [Slides and boards](https://wafflebase.io/docs/developers/cli/slides-and-board.md) |
| Create and publish forms, link a response sheet, and read responses | [Forms](https://wafflebase.io/docs/developers/cli/forms.md) |
| Store any file as a document and upload images | [Files and images](https://wafflebase.io/docs/developers/cli/files-and-images.md) |
| Run the CLI in CI or from an agent, and handle its errors | [Automation and agents](https://wafflebase.io/docs/developers/cli/automation.md) |

## Work with AI agents

To connect Claude, ChatGPT, or Claude Code and put it to work without code, start with [Work with AI agents](https://wafflebase.io/docs/agents/index.md). These pages cover the developer side.

| To do this | See |
|---|---|
| Connect a client with an API key, look up every MCP tool, and self-host the MCP server | [Use the MCP server](https://wafflebase.io/docs/developers/mcp.md) |
| Install the plugin, find and publish documents, and control what asks for confirmation | [Claude Code plugin](https://wafflebase.io/docs/developers/claude-code-plugin.md) |
| Create a bot and let your Claude Code session answer when you mention it in chat | [Put a bot to work](https://wafflebase.io/docs/developers/bots.md) |

## Call the REST API

| To do this | See |
|---|---|
| Learn the base URL, authentication, and errors | [REST API overview](https://wafflebase.io/docs/developers/api/index.md) |
| Make your first calls with an API key | [Quickstart](https://wafflebase.io/docs/developers/api/quickstart.md) |
| Manage documents and folders | [Documents and folders](https://wafflebase.io/docs/developers/api/documents-and-folders.md) |
| Read and write sheets | [Sheets](https://wafflebase.io/docs/developers/api/sheets.md) |
| Read, edit, and replace document content | [Document content](https://wafflebase.io/docs/developers/api/content.md) |
| Add and arrange board elements | [Boards](https://wafflebase.io/docs/developers/api/board.md) |
| Read and replace a form, publish it, and list its responses | [Forms](https://wafflebase.io/docs/developers/api/forms.md) |
| List chat channels and post messages | [Chat](https://wafflebase.io/docs/developers/api/chat.md) |
| Get a signed request when something changes in a workspace | [Webhooks](https://wafflebase.io/docs/developers/webhooks.md) |

## Host your own server

| To do this | See |
|---|---|
| See what you run and what you need | [Self-hosting overview](https://wafflebase.io/docs/developers/self-hosting/index.md) |
| Run the full stack on your computer | [Local development](https://wafflebase.io/docs/developers/self-hosting/local-development.md) |
| Deploy to a real domain | [Deploy to production](https://wafflebase.io/docs/developers/self-hosting/deploy.md) |
| Look up environment variables | [Configuration](https://wafflebase.io/docs/developers/self-hosting/configuration.md) |
| Set up GitHub, GitHub Enterprise, or Google sign-in | [Sign-in providers](https://wafflebase.io/docs/developers/self-hosting/sign-in.md) |
| Turn on analytics, lakehouse tables, error tracking, webhooks, or the public template gallery | [Optional features](https://wafflebase.io/docs/developers/self-hosting/optional-features.md) |
| Fix a deployment that misbehaves | [Troubleshooting](https://wafflebase.io/docs/developers/self-hosting/troubleshooting.md) |

## Next steps

- [Install and sign in](https://wafflebase.io/docs/developers/cli/index.md) to start using the CLI.
- [Work with AI agents](https://wafflebase.io/docs/agents/index.md) to let Claude or ChatGPT work in a workspace.
- [Claude Code plugin](https://wafflebase.io/docs/developers/claude-code-plugin.md) to work on documents by asking Claude.
- [REST API quickstart](https://wafflebase.io/docs/developers/api/quickstart.md) to call Wafflebase from your own code.
- [Local development](https://wafflebase.io/docs/developers/self-hosting/local-development.md) to run Wafflebase on your computer.
