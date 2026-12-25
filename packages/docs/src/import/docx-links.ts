/** Hyperlink targets and field instructions for the DOCX import. */
import { hasUrlAlteringChars, isSafeUrl } from '@wafflebase/core/url';

/**
 * A target the editor may link to, or `undefined`. A `.docx` is untrusted, so
 * only the shared protocol allowlist passes; relative and in-document targets
 * have nothing to point at once imported.
 */
export function externalHref(target: string, anchor?: string | null): string | undefined {
  const href = anchor && !target.includes('#') ? `${target}#${anchor}` : target;
  if (!isSafeUrl(href)) return undefined;
  // Store the string the URL parser judged, not one it would rewrite.
  // It also reads a backslash as a slash, which other URL readers do not.
  return hasUrlAlteringChars(href) || href.includes('\\') ? new URL(href).href : href;
}

/** Target of a `HYPERLINK "url" \\l "anchor"` field instruction. */
export function hyperlinkFieldTarget(instr: string): string | undefined {
  const m = /^\s*HYPERLINK\s+(?:"([^"]*)"|([^\s"\\]+))/i.exec(instr);
  const target = m?.[1] ?? m?.[2];
  if (!target) return undefined;
  // Quoted arguments are skipped whole: a tooltip may hold a "\l" of its own.
  const anchor = /^(?:[^"]|"[^"]*")*?\\l\s+(?:"([^"]*)"|([^\s"\\]+))/i.exec(instr);
  return externalHref(target, anchor?.[1] ?? anchor?.[2]);
}

/** Whether a field instruction is `PAGE`, whatever its switches. */
export function isPageField(instr: string): boolean {
  return /^\s*PAGE(?![\w.])/i.test(instr);
}
