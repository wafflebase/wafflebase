---
title: Publish a form and collect responses
description: Choose who can respond, publish a form, link a sheet for its responses, and read them from the sheet, the CLI, or an AI agent.
type: how-to
---

# Publish a form and collect responses

Choose who can respond, publish your form, and link a sheet where every response lands as a row.

::: info Before you start
- You need edit access to the form to publish it or link a sheet.
:::

## Choose who can respond

1. Open the form and click the **Settings** tab.
2. Pick who can respond:
   - Workspace members (the default): respondents must sign in and belong to your workspace.
   - Anyone with the link: respondents don't need to sign in.
3. For workspace members, optionally allow only one response per member.
4. Optionally, write the confirmation message respondents see after they submit, and the message they see when the form is closed.

People outside your workspace can't be limited to one response each, because they don't sign in.

## Publish the form

1. Click **Publish** in the top right of the builder.
2. The **Send** panel opens with the form link, who can respond, and the response sheet. Copy the link and share it. It looks like `https://<your-server>/r/<public-id>`.

The first publish also creates a response sheet named after the form, such as "Survey (Responses)", in the same folder, unless you already linked one. The labels Wafflebase writes into the sheet (sheet name, tab name and the Timestamp header) follow your language setting: in Korean the sheet is "설문 (응답)", the tab **설문 응답** and the first column **타임스탬프**.

Respondents see the version you last published. Question, theme and audience edits stay private until you publish again: the button reads **Publish changes** while there are unpublished edits, and **Discard changes** in its menu returns the draft to the published version. The form link stays the same when you publish again.

Some settings apply to the live form at once, without publishing. In **Settings**, each row is marked **Applies now** or **On publish**:

- **Applies now:** accepting responses, the closed message, notifications and the time zone
- **On publish:** who can respond, one response per member, and the confirmation message

To stop taking responses, turn off accepting responses in **Settings** or use **Reopen** in the **Send** panel to open again. Respondents see your closed message right away.

## Link a sheet for responses

Responses go into a sheet tab named **Form responses**. Publishing links a new sheet automatically; to keep responses with other data instead, choose an existing sheet:

1. Open the form and click the **Settings** tab.
2. Under **Response sheet**, choose **Change sheet…** (or **Use an existing sheet…** before the first publish) and pick a sheet. New responses go to a tab added to it; rows already written stay where they are.

The tab's first row is a header: **Timestamp**, then one column per question in form order. Each new response is added as a row below the last one, usually within a few seconds of being submitted. The **Timestamp** is written in the form's time zone (or UTC, labeled as such). The **Responses** tab shows how many responses are on the way to the sheet.

## Work with the response sheet

The response tab is an ordinary sheet tab, so you can:

- Sort, filter, format, chart, and comment on responses
- Add your own columns next to the answers, such as status, owner, or notes
- Rename, move, or insert columns

Responses keep landing in the right columns while you do this. Changes to the form are safe too:

- **Rename a question.** Its header cell changes to the new title. Earlier answers stay in the same column.
- **Add a question.** A new column appears at the right.
- **Delete a question.** Its column and earlier answers stay in the sheet.
- **Change a question's type.** It keeps its column.

Choice answers appear as option labels. Checkbox answers are joined with commas.

## Know the limits

A sheet holds a limited number of responses, depending on how many questions a form has and how long the answers are. Rough estimates:

| Form | Responses per sheet |
|---|---|
| 3 short questions | about 12,000 |
| 10 short questions | about 5,000 |
| 5 questions with long answers (about 200 characters) | about 2,900 |
| 20 questions | about 2,200 |

When a sheet nears its limit, the builder warns you. When it is full, Wafflebase keeps accepting responses and holds them until you link a new sheet; no response is lost. Link a new sheet from the **Responses** tab to resume writing responses.

Other limits:

- A short answer holds up to 1,000 characters, and a paragraph up to 10,000.
- Forms open to anyone with the link have a submission rate limit, so a burst of automated submissions is slowed down.

## Use forms from the CLI

The [CLI](/developers/cli/) can create and edit forms, publish them, and read responses.

```bash
# Create a form, with its questions from a JSON file
wafflebase forms create --title "Equipment request" --from-json form.json

# Print a form's definition, edit it, and save it back
wafflebase forms get <form-id> > form.json
wafflebase forms set <form-id> --from-json form.json

# Publish it and print the respondent URL
wafflebase forms publish <form-id>

# Link a new response sheet, or an existing one
wafflebase forms link <form-id>
wafflebase forms link <form-id> --sheet <sheet-id>

# Check the publication, linked sheet, and response counts
wafflebase forms status <form-id>

# Read responses, 50 at a time, as a table
wafflebase forms responses <form-id> --limit 50 --format table

# Submit a response by the public ID from `forms status`
wafflebase forms submit <public-id> --answers '{"<question-id>": "Laptop"}'
```

`--answers` takes a JSON object of question IDs to answers, or a path to a file holding one. Choice and dropdown answers are option IDs, checkbox answers are arrays of option IDs, scale and rating answers are numbers as strings, dates are `YYYY-MM-DD`, and times are `HH:MM`. A rejected submission exits with `INVALID_ANSWERS` and names each question and the problem.

A form definition is a JSON object with `title`, `description`, `items` (questions and sections, each with an `id`), `theme`, and `settings`. The easiest way to get one is `forms get` on a form you built in the browser. When you edit a definition, keep the IDs of existing questions and options so their answers stay in the same sheet columns, and give new items new IDs. An invalid definition is rejected with a message that names the field. Changes reach respondents the next time you publish.

`forms status` and `forms publish` print the respondent link as `respondUrl`. It is `null` until the form is published, and also when the server has no `FRONTEND_URL` set.

## Use forms from an AI agent

An agent connected through [MCP](/developers/mcp) can work with forms:

- `create_document` with type `form` creates a form.
- `read_document` on a form returns its definition and status.
- `forms_set_definition` replaces the definition. Clients ask you before running it.
- `forms_publish` publishes the form and returns the respondent URL.
- `forms_status` shows the publication, linked sheet, and response counts.
- `forms_responses` reads responses, with `offset` and `limit` for paging.

## Known limitations

- The CLI and agents replace a form's definition as a whole. Edits a teammate makes in the builder at the same moment can be overwritten.
- Responses can't be edited after they are submitted. Edit the row in the sheet instead.

## Related

- [Forms](/forms/) to build questions, sections, and branches.
- [Sheets](/sheets/) to analyze responses.
- [Share a document](/collaborate/share) to invite teammates to the form or the response sheet.
