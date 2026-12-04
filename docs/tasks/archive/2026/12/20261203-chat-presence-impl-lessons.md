# Lessons — chat presence implementation

- A TTL-filtered aggregate already treats an expired row as offline, so a
  sweeper that compares "before/after" over live rows never sees a change.
  The sweep's "before" must count the rows it is about to delete.
- Prisma binds JS numbers as `int8`; Postgres functions with `int`
  parameters (`make_interval(mins => …)`) need an explicit `::int` cast or
  the query fails at runtime with a 500.
- A regex written into TypeScript through a Python string loses one level of
  backslashes, and a tagged template then drops another (`\[` cooks to `[`).
  Pass SQL regex patterns as bound parameters from a TS constant instead.
- Making the composer's send path `await` unconditionally broke every
  synchronous-send test; keep the no-broadcast path synchronous.
