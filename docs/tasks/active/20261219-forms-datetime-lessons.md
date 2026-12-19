# Forms: date-and-time question — lessons

- Land the shared contract (types + helpers) before fanning work out, so
  parallel agents build against one seam instead of guessing it.
- Give each parallel agent an owned set of files and forbid commits; the
  lead integrates and commits. No merge conflicts, one verify run.
- Look at a new inspector panel at its real width: controls sized for a
  page wrapped in the ~190px inspector column.
- Round 1: renderer time-zone wiring untested (added a zone-dependent FormRenderer test); publish refused a fixed span with no weekday that the builder could write silently (rule moved to core dateTimeSpanHasWeekday, shared by the sanitizer and a builder warning).
- Round 2: draft reads 400ed on an empty weekday span (check moved to publish only); two calendar implementations diverged on week start (shared calendar-month.ts, Sunday first); no test of a valid answer reaching onSubmit (added); carried builder-warning finding disputed with evidence (already fixed in round 1).
- Round 3 (bound; four lenses recorded no finding): turning off the response-day start could write start > end, which the read path rejected (builder pins start to a passed end; end-before-start moved to publish only).
