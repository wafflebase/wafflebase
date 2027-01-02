# Ask for a date and time

> Documentation index: https://wafflebase.io/docs/llms.txt

Let respondents pick one time slot, such as an interview time or a booking, and limit how many people each slot takes.

A **Date and time** question shows respondents a calendar where only the days you allow can be picked. After they pick a day, its times appear as buttons.

::: info Before you start
- You need **Editor** access to change a form.
- At most 20 questions in one form can have a seat limit.
:::

## Set the days and times

1. Add a question and set its **Type** to **Date and time**. See [Build a form](https://wafflebase.io/docs/forms/build-a-form.md#add-a-question).
2. Under **Date range**, click the first day on the calendar, then the last day. To start from the day each person responds, turn on **From the day they respond**, so respondents can never pick a day that has passed. To leave the range open, turn on **No end date**.
3. Optionally, under **Available days**, choose the weekdays respondents can pick, such as Monday to Friday.
4. Under **Time**, set **From** and **To**, such as 09:00 to 18:00.
5. Set the **Interval**: **15 min**, **30 min**, or **1 hour**.

![Date and time settings: Jan 4 to 15, Monday to Friday, 10:00 to 16:00 hourly, 8 seats per slot with a waitlist](https://wafflebase.io/docs/images/forms/date-and-time-slots.png)

With 09:00 to 18:00 and 30-minute slots, the buttons run from 09:00 to 17:30, grouped into **Morning** and **Afternoon**. When the first day is the day they respond, today's times that have already passed are hidden.

If the end date has passed, or none of the chosen days falls in the date range, the builder warns you under the dates.

## Set the time zone

Days and times follow the form's time zone. Respondents see the time zone named under the times.

1. Open the form's **Settings** tab.
2. Under **Time zone**, search for and pick a zone. A new form starts in the time zone of the browser it was created in.

The same time zone is used for the response sheet's **Timestamp** column. See [Publish a form and collect responses](https://wafflebase.io/docs/forms/collect-responses.md).

## Limit seats per time slot

For bookings where each time can only take so many people, such as a class or a tour, set a seat limit. Slots fill first come, first served.

1. Select the **Date and time** question.
2. Under **Seats per time**, turn on **Limit seats**.
3. Enter the **People per time slot**, from 1 to 1,000.

Respondents see how many seats are left under each time, such as "3 left". A full time shows **Full** and can't be picked.

If two people pick the last seat at the same moment, only the first gets it. The other sees "That time just filled up. Pick another time." and picks another; their other answers are kept. A respondent who gets a seat sees "Your booking is confirmed." after submitting.

Seats already taken stay taken when you publish changes, even if you lower the limit.

## Take a waitlist when a time is full

With **Limit seats** on, turn on **Take a waitlist when full**. A full time then shows **Join waitlist**, or the line length such as **Waitlist · 2**, and still takes answers. Those respondents are told their place in line, such as "You're #2 on the waitlist". The sheet shows it next to the time, such as `2026-12-23 14:30 (waitlist 2)`.

## See where answers land

The answer lands in the sheet as the date and time, such as `2026-03-04 14:30`. Wafflebase checks the slot again when the response arrives, so an answer outside the days and hours you set is refused, and the respondent is asked to pick another time.

## Known limitations

- A waitlisted person doesn't move up when a seat opens. Contact them yourself.
- Respondents can't cancel or change a booking, and seats aren't released automatically.

## Related

- [Run a workshop sign-up form](https://wafflebase.io/docs/forms/run-a-sign-up-form.md) to build a full booking form with seat limits.
- [Review responses](https://wafflebase.io/docs/forms/review-responses.md) to see who booked which time.
- [Add sections and branches](https://wafflebase.io/docs/forms/sections-and-branching.md) to ask different follow-ups per booking.
