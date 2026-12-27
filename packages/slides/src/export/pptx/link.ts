import { readLink, type SlideJump } from '../../model/links.js';
import { readSound } from '../../model/media.js';
import { escapeXmlAttr } from './xml.js';

/**
 * The relationship of a link's target in the part being written: another
 * slide, or an external URL. `null` when the slide is not in the deck. Notes
 * have no resolver, so they lose their links.
 */
export interface HyperlinkRIdResolver {
  (href: string): string | null;
  /** The same for the file of a sound. Absent ⇒ links are silent. */
  sound?: SoundRIdResolver;
}

export type SoundRIdResolver = (src: string) => string | null;

/** `r:embed` and `name` of a stored sound; `stop` as it is, nothing for one without a file. */
export function soundAttrs(stored: unknown, resolve: SoundRIdResolver | undefined): string | undefined {
  const sound = readSound(stored);
  if (!sound || sound === 'stop') return sound;
  const rId = resolve?.(sound.src);
  return rId ? ` r:embed="${escapeXmlAttr(rId)}" name="${escapeXmlAttr(sound.name ?? '')}"` : undefined;
}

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
  storedSound?: unknown,
  keepTextColor = false,
): string {
  const attrs = targetAttrs(href, resolve);
  const sound = soundAttrs(storedSound, resolve?.sound);
  if (!sound && !attrs) return '';
  const open = `<a:${tag}${attrs || ' r:id="" action="ppaction://noaction"'}${sound === 'stop' ? ' endSnd="1"' : ''}`;
  const inner = (sound && sound !== 'stop' ? `<a:snd${sound}/>` : '') + (attrs && keepTextColor ? KEEP_TEXT_COLOR : '');
  return inner ? `${open}>${inner}</a:${tag}>` : `${open}/>`;
}

/** Without it PowerPoint paints the link in the theme's link color. */
const KEEP_TEXT_COLOR =
  '<a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}">' +
  '<ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/>' +
  '</a:ext></a:extLst>';

function targetAttrs(href: unknown, resolve: HyperlinkRIdResolver | undefined): string {
  if (typeof href !== 'string' || !href || !resolve) return '';
  const target = readLink(href);
  if (target?.kind === 'jump') {
    // `r:id` is required, and empty when the action needs no target.
    return ` r:id="" action="ppaction://hlinkshowjump?jump=${JUMP_NAMES[target.jump]}"`;
  }
  if (target?.kind === 'show') {
    // The resolver knows the number a show gets in the file.
    const id = resolve(href);
    return id ? ` r:id="" action="ppaction://customshow?id=${escapeXmlAttr(id)}&amp;return=${!!target.returns}"` : '';
  }
  const toSlide = target?.kind === 'slide';
  if (!toSlide && !isExportableHref(href)) return '';
  const rId = resolve(href);
  if (!rId) return '';
  const action = toSlide ? ' action="ppaction://hlinksldjump"' : '';
  return ` r:id="${escapeXmlAttr(rId)}"${action}`;
}

/** What a click on the poster of a medium is in a file. */
const PLAY_MEDIA = '<a:hlinkClick r:id="" action="ppaction://media"/>';

/** `xml` of one element with its links on the shape itself, its first `<p:cNvPr>`. */
export function withElementLink(
  xml: string,
  links: { link?: unknown; hoverLink?: unknown; linkSound?: unknown; hoverSound?: unknown },
  resolve: HyperlinkRIdResolver,
  playsMedia = false,
): string {
  const hlink =
    xml &&
    (hlinkClickXml(links.link, resolve, 'hlinkClick', links.linkSound) || (playsMedia ? PLAY_MEDIA : '')) +
    hlinkClickXml(links.hoverLink, resolve, 'hlinkHover', links.hoverSound);
  // `escapeXmlAttr` escapes `>`, so the tag ends at the first one.
  return hlink ? xml.replace(/<p:cNvPr ([^>]*)\/>/, (_, attrs) => `<p:cNvPr ${attrs}>${hlink}</p:cNvPr>`) : xml;
}
