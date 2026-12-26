# Build a form

> Documentation index: https://wafflebase.io/docs/llms.txt

Add questions to a form, pick their types, mark them required, check answers, and preview the form the way respondents see it.

The **Questions** tab has three parts: an outline of sections and questions on the left, the selected item in the middle, and a preview on the right. Changes save automatically, and respondents see them after you publish.

::: info Before you start
- You need **Editor** access to change a form.
- To start with questions already in place, use a form template such as **IT Equipment Request** or **Employee Pulse Survey**. See [Templates](https://wafflebase.io/docs/collaborate/templates.md).
:::

## Add a question

1. Open the form on the **Questions** tab.
2. Click **Question** (the plus button) at the bottom of the outline. The new question appears after the selected item.
3. Type the question in **Question**.
4. Pick a type in **Type**. See [Question types](#question-types).
5. To make the question mandatory, turn on **Required**. Respondents must answer it before they can continue.

The preview scrolls to the question you select.

::: tip
Type `/` in an empty question title to choose its type, and press `Enter` in the title to add the next question. See [Keyboard shortcuts](https://wafflebase.io/docs/forms/keyboard-shortcuts.md).
:::

### Give the form a title and description

Click the first row of the outline, **Form title and description**. Type the **Form title** and, optionally, a **Description** that tells respondents what to know before they start.

### Add help text to a question

Turn on **Description** under the question, then type the help text. It shows under the question for respondents.

## Question types

| Type | What respondents do | Options |
|---|---|---|
| Short answer | Type one line, up to 1,000 characters | Response validation |
| Paragraph | Type longer text, up to 10,000 characters | Response validation |
| Multiple choice | Pick one option | Options, go to section |
| Checkboxes | Pick any number of options | Options |
| Dropdown | Pick one option from a list | Options, go to section |
| Linear scale | Pick a number on a scale | **From** 0 or 1, **To** 2 to 10, low and high labels |
| Rating | Pick a number of stars | 3 to 10 **Stars** |
| Date | Pick a date | |
| Time | Pick a time | |
| Date and time | Pick a day on a calendar, then a time slot | Dates, days, hours, interval, seats per slot, waitlist |

To set up a **Date and time** question, see [Ask for a date and time](https://wafflebase.io/docs/forms/date-and-time.md). To send respondents to a section based on a multiple choice or dropdown answer, see [Add sections and branches](https://wafflebase.io/docs/forms/sections-and-branching.md#send-respondents-to-a-section).

## Edit options

Multiple choice, checkboxes, and dropdown questions list options under **Options**.

- To add one, click **Add option**.
- To reorder, drag an option by its handle.
- To remove one, click the remove button beside it.

## Check answers

Short answer and paragraph questions can check what respondents type before they move on.

1. Select the question.
2. Under **Response validation**, pick a rule. By default it is **None**.
3. Fill in the rule's details, such as a **Minimum** and **Maximum**.

| Rule | Accepts |
|---|---|
| Number | A number, optionally between a minimum and a maximum |
| Length | Text with at least or at most a number of characters |
| Email | An email address |
| URL | An `http` or `https` address |
| Pattern | Text that matches a **Regular expression** you enter, up to 200 characters |

An answer that fails its rule shows an error under the question, and the respondent can't continue until it is fixed. If a pattern isn't a valid regular expression, or a minimum is larger than the maximum, the builder warns you under the field.

## Reorder, duplicate, and delete questions

- **Reorder**: drag rows in the outline, within a section or across sections. Or select a row and press `Alt+↑` or `Alt+↓`.
- **Duplicate**: select a question or section and click **Duplicate**, or press `⌘+D` / `Ctrl+D`.
- **Delete**: select it and click **Delete**, or press `Delete`. Click **Undo** in the **Item deleted** message to bring it back.

Press `⌘+Z` / `Ctrl+Z` to undo any change, and `⌘+Shift+Z` / `Ctrl+Shift+Z` to redo it.

## Preview the form

The preview shows the form as respondents see it, with its theme. It follows the question or section you select.

1. On a wide screen, the preview sits beside the outline. On a narrower one, click **Preview** (the eye icon) in the header.
2. To switch between layouts, pick **Phone** or **Desktop** at the top of the preview.
3. Answer questions and click **Next** to move through the pages. The preview follows your branches like a respondent would.

Submitting from the preview records nothing. It shows "This is a preview, so the answers weren't recorded."

### On a phone

The outline fills the screen. Tap a question to edit it on its own screen, and tap the back button to return to the outline. To preview, open the **⋮** menu in the header and select **Preview**.

## Known limitations

- Questions can't hold images. The only image on a form is the [theme's header image](https://wafflebase.io/docs/forms/themes.md#add-a-header-image).
- There are no file upload or grid questions.
- **Pattern** rules are checked only in the respondent's browser, not when the response arrives.

## Related

- [Add sections and branches](https://wafflebase.io/docs/forms/sections-and-branching.md) to split the form into pages.
- [Change how a form looks](https://wafflebase.io/docs/forms/themes.md) to change how the respondent page looks.
- [Publish a form and collect responses](https://wafflebase.io/docs/forms/collect-responses.md) when the form is ready.
- [Keyboard shortcuts](https://wafflebase.io/docs/forms/keyboard-shortcuts.md) for every builder key.
