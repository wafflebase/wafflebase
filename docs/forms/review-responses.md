# Review responses

> Documentation index: https://wafflebase.io/docs/llms.txt

See a summary of a form's answers, page through individual responses, and work with them in the response sheet.

::: info Before you start
- The form must be published and linked to a response sheet. See [Publish a form and collect responses](https://wafflebase.io/docs/forms/collect-responses.md).
- Every response is a row in the linked sheet. The **Responses** tab reads from that sheet.
:::

## See a summary of the answers

1. Open the form and click the **Responses** tab.
2. Click **Summary**.

Each question gets its own card with how many people answered it, such as "12 of 15 answered":

- **Multiple choice**, **Checkboxes**, and **Dropdown** show a bar per option with its count and percentage. Checkbox percentages can add up to more than 100%, because a respondent can pick several options.
- **Linear scale** shows a bar per score, and **Rating** a bar per star count.
- **Short answer**, **Paragraph**, **Date**, **Time**, and **Date and time** show the five latest answers under **Latest answers**.

![Responses summary with a bar per team and the five latest session times for Pick a session](https://wafflebase.io/docs/images/forms/review-responses-summary.png)

The summary covers the first 1,000 responses. Past that, a note says how many it covers. Open the sheet for all of them.

## Read individual responses

1. In the **Responses** tab, click **Individual**.
2. Click **Previous** or **Next** to move between responses. The view opens on the newest one.
3. To jump to a response, type its number in the **Response** field and press `Enter`.

![Individual view showing response 14 of 14 with Previous, Next, the Response field, and Open row in sheet](https://wafflebase.io/docs/images/forms/review-responses-individual.png)

Each response shows when it was **Submitted** and every answer, with **No answer** for skipped questions. Columns you added to the sheet yourself, such as a status or owner, appear under **Other columns**.

To see the response in the sheet, click **Open row in sheet**. The sheet opens in a new tab at that row.

## Check the sheet's status

The top of the **Responses** tab shows the linked sheet and an **Open in sheet** button. It also shows:

- **N on the way to the sheet** while new responses are being written. They usually land within a few seconds.
- A meter, such as **Sheet 62% full**, once the sheet is half full. At 80% it warns you to link a new sheet in **Settings**.

If no sheet is linked, the tab says **No response sheet yet** and how many responses are waiting. Click **Link a new sheet** to create one. Waiting responses are kept and written to the sheet once it's linked.

## Get notified of new responses

1. Open the **Settings** tab.
2. Under **Responses**, turn on **Notify me of new responses**.

The form's creator gets a notification in the bell, and a push notification in the [iPhone and iPad app](https://wafflebase.io/docs/start/ios.md). New responses gather into one notification until you read it. There are no email notifications.

## Analyze responses in the sheet

1. In the **Responses** tab, click **Open in sheet**.
2. Work with the **Form responses** tab like any other sheet tab.

For example, you can:

- [Sort and filter](https://wafflebase.io/docs/sheets/sort-and-filter.md) to find answers that need follow-up
- [Add a chart](https://wafflebase.io/docs/sheets/charts.md) of a question's answers
- [Build a pivot table](https://wafflebase.io/docs/sheets/pivot-tables.md) to count answers by option
- [Add conditional formatting](https://wafflebase.io/docs/sheets/conditional-formatting.md) to highlight answers
- Add your own columns next to the answers, such as status, owner, or notes

New responses keep landing in the right columns while you work.

## Export responses

To save responses as a file, open the response sheet and export it from the header. The form itself has no export.

From a script, use the [CLI](https://wafflebase.io/docs/developers/cli/forms.md). This command writes up to 1,000 responses as CSV, one row per response with a column per question:

```bash
wafflebase forms responses <form-id> --limit 1000 --format csv > responses.csv
```

For more than 1,000 responses, add `--offset` to read the next page. See [Import and export files](https://wafflebase.io/docs/files/import-export.md) for what each editor exports.

## Edit or remove a response

Responses can't be edited or deleted from the form. To correct or remove one, edit or delete its row in the response sheet. The **Responses** tab reflects the sheet.

## Known limitations

- The summary covers only the first 1,000 responses.
- The summary shows the latest five answers for text, date, and time questions. Read the rest in the sheet or in **Individual**.
- Responses can't be exported, edited, or deleted from the form. Edit the sheet, or export with the CLI.

## Related

- [Publish a form and collect responses](https://wafflebase.io/docs/forms/collect-responses.md) to link a sheet and send the form.
- [Sheets](https://wafflebase.io/docs/sheets/index.md) to work with the response sheet.
- [Share a document](https://wafflebase.io/docs/collaborate/share.md) to give teammates access to the response sheet.
