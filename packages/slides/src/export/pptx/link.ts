import { readLink, type SlideJump } from '../../model/links.js';
import { escapeXmlAttr } from './xml.js';

/**
 * The relationship of a link's target in the part being written: another
 * slide, or an external URL. `null` when the slide is not in the deck. Notes
 * have no resolver, so they lose their links.
 */
export type HyperlinkRIdResolver = (href: string) => string | null;

// Schemes that execute code or read local resources: never propagated into an
// exported deck even if present in the model (defense-in-depth).
const UNSAFE_HREF_SCHEMES = new Set(['javascript', 'data', 'vbscript', 'file']);

/**
 * Whether an `href` should be written as an external relationship. Export
 * semantics deliberately differ from the importer's `isSafeHref`
 * (`src/import/pptx/link.ts`), which is why this is not a shared allowlist:
 *   - **Requires an explicit scheme.** A scheme-less / relative / fragment
 *     target (`www.example.com`, `#slide2`) would be written as a
 *     `TargetMode="External"` relative file path and resolve to a broken
 *     link in PowerPoint, so it is dropped rather than exported wrong.
 *     (The importer accepts these because they resolve under the web app's
 *     own origin — a meaning that does not survive into a `.pptx`.)
 *   - **Blocks executable / local schemes** (`javascript:`, `data:`,
 *     `vbscript:`, `file:`).
 *   - **Passes every other scheme** (`http(s)`, `mailto`, `tel`, `sms`,
 *     `ftp`, …) — all legitimate external hyperlink targets that the
 *     import-side allowlist would have silently dropped.
 */
function isExportableHref(target: string): boolean {
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(target);
  if (!m) return false; // scheme-less / relative / fragment
  return !UNSAFE_HREF_SCHEMES.has(m[1].toLowerCase());
}

/** Where a show's jump goes ↔ `ppaction://hlinkshowjump?jump=`. */
const JUMP_NAMES: Readonly<Record<SlideJump, string>> = {
  next: 'nextslide',
  previous: 'previousslide',
  first: 'firstslide',
  last: 'lastslide',
  viewed: 'lastslideviewed',
  end: 'endshow',
};

/**
 * `<a:hlinkClick>`, or what else follows a link, for a stored one; nothing for
 * one we must not write.
 */
export function hlinkClickXml(
  href: unknown,
  resolve: HyperlinkRIdResolver | undefined,
  tag: 'hlinkClick' | 'hlinkHover' | 'hlinkMouseOver' = 'hlinkClick',
): string {
  if (typeof href !== 'string' || !href || !resolve) return '';
  const target = readLink(href);
  if (target?.kind === 'jump') {
    // `r:id` is required, and empty when the action needs no target.
    return `<a:${tag} r:id="" action="ppaction://hlinkshowjump?jump=${JUMP_NAMES[target.jump]}"/>`;
  }
  if (target?.kind === 'show') {
    // The resolver knows the number a show gets in the file.
    const id = resolve(href);
    return id
      ? `<a:${tag} r:id="" action="ppaction://customshow?id=${escapeXmlAttr(id)}&amp;return=${!!target.returns}"/>`
      : '';
  }
  const toSlide = target?.kind === 'slide';
  if (!toSlide && !isExportableHref(href)) return '';
  const rId = resolve(href);
  if (!rId) return '';
  const action = toSlide ? ' action="ppaction://hlinksldjump"' : '';
  return `<a:${tag} r:id="${escapeXmlAttr(rId)}"${action}/>`;
}

/** What a click on the poster of a medium is in a file. */
const PLAY_MEDIA = '<a:hlinkClick r:id="" action="ppaction://media"/>';

/** `xml` of one element with its links on the shape itself, its first `<p:cNvPr>`. */
export function withElementLink(
  xml: string,
  { link, hoverLink, playsMedia }: { link?: unknown; hoverLink?: unknown; playsMedia?: boolean },
  resolve: HyperlinkRIdResolver,
): string {
  const hlink =
    xml &&
    (hlinkClickXml(link, resolve) || (playsMedia ? PLAY_MEDIA : '')) + hlinkClickXml(hoverLink, resolve, 'hlinkHover');
  // `escapeXmlAttr` escapes `>`, so the tag ends at the first one.
  return hlink ? xml.replace(/<p:cNvPr ([^>]*)\/>/, (_, attrs) => `<p:cNvPr ${attrs}>${hlink}</p:cNvPr>`) : xml;
}
