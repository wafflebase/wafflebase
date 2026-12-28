import { hasUrlAlteringChars, isSafeUrl } from '@wafflebase/core/url';

/** Longest target Excel takes; a detected link has the same bound. */
const MaxTargetLength = 2048;

/** A `HYPERLINK` whose arguments are text, so it computes nothing. */
const LiteralHyperlink =
  /^=\s*HYPERLINK\s*\(\s*"((?:[^"]|"")*)"\s*(?:,\s*"((?:[^"]|"")*)"\s*)?\)\s*$/i;

/**
 * Whether a stored link may be clicked: web and mail addresses only, and none
 * with a user name, which can make one host look like another.
 */
export function isLinkTarget(url: string): boolean {
  if (url.length > MaxTargetLength || hasUrlAlteringChars(url)) return false;
  if (!isSafeUrl(url)) return false;
  const { protocol, username, password } = new URL(url);
  return (
    ['http:', 'https:', 'mailto:'].includes(protocol) && !username && !password
  );
}

/** The link a formula cell holds, when its target is known and safe. */
export function parseHyperlinkFormula(
  formula: string,
): { url: string; label: string } | undefined {
  const match = LiteralHyperlink.exec(formula);
  if (!match) return undefined;
  const [url, label = url] = match
    .slice(1)
    .map((arg) => arg?.replace(/""/g, '"'));
  return isLinkTarget(url) ? { url, label } : undefined;
}

export function toHyperlinkFormula(url: string, label: string): string {
  const quote = (text: string) => `"${text.replace(/"/g, '""')}"`;
  return `=HYPERLINK(${quote(url)},${quote(label)})`;
}
