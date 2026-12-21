---
title: Limits and known gaps
description: Size limits on what an AI agent reads and writes in Wafflebase, behavior to expect, and the things an agent can't do yet, with workarounds.
type: reference
audience: agent
---

# Limits and known gaps

What a connected AI agent can't do yet in Wafflebase, and how to work around it.

These limits apply to every agent that connects over MCP, including Claude, ChatGPT, and Claude Code. For the tools themselves, see [Use the MCP server](/developers/mcp#tools).

## Size limits

| Limit | Details | Workaround |
|---|---|---|
| Reading a document | About 60,000 characters per read. Longer output is cut off with a note saying so | Ask the agent to read one tab, range, or slide at a time |
| Sheet ranges | At most 10,000 cells per read or write | Split the range into smaller blocks |
| Writing to a doc | At most 500 paragraphs, headings, or list items per insert | Ask the agent to write a long doc section by section |
| Tool calls | Count toward the same [rate limits](/developers/api/#rate-limits) as REST API calls | Ask for fewer, larger edits |

## Behavior to expect

| Behavior | Details |
|---|---|
| Formulas calculate later | Formulas an agent writes are stored, not calculated. They calculate the next time someone opens the sheet, so values the agent reads back before then can be out of date |
| No cursor or presence | You see an agent's edits arrive, but not its cursor or avatar in the editor |
| Your name on comments and chat | Comments and chat messages an agent posts show your name, not the app's |
| Few labeled versions | Only versions an agent saves (snapshots and **Before restore**) name the app in version history. Its other edits land in unlabeled **Automatic** versions |
| Two tools replace content | Restoring a version and setting a form's questions replace content instead of merging. A teammate's edits made in the form builder at the same moment can be lost |
| Deck checks are estimates | The agent's layout check runs without drawing the slides, so review the deck yourself |

## Things an agent can't do yet

| Gap | Workaround |
|---|---|
| Start a comment thread on doc text | An agent can start a thread on a sheet cell or a PDF, and reply to and resolve threads people start in a doc |
| Upload an image or file | Use an image already uploaded to the workspace, or an `https` URL. An external image loads from its site in each viewer's browser |
| Add an image to a doc | Add the image yourself. See [Add and edit images](/docs-editor/images) |
| Edit a board beyond sticky notes | Add other items yourself. The [REST API](/developers/api/board) can also add sections and text |
| Replace a whole document at once | Ask for granular edits, or use the [REST API](/developers/api/content#replace-content) |
| Reach more than one workspace per connection | Connect the agent again and pick the other workspace |

## Self-hosted servers

| Limit | Fix |
|---|---|
| The agent returns no link to a new document | Set `FRONTEND_URL` on the backend to your web app's address. See [Self-host the connector](/developers/mcp#self-host-the-connector) |

## Related

- [Recipes for AI agents](/agents/recipes) for requests that work well within these limits.
- [Review what an agent changed](/agents/review) to check and undo agent edits.
- [Permissions and safety](/agents/security) for what an agent can reach.
