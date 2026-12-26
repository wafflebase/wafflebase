# Run a workshop sign-up form

> Documentation index: https://wafflebase.io/docs/llms.txt

Build a workshop sign-up form with bookable session times, publish it to your workspace, test it, and close it when the seats run out. It takes about 15 minutes.

You will add text, dropdown, and date and time questions, check email addresses, cap each session at 8 seats with a waitlist, pick a theme, and read the responses in the form and in its sheet.

::: info Before you start
- You need to be a member of a workspace where you can create documents. See [Workspaces](https://wafflebase.io/docs/collaborate/workspaces.md).
- Use a computer. The phone builder works differently; see [Use Wafflebase on a phone](https://wafflebase.io/docs/start/phone.md).
:::

## 1. Create the form

1. In your workspace, click **New**, then select **New form**. A form named **Untitled form** opens with one empty question selected.
2. Click **Untitled form** in the header, type `Workshop sign-up`, and press `Enter`.
3. In the outline on the left, click the **Workshop sign-up** row at the top.
4. In **Description**, type the text below.

```text
Sign up for the hands-on data workshop. Each session runs one hour and has 8 seats.
```

The preview on the right shows the new title and description at the top of the form.

## 2. Ask for a name and an email

1. In the outline, click the first question.
2. In **Question**, type `Name`. The **Type** is already **Short answer**.
3. Turn on **Required**.
4. Click **+ Question** at the bottom of the outline. The new question is also a short answer.
5. In **Question**, type `Email`, and turn on **Required**.
6. Under **Response validation**, select **Email**.

The outline lists **Name** and **Email**. Respondents who type something that isn't an email address see `Enter an email address, like name@example.com.`

## 3. Ask for a team

1. Click **+ Question**.
2. In **Question**, type `Team`.
3. Open **Type** and select **Dropdown**.
4. Click **Option 1** and type `Design`. Press `Enter` to add the next option.
5. Add `Engineering`, `Marketing`, and `Sales` the same way.

The preview shows a **Team** dropdown with four options.

## 4. Let people pick a session

1. Click **+ Question**, type `Pick a session` in **Question**, and turn on **Required**.
2. Open **Type** and select **Date and time**.
3. On the **Date range** calendar, click a Monday about two weeks from now, then click the Friday of the following week.
4. Under **Available days**, click **Sat** and **Sun** to turn them off.
5. Under **Time**, set the first box to `10:00` and the second to `16:00`, then click **1 hour**.
6. Under **Seats per time**, turn on **Limit seats**, type `8` in **People per time slot**, and turn on **Take a waitlist when full**.

The line under the settings sums up the question, for example `Jan 4 – Jan 15 · Mon, Tue, Wed, Thu, Fri · 10:00–16:00 · every hour · 8 per slot · waitlist`. Each weekday offers six sessions, from 10:00 to 15:00.

## 5. Ask about dietary needs

1. Click **+ Question**.
2. In **Question**, type `Dietary needs`.
3. Open **Type** and select **Paragraph**.
4. Turn on **Description** and type `Allergies or meal preferences for the lunch break. Leave blank if none.`

The form now has five questions. Only **Team** and **Dietary needs** are optional.

## 6. Pick a theme

1. Click **Theme** at the top of the preview. In a narrower window, **Theme** is in the header. The **Theme** panel replaces the question settings.
2. Under **Preset**, click **Leaf**.
3. Click **Back to question**.

The preview takes the green Leaf colors. Theme changes reach respondents when you publish.

## 7. Set who can respond

1. Click the **Settings** tab at the top of the form.
2. Under **Who can respond**, check that **Workspace members** is selected.
3. Turn on **Limit to one response per member**.
4. In **Confirmation message**, type the text below.

```text
Thanks for signing up. We'll send the room details the day before your session.
```

Respondents sign in with their workspace account, and each member can sign up once.

## 8. Publish and copy the link

1. Click **Publish** in the top right.
2. In the **Send form** popover, click **Copy** next to **Form link**.
3. Paste the link into your team's chat channel or an email.

The header shows **Published · Live**. Wafflebase creates a sheet named **Workshop sign-up (Responses)** in the same folder as the form, and every response lands there as a row.

## 9. Submit a test response

1. Open the form link in a new browser tab.
2. Fill in the form with the sample answers below.
3. On the calendar, click the first Monday, then click **10:00** under **Available times**. The slot shows **8 left**.
4. Click **Submit**.

| Question | Answer |
|---|---|
| Name | `Alice Kim` |
| Email | `alice@example.com` |
| Team | Design |
| Dietary needs | `Vegetarian` |

The page shows your confirmation message and `Your booking is confirmed.` If you reload the link, it shows **You've already responded**, because each member can respond once.

## 10. Check the responses

1. Go back to the form's tab and click the **Responses** tab.
2. Click **Individual** to see Alice's answers.
3. Click **Open row in sheet**.

The response sheet opens on the **Form responses** tab. It has a Timestamp column and one column per question, titled with the question:

```text
Timestamp	Name	Email	Team	Pick a session	Dietary needs
2026-12-21 09:42:10	Alice Kim	alice@example.com	Design	2027-01-04 10:00	Vegetarian
```

Your timestamp shows when you submitted, and the session cell shows the date and time you picked. Rows can take a few seconds to appear. When a session fills, the next people join its waitlist, and their session cell ends with a position such as `(waitlist 2)`.

## 11. Close the form when it's full

1. Click the **Settings** tab.
2. Under **Responses**, turn off **Accepting responses**.

The header shows **Published · Closed**, and anyone who opens the link sees `This form is no longer accepting responses.` To take sign-ups again, click **Send** and then **Reopen**.

## Final check

Your finished form should have:

- Five questions in the outline: **Name**, **Email**, **Team**, **Pick a session**, and **Dietary needs**, with **Name**, **Email**, and **Pick a session** marked required
- The Leaf theme in the preview
- **Published · Closed** in the header
- One response on the **Responses** tab, and one matching row on the **Form responses** tab of **Workshop sign-up (Responses)**

![Finished Workshop sign-up form with five questions, the Leaf theme, and Published · Closed in the header](https://wafflebase.io/docs/images/forms/run-a-sign-up-form-final.png)

## What you learned

- A new question copies the type of the selected one, and **Response validation** checks typed answers such as email addresses.
- A **Date and time** question offers bookable slots, with a seat limit and an optional waitlist.
- Questions, theme, and respondent settings reach respondents when you publish. **Accepting responses** changes the live form right away.

## Next steps

- [Build a form](https://wafflebase.io/docs/forms/build-a-form.md) to learn every question type and how to reorder them.
- [Add sections and branching](https://wafflebase.io/docs/forms/sections-and-branching.md) to send people to different questions based on their answers.
- [Review responses](https://wafflebase.io/docs/forms/review-responses.md) to read the summary charts and work with the response sheet.
- [Collect responses](https://wafflebase.io/docs/forms/collect-responses.md) to share a form with people outside your workspace.
