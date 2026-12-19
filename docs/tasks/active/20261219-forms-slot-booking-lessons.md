# Forms: first-come slot booking — lessons

- Decide the seat under a Postgres lock at submit; the sheet is written later and cannot be the source of truth for counts.
- A seat decision belongs under an existing serializing lock when one already orders the writes; a second lock only adds ordering risk.
- Read the live labels at zero: counters that make sense at n can read oddly at 0.
- Round 1: per-question booking reads under the row lock (one grouped read; ≤20 capacity questions at publish); unbounded /slots aggregate (31-day window, 20k-group cap, per-form read limit); useSlotCounts untested (6 hook tests).
- Round 2: clean (all six lenses passed).
