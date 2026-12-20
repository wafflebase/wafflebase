---
title: Developers
description: Script Wafflebase from the terminal, call it over HTTP, connect an AI agent over MCP, let Claude Code work in your workspace, or run your own server.
type: overview
audience: developer
---

# Developers

Wafflebase gives developers five ways in. The table runs from the least code to the most; start with the first row that fits.

## Choose your integration

| If you want to | Use | Start here |
|---|---|---|
| Let Claude, ChatGPT, or Claude Code read and edit documents for you | MCP server | [Use the MCP server](/developers/mcp) |
| Script documents from a terminal, a CI job, or an agent | CLI | [Install and sign in](/developers/cli/) |
| Call Wafflebase from your own code over HTTP | REST API | [Make your first API call](/developers/api/quickstart) |
| Get a signed request when something changes in a workspace | Webhooks | [Webhooks](/developers/webhooks) |
| Answer in chat when someone mentions your bot | Bots | [Put a bot to work](/developers/bots) |

To run Wafflebase on your own infrastructure, see [Self-hosting](/developers/self-hosting/).

## Get started with the CLI

1. Install the CLI and sign in: `npm install -g @wafflebase/cli`, then `wafflebase login`. See [Install and sign in](/developers/cli/).
2. List your documents with `wafflebase docs list --format table`, then read one with `wafflebase docs content <doc-id> --format md`. See [Documents and notes](/developers/cli/documents).
3. Automate it: create an API key and run the same commands from a script or CI job. See [Automation and agents](/developers/cli/automation).

## Use the command line

| To do this | See |
|---|---|
| Install the CLI, sign in, and pick a workspace | [Install and sign in](/developers/cli/) |
| Create, copy, move, read, import, and export docs and notes; manage folders, comments, and templates | [Documents and notes](/developers/cli/documents) |
| Read and write cells, import CSV, and format tabs | [Sheets](/developers/cli/sheets) |
| Build and check decks, and add stickies and sections to a board | [Slides and boards](/developers/cli/slides-and-board) |
| Create and publish forms, link a response sheet, and read responses | [Forms](/developers/cli/forms) |
| Store any file as a document and upload images | [Files and images](/developers/cli/files-and-images) |
| Run the CLI in CI or from an agent, and handle its errors | [Automation and agents](/developers/cli/automation) |

## Work with AI agents

To connect Claude, ChatGPT, or Claude Code and put it to work without code, start with [Work with AI agents](/agents/). These pages cover the developer side.

| To do this | See |
|---|---|
| Connect a client with an API key, look up every MCP tool, and self-host the MCP server | [Use the MCP server](/developers/mcp) |
| Install the plugin, find and publish documents, and control what asks for confirmation | [Claude Code plugin](/developers/claude-code-plugin) |
| Create a bot and let your Claude Code session answer when you mention it in chat | [Put a bot to work](/developers/bots) |

## Call the REST API

| To do this | See |
|---|---|
| Learn the base URL, authentication, and errors | [REST API overview](/developers/api/) |
| Make your first calls with an API key | [Quickstart](/developers/api/quickstart) |
| Manage documents and folders | [Documents and folders](/developers/api/documents-and-folders) |
| Read and write sheets | [Sheets](/developers/api/sheets) |
| Read, edit, and replace document content | [Document content](/developers/api/content) |
| Add and arrange board elements | [Boards](/developers/api/board) |
| Read and replace a form, publish it, and list its responses | [Forms](/developers/api/forms) |
| List chat channels and post messages | [Chat](/developers/api/chat) |
| Get a signed request when something changes in a workspace | [Webhooks](/developers/webhooks) |

## Host your own server

| To do this | See |
|---|---|
| See what you run and what you need | [Self-hosting overview](/developers/self-hosting/) |
| Run the full stack on your computer | [Local development](/developers/self-hosting/local-development) |
| Deploy to a real domain | [Deploy to production](/developers/self-hosting/deploy) |
| Look up environment variables | [Configuration](/developers/self-hosting/configuration) |
| Set up GitHub, GitHub Enterprise, or Google sign-in | [Sign-in providers](/developers/self-hosting/sign-in) |
| Turn on analytics, lakehouse tables, error tracking, webhooks, or the public template gallery | [Optional features](/developers/self-hosting/optional-features) |
| Fix a deployment that misbehaves | [Troubleshooting](/developers/self-hosting/troubleshooting) |

## Next steps

- [Install and sign in](/developers/cli/) to start using the CLI.
- [Work with AI agents](/agents/) to let Claude or ChatGPT work in a workspace.
- [Claude Code plugin](/developers/claude-code-plugin) to work on documents by asking Claude.
- [REST API quickstart](/developers/api/quickstart) to call Wafflebase from your own code.
- [Local development](/developers/self-hosting/local-development) to run Wafflebase on your computer.
