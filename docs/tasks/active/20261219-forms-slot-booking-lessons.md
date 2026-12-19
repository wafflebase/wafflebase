# Forms: first-come slot booking — lessons

- Decide the seat under a Postgres lock at submit; the sheet is written later and cannot be the source of truth for counts.
- A seat decision belongs under an existing serializing lock when one already orders the writes; a second lock only adds ordering risk.
- Read the live labels at zero: counters that make sense at n can read oddly at 0.
