# Recipes for AI agents

> Documentation index: https://wafflebase.io/docs/llms.txt

Ask a connected AI agent for a finished document in plain words, then check its work before you share it.

Each recipe gives a prompt to copy, the steps the agent takes, and what to check yourself. Tool names are shown in code so you can follow along in the agent's tool calls. The agent replies with a link to each document it creates.

::: info Before you start
- [Connect an AI agent](https://wafflebase.io/docs/agents/connect.md) with **Read and write** access.
- Replace the names in the prompts with documents in your workspace.
:::

## Draft a doc from meeting notes

```text
Read my note "Launch sync, Dec 18" and write a doc called "Launch plan"
with a summary, the decisions, and an action-item list with owners.
```

The agent:

1. Finds the note with `search_documents` and reads it with `read_document`.
2. Creates a doc with `create_document`.
3. Writes the headings, paragraphs, and lists with `docs_insert_markdown`.

Check that every decision and owner matches the notes, then fix wording in place or ask the agent to change it. You can also paste the notes into the chat instead of naming a note.

## Build a formatted budget sheet with a chart

```text
Create a sheet "Q1 budget" with Category, January, February, March, and
Total columns for Rent, Payroll, Software, and Travel. Add a Total row,
format amounts as currency, bold and freeze the header, highlight any
month over 10,000, and add a bar chart of the monthly totals.
```

The agent:

1. Creates the sheet with `create_document`.
2. Writes values and `=SUM()` formulas with `sheets_write_range`.
3. Bolds the header and sets the currency format with `sheets_format_range`.
4. Sizes the columns and freezes the header row with `sheets_set_dimensions`.
5. Adds the highlight rule with `sheets_add_conditional_format` and the chart with `sheets_add_chart`.

Open the sheet to check the totals. Formulas an agent writes calculate when someone opens the sheet, so values the agent reads back before then can be out of date. See [Build a budget](https://wafflebase.io/docs/sheets/build-a-budget.md) to change it by hand.

## Turn a doc into a deck

```text
Turn the doc "Launch plan" into a 6-slide deck called "Launch review":
a title slide, one slide per section, and speaker notes for each slide.
Check the deck for layout problems when you're done.
```

The agent:

1. Reads the doc with `read_document` and creates a deck with `create_document`.
2. Reads the deck guidance with `guide` and gets the deck's layouts and slide size with `slides_list_layouts`.
3. Builds each slide, with its title, body, extra elements and speaker notes, in one `slides_build` call, adding tables with `slides_add_table`.
4. Checks for overflowing text, overlaps, off-slide elements, low contrast, small text and faked tables with `slides_lint`.
5. Looks at each slide with `render_preview`, then fixes what it finds.

Lint findings and previews are approximate, so page through the deck yourself. To change the look, see [Change themes and layouts](https://wafflebase.io/docs/slides/themes-and-layouts.md).

## Start from a template

```text
Find a project kickoff template in our workspace, create
"Website redesign kickoff" from it, and fill in the goals and timeline
from this brief: ...
```

The agent:

1. Finds a template with `list_templates`, in your workspace or the public gallery.
2. Creates the document with `create_from_template`.
3. Reads it with `read_document` and fills it in with the edit tools for its type, such as `docs_replace_text` or `sheets_write_range`.

Check that no template placeholder text is left. To start from a template yourself, see [Use and publish templates](https://wafflebase.io/docs/collaborate/templates.md).

## Collect responses with a form and summarize them

```text
Create a form "Offsite lunch survey" asking for name, dietary needs
(choice: none, vegetarian, vegan, gluten-free), and a comment. Publish
it and give me the link.
```

The agent:

1. Creates a form with `create_document`.
2. Sets its questions with `forms_set_definition`. Claude and ChatGPT ask you first, because this replaces the whole form.
3. Publishes it with `forms_publish`, which also asks you first, and replies with the respondent link.

Open the form and check the questions before you send the link. Later, ask "Summarize the responses to the offsite lunch survey". The agent checks the counts with `forms_status`, reads the answers with `forms_responses`, and can write the summary into a doc or post it to a chat channel. See [Publish a form and collect responses](https://wafflebase.io/docs/forms/collect-responses.md).

## Answer review comments

```text
Go through the open comments on "Launch plan". Make the changes they ask
for, reply to each thread saying what you changed, and resolve it.
Skip any comment you aren't sure about and tell me which ones.
```

The agent:

1. Lists open threads, with the text, cell, or page each is on, using `comments_list`.
2. Makes each change with the edit tool for the document type, such as `docs_replace_text`.
3. Replies with `comment_reply` and closes the thread with `comment_resolve`.

Replies and resolves notify the people in each thread, and show your name. Read the agent's replies, and reopen any thread whose change you don't agree with. See [Comment and mention people](https://wafflebase.io/docs/collaborate/comments.md).

## Related

- [Review what an agent changed](https://wafflebase.io/docs/agents/review.md) to check and undo an agent's edits.
- [Limits and known gaps](https://wafflebase.io/docs/agents/limits.md) before a large request.
- [Use the MCP server](https://wafflebase.io/docs/developers/mcp.md#tools) for every tool and what it does.
