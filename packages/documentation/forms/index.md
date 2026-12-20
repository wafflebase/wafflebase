---
title: Forms
description: A form collects answers from people inside or outside your workspace, and every response becomes a row in a sheet you can analyze.
type: overview
---

# Forms

A form collects answers from people inside or outside your workspace, and every response becomes a row in a sheet you can analyze.

Use it to:

- Take in requests, incident reports, or sign-ups from your team
- Run surveys and feedback forms that respondents fill in on a phone
- Sort, filter, chart, and comment on responses with the sheet tools you already use

## Get started

1. In your workspace, click **New**, then select **New form**. A form named **Untitled form** opens with one question.
2. Add questions and sections. See [Build a form](#build-a-form).
3. Click **Publish**, then share the link. See [Publish a form and collect responses](/forms/collect-responses).

Click the form's title in the header to rename it. Changes save automatically, and your team can edit the form with you at the same time.

## Build a form

The builder has three parts: an outline of sections and questions on the left, the selected item in the middle, and a preview of what respondents see on the right.

1. Click **+ Question** at the bottom of the outline.
2. Type the question title, then pick a type. See [Question types](#question-types).
3. To make the question mandatory, turn on **Required**.
4. To check typed answers, add response validation. See [Check answers](#check-answers).

Drag rows in the outline to reorder questions, within a section or across sections. The preview scrolls to the question you select.

## Question types

| Type | What respondents do | Options |
|---|---|---|
| Short answer | Type one line, up to 1,000 characters | Response validation |
| Paragraph | Type longer text, up to 10,000 characters | Response validation |
| Multiple choice | Pick one option | Options, go to section |
| Checkboxes | Pick any number of options | Options |
| Dropdown | Pick one option from a list | Options, go to section |
| Linear scale | Pick a number on a scale | Low end 0 or 1, high end 2 to 10, end labels |
| Rating | Pick a number of stars | 3 to 10 stars |
| Date | Pick a date | |
| Time | Pick a time | |
| Date and time | Pick a day on a calendar, then a time slot | Dates, weekdays, hours, slot length, seats per slot, waitlist |

## Ask for a date and time

A **Date and time** question asks respondents to pick one slot, such as an interview time or a booking. You choose which days and hours they can pick.

1. Add a question and set its type to **Date and time**.
2. Set the first day. Pick a date on the calendar, or choose from the day they respond, so respondents can never pick a day that has passed.
3. Set the last day. Pick a date on the calendar, or choose no end date.
4. Optionally, choose the weekdays respondents can pick, such as Monday to Friday.
5. Set the hours, such as 09:00 to 18:00, and how long each slot is: 15, 30, or 60 minutes.

Respondents see a calendar where only the allowed days can be picked. After they pick a day, its times appear as buttons. With 09:00 to 18:00 and 30-minute slots, the buttons run from 09:00 to 17:30. When the first day is the day they respond, today's times that have already passed are hidden.

Days and times follow the form's time zone, set in **Settings**. The answer lands in the sheet as the date and time, such as `2026-03-04 14:30`. Wafflebase checks the slot again when the response arrives, so an answer outside the days and hours you set is refused.

### Limit seats per time slot

For bookings where each time can only take so many people, such as a class or a tour, turn on **Limit seats** and enter the **People per time slot**, from 1 to 1,000. Slots fill first come, first served.

- Respondents see how many seats are left under each time, such as "3 left". A full time shows **Full** and can't be picked.
- If two people pick the last seat at the same moment, only the first gets it. The other is told the time just filled up and picks another; their answers are kept.
- Turn on **Take a waitlist when full** to keep taking answers for a full time. Those respondents are told their place in line, such as "You're #2 on the waitlist", and the sheet shows it next to the time, such as `2026-12-23 14:30 (waitlist 2)`.

Seats aren't released or moved automatically: a waitlisted person doesn't move up when someone drops out, so contact them yourself when a seat opens. Seats already taken stay taken when you publish changes, even if you lower the limit.

## Check answers

Short answer and paragraph questions can check what respondents type before they move on:

| Rule | Accepts |
|---|---|
| Number | A number, optionally between a minimum and a maximum |
| Length | Text with at least or at most a number of characters |
| Email | An email address |
| URL | An `http` or `https` address |
| Regular expression | Text that matches a pattern you enter |

An answer that fails its rule shows an error under the question, and the respondent can't continue until it is fixed.

## Split a form into sections

A section starts a new page. Respondents see one page at a time, with a progress bar and **Back** and **Next** buttons. The last page shows **Submit**.

1. Click **+ Section** at the bottom of the outline.
2. Give the section a title and, optionally, a description.
3. Drag questions into the section in the outline.

## Send respondents to a section

By default, respondents go from one page to the next. You can change where they go based on an answer or on the section they finish.

**Branch on an answer.** In a multiple choice or dropdown question, choose a section in the select beside an option. Respondents who pick that option go to that section, or straight to submit.

**Set what comes after a section.** Select the section in the outline and choose the page that follows it, or choose to submit the form.

When several questions on a page branch, the last answered one decides. Questions on pages a respondent skips are never required and are not recorded. To test your branches, choose options in the preview; it follows them like a respondent would.

## Pick a theme

A theme sets how the respondent page looks. It does not change the builder.

1. Click **Theme** above the preview.
2. Pick a preset: Maple, Denim, Leaf, Berry, Charcoal, or Plain.
3. Optionally, upload a header image, pick an accent color, choose a font pairing, and set the background to plain or tinted.

Accent colors are limited to ones that stay readable on the form. Theme changes reach respondents the next time you publish.

## On a phone

On a narrow screen, the outline fills the screen. Tap a question to edit it on its own screen, and tap the back button to return. Open the preview from the header. Respondents can fill in any form on a phone.

## Next steps

- [Publish a form and collect responses](/forms/collect-responses) to choose who can respond and link a sheet.
- [Share a document](/collaborate/share) to invite teammates to edit the form with you.
