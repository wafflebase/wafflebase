# Publish a form and collect responses

> Documentation index: https://wafflebase.io/docs/llms.txt

Choose who can respond, publish your form, send its link, and collect every response as a row in a linked sheet.

::: info Before you start
- You need edit access to the form to publish it, change its settings, or link a sheet.
- Respondents don't need edit access. They open the form link.
:::

## Choose who can respond

1. Open the form and click the **Settings** tab.
2. Under **Respondents**, pick an option in **Who can respond**:
   - **Workspace members** (the default): respondents sign in, and you see who answered.
   - **Anyone with the link**: respondents don't sign in, and responses are anonymous.
3. For workspace members, optionally turn on **Limit to one response per member**.
4. Optionally, write the **Confirmation message** respondents see after they submit.

Anonymous respondents can't be limited to one response each, because they don't sign in.

## Publish the form

1. Click **Publish** in the top right of the builder.
2. If the form has branching warnings, a dialog lists them. Click **Review** to fix them, or **Publish anyway**. See [Add sections and branches](https://wafflebase.io/docs/forms/sections-and-branching.md).

The form is live, and the **Send** panel opens with its link. The first publish also creates a response sheet named after the form, such as "Survey (Responses)", in the same folder, unless you already linked one.

Respondents see the version you last published. Edits to questions, the theme, and the **Respondents** settings stay private until you publish again. The form link never changes.

### Publish later changes

While there are unpublished edits, the header shows **Live · unpublished changes** and the button reads **Publish N changes**, such as **Publish 3 changes**. Hover over it to see what changed, for example "2 questions and the theme changed since the last publish." Click it to publish.

To drop your edits instead, click the arrow next to the header buttons (**More options**) and select **Discard changes**, then **Discard**. The form goes back to the published version for everyone editing it. Click **Undo** in the confirmation to bring the edits back.

When nothing waits to be published, the same menu offers **Publish again**.

### On a phone

Only **Publish** (or **Send** once nothing waits to be published) stays in the header. **Preview**, **Theme**, **Send**, **Publish again**, and **Discard changes** move to the **More** menu, and **Send** opens as a bottom sheet.

## Send the form link

1. Click **Send** in the header.
2. Click **Copy** next to **Form link** and paste the link where respondents will see it. It looks like `https://<your-server>/r/<public-id>`.

![Send form popover under the Send button with the form link, Copy, who can respond, and the response sheet](https://wafflebase.io/docs/images/forms/collect-responses-send-form.png)

The **Send** panel also lets you:

- Open the live form in a new tab to check it as respondents see it
- See who can respond, and click **Change** to jump to that setting
- See which sheet responses go to, and open it in a new tab
- Click **Share** on a phone or tablet to send the link with the device's share sheet
- Click **Reopen** when the form is closed

## Stop or reopen responses

1. Open the **Settings** tab.
2. Under **Responses**, turn off **Accepting responses**.
3. Optionally, edit the **Closed message**.

Respondents see your closed message right away. To take responses again, turn **Accepting responses** back on, or click **Reopen** in the **Send** panel.

Settings under **Responses** change the live form at once, without publishing: **Accepting responses**, **Closed message**, **Notify me of new responses**, and **Time zone**. Settings under **Respondents** reach respondents when you publish.

## Get notified of new responses

1. Open the **Settings** tab.
2. Under **Responses**, turn on **Notify me of new responses**.

The form's creator gets a notification in the bell, and a push notification in the [iPhone and iPad app](https://wafflebase.io/docs/start/ios.md). New responses gather into one notification until you read it. There are no email notifications. See [Review responses](https://wafflebase.io/docs/forms/review-responses.md).

## Link a sheet for responses

Responses go into a sheet tab named **Form responses**. Publishing creates a sheet for you. To use a different one:

1. Open the **Settings** tab.
2. Under **Response sheet**, click **Change sheet…**.
3. Click **Link a new sheet**, or pick an existing sheet from the list. Before the first publish, choose **Use an existing sheet…** first.

New responses go to a tab added to that sheet. Rows already written stay in the old sheet.

The tab's first row is a header: **Timestamp**, then one column per question in form order. Each response lands as a row below the last one, usually within a few seconds. The **Timestamp** uses the form's **Time zone**, or UTC.

Labels Wafflebase writes into the sheet follow your language setting. In Korean, the tab is **설문 응답** and the first column **타임스탬프**.

## Work with the response sheet

The response tab is an ordinary sheet tab. You can sort, filter, format, chart, and comment on responses, add your own columns such as status or owner, and rename, move, or insert columns. Responses keep landing in the right columns.

Changes to the form are safe too:

- **Rename a question.** Its header cell changes. Earlier answers stay in the same column.
- **Add a question.** A new column appears at the right.
- **Delete a question.** Its column and earlier answers stay.
- **Change a question's type.** It keeps its column.

Choice answers appear as option labels. Checkbox answers are joined with commas.

## Know what respondents see

- One page per section, with a progress bar and **Back**, **Next**, and **Submit** buttons.
- Answers stay in place if they reload the page in the same tab.
- If you publish while someone is answering, they see "This form was updated. Please review your answers and submit again." Their answers are kept.
- After submitting, they see your confirmation message and a **Submit another response** link, unless the form allows one response per member.
- The page follows their browser's language, so a Korean browser shows Korean buttons and messages. Your questions appear as you wrote them.
- On a workspace-members form, people who aren't signed in see **Sign in to respond**. People signed in to another account see **You can't respond to this form**, with **Sign in with another account**.
- Members who already responded to a one-response form see **You've already responded**.
- On an **Anyone with the link** form, a note says **Anonymous · no sign-in needed**.

![Respondent page for a Leaf-themed sign-up form with a green header and Name, Email, and Team questions](https://wafflebase.io/docs/images/forms/collect-responses-respondent-view.png)

## Know the limits

A sheet holds a limited number of responses, depending on how many questions a form has and how long the answers are. Rough estimates:

| Form | Responses per sheet |
|---|---|
| 3 short questions | about 12,000 |
| 10 short questions | about 5,000 |
| 5 questions with long answers (about 200 characters) | about 2,900 |
| 20 questions | about 2,200 |

The **Responses** tab shows how full the sheet is and warns you before it fills. When the sheet is full, Wafflebase keeps accepting responses and holds them; none is lost. Link a new sheet in **Settings** to resume writing them.

Other limits:

- A short answer holds up to 1,000 characters, and a paragraph up to 10,000.
- Each member can submit up to 10 responses a minute to a form. Anonymous submissions are limited to 60 a minute per form from one network address.
- Automated submissions that fill a hidden field are dropped.
- Submissions stay on the server for 30 days after they land in the sheet. The sheet keeps them after that.

## Automate forms

You can create a form, replace its definition, publish it, and read its responses from the [CLI](https://wafflebase.io/docs/developers/cli/forms.md) or the [REST API](https://wafflebase.io/docs/developers/api/forms.md). An AI agent connected through [MCP](https://wafflebase.io/docs/developers/mcp.md) can do the same. For ready-made prompts, see [Agent recipes](https://wafflebase.io/docs/agents/recipes.md).

## Known limitations

- A published form can't be unpublished. Turn off **Accepting responses** instead.
- Forms can't be embedded in a web page and have no QR code, pre-filled links, automatic close date, or respondent email collection.
- Responses can't be edited or deleted from the form. Edit or delete the row in the sheet.
- The CLI and agents replace a form's definition as a whole. Edits a teammate makes in the builder at the same moment can be overwritten.
- The CLI and agents can't close or reopen a form. Use **Settings** in the builder.

## Related

- [Build a form](https://wafflebase.io/docs/forms/build-a-form.md) to add questions and options.
- [Review responses](https://wafflebase.io/docs/forms/review-responses.md) to see charts and individual answers.
- [Run a workshop sign-up form](https://wafflebase.io/docs/forms/run-a-sign-up-form.md) for a worked example with time slots.
- [Share a document](https://wafflebase.io/docs/collaborate/share.md) to invite teammates to the form or the response sheet.
