# Work with AI agents

> Documentation index: https://wafflebase.io/docs/llms.txt

Connect Claude, ChatGPT, Claude Code, or another AI agent to a workspace so it drafts documents that you and your team then review and finish together.

Use it to:

- Turn notes, data, or a plain request into a finished sheet, doc, deck, note, board, or form
- Ask questions about the documents in your workspace and get answers with links
- Hand off busywork, such as formatting a sheet or answering review comments, while you keep the final say

## Get started in 3 steps

1. **Connect an agent.** Add Wafflebase to Claude, ChatGPT, or Claude Code and approve access to one workspace. See [Connect an AI agent](https://wafflebase.io/docs/agents/connect.md).
2. **Ask for a draft.** Describe what you want in plain words, for example "Build a Q3 budget sheet with a chart". The agent replies with a link to the document. See [Recipes for AI agents](https://wafflebase.io/docs/agents/recipes.md).
3. **Review it with your team.** Open the link, check the work, and comment or edit together. See [Review what an agent changed](https://wafflebase.io/docs/agents/review.md).

## What an agent can do

An agent works through the same documents you do. What it can do depends on the document type:

| Document | An agent can |
|---|---|
| Any document | Find, list, and read documents; create one empty, from a template, or as a copy; save a version and restore an earlier one |
| Sheet | Read and write ranges with values or formulas, format cells and number formats, set column widths and frozen headers, add and rename tabs, add and change charts, and add conditional formatting and images |
| Doc | Insert Markdown as new paragraphs, headings, lists, tables, and images, replace text, delete a paragraph, check the writing, fill in an official form from a template, and make a PDF |
| Presentation | Add slides from the deck's layouts, add text boxes, shapes, tables, and images, set text and speaker notes, change the theme and backgrounds, duplicate, move, and delete slides, and check the deck for layout problems |
| Note | Append Markdown and replace text |
| Board | Add sticky notes, sections, text, shapes, and connectors, and move, change, or delete them |
| Form | Set the questions, publish the form, check its status, and read responses |
| Comments and chat | List, reply to, and resolve comment threads, start a thread on a sheet cell, slide, or PDF, and post to a chat channel |

For the full list of tools, see [Use the MCP server](https://wafflebase.io/docs/developers/mcp.md#tools).

## How people and agents work together

The agent drafts and people review. An agent's edits arrive in the document the way a teammate's do, so you can watch them, comment on them, and keep editing while it works. Most edits change only the cells, text, or slides they name and merge with what others are typing at the same time.

When the draft is ready, review it like any other document: read it, leave comments, and ask the agent to make the changes. If a change goes wrong, restore an earlier version from version history.

## Stay in control

An agent acts as you, in one workspace, and starts with read-only access unless you approve **Read and write**. Claude and ChatGPT ask you before running a tool that deletes, overwrites, restores, sends, or publishes something. Text inside your documents is treated as data, not instructions, and you can disconnect an agent at any time. See [Permissions and safety](https://wafflebase.io/docs/agents/security.md).

## Next steps

- [Connect an AI agent](https://wafflebase.io/docs/agents/connect.md) to add Wafflebase to Claude, ChatGPT, or Claude Code.
- [Recipes for AI agents](https://wafflebase.io/docs/agents/recipes.md) for prompts that build finished documents.
- [Review what an agent changed](https://wafflebase.io/docs/agents/review.md) before you share the result.
- [Limits and known gaps](https://wafflebase.io/docs/agents/limits.md) to know what an agent can't do yet.
