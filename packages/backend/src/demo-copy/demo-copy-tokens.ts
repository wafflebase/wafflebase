import { parseDemoResetConfig } from '../demo-reset/demo-reset-config';

/**
 * The share tokens `POST /demo/copy` may copy from.
 *
 * Every homepage demo the daily reset already tracks
 * (`WAFFLEBASE_DEMO_RESET_TARGETS`), plus any listed in the optional
 * `WAFFLEBASE_DEMO_COPY_TOKENS` (comma-separated) for a demo that is not
 * reset. An allow-list rather than "any live share link": copying from a
 * share link would otherwise become a capability of every viewer link ever
 * handed out (docs/design/onboarding.md §5).
 */
export function demoCopyTokens(
  get: (key: string) => string | undefined,
): Set<string> {
  const tokens = new Set(
    parseDemoResetConfig(get).targets.map((target) => target.token),
  );
  for (const entry of (get('WAFFLEBASE_DEMO_COPY_TOKENS') ?? '').split(',')) {
    const token = entry.trim();
    if (token) tokens.add(token);
  }
  return tokens;
}
