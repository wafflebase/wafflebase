# Share link cards — lessons

- Unfurlers cache cards per URL (X for about a week, with no purge tool);
  version the image URL (`?v=`) whenever its content can change.
- A pre-commit or pre-push gate that times out on files the branch never
  touched usually means machine load (check `uptime`): wait for it to drop
  and retry rather than chasing the tests.
- When moving a serving path to a new asset, keep the old asset as the
  fallback until every existing record has the new one.
