# Add sections and branches

> Documentation index: https://wafflebase.io/docs/llms.txt

Split a form into pages with sections, and send respondents to a different section based on their answers.

A section starts a new page. Respondents see one page at a time, with a progress bar and **Back** and **Next** buttons. The last page shows **Submit**.

::: info Before you start
- You need **Editor** access to change a form.
- Branching needs at least two sections.
:::

## Split a form into sections

1. Click **Section** (the plus button) at the bottom of the outline. The new section appears after the selected item.
2. Type a **Section title**.
3. Optionally, turn on **Description** and type a description for the page.
4. Drag questions into the section in the outline.

To reorder a section, drag its row in the outline. To duplicate or delete it, use **Duplicate** or **Delete**, as for a question. See [Build a form](https://wafflebase.io/docs/forms/build-a-form.md#reorder-duplicate-and-delete-questions).

## Send respondents to a section

By default, respondents go from one page to the next. You can change where they go based on an answer or on the section they finish.

### Branch on an answer

1. Select a multiple choice or dropdown question.
2. Turn on **Go to section based on answer**.
3. In the **Go to** select beside each option, pick **Next section**, a section, or **Submit form**.

![Builder with "How will you join?" selected: In person goes to Section 2 Travel, Remotely to Section 3 Remote setup](https://wafflebase.io/docs/images/forms/sections-and-branching-branch.png)

Respondents who pick that option go to that section, or straight to submit. In the outline, each option shows a badge with where it goes: a section number such as **→ 3**, or **Submit**. Hover the badge to see the full target, such as "Goes to section 3 · Equipment".

### Set what comes after a section

1. Select the section in the outline.
2. Under **After this section**, pick the page that follows it, or choose to submit the form.

When several questions on a page branch, the last answered one decides. Questions on pages a respondent skips are never required and are not recorded.

## Test your branches

Choose options in the preview and click **Next**. The preview follows your branches like a respondent would, so you can check every path before you publish. See [Preview the form](https://wafflebase.io/docs/forms/build-a-form.md#preview-the-form).

## Fix branching warnings

The outline flags paths that may not work the way you meant, and shows the count, such as **2 branching issues**. Click a warning to go to the item it is about. Most warnings offer a one-click fix.

| Warning | What it means | Fix offered |
|---|---|---|
| Respondents sent to one section also answer the next | Two branch paths run together | **End here (Submit)** or **Continue to Section 3** |
| A path goes back to an earlier section | Respondents never see a section twice, so the form ends there | **Submit instead** or **Go to Section 4** |
| An option goes to a deleted section | Respondents skip to the next section | None; pick another section in **Go to** |

When you click **Publish** with warnings left, a dialog such as **1 branching warning** asks first. Click **Review** to go to the warning, or **Publish anyway** to publish as is.

## Known limitations

- Checkboxes questions can't branch. Use multiple choice or a dropdown.
- Branching only chooses the next section. You can't show or hide single questions based on an answer.

## Related

- [Build a form](https://wafflebase.io/docs/forms/build-a-form.md) to add the questions in each section.
- [Run a workshop sign-up form](https://wafflebase.io/docs/forms/run-a-sign-up-form.md) to see sections in a full form.
- [Publish a form and collect responses](https://wafflebase.io/docs/forms/collect-responses.md) when your branches work.
