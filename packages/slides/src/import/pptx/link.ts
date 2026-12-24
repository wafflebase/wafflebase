import { slideHref, type SlideJump } from '../../model/links';
import type { ImportReport } from './report';
import { resolveRelsTarget, type PptxRel } from './rels';
import { attr, NS } from './xml';

/** Part a link is written in, to look up what it points at. */
export interface LinkContext {
  rels?: Map<string, PptxRel>;
  /** Path of that part, e.g. `'ppt/slides/slide1.xml'`. */
  partPath?: string;
  report: ImportReport;
}

const SHOW_JUMPS = new Map<string, SlideJump>([
  ['nextslide', 'next'],
  ['previousslide', 'previous'],
  ['firstslide', 'first'],
  ['lastslide', 'last'],
]);

/**
 * `<a:hlinkClick>` as the string our links are stored as, or `undefined`. A
 * link that leads somewhere we cannot follow (another file, a program, a
 * custom show, an unsafe address) is counted.
 */
export function parseLink(hlink: Element | undefined, ctx: LinkContext): string | undefined {
  if (!hlink) return undefined;
  const action = attr(hlink, 'action') ?? '';
  const rid = hlink.getAttributeNS(NS.R, 'id') || hlink.getAttribute('r:id') || undefined;
  const rel = rid ? ctx.rels?.get(rid) : undefined;
  // Present but empty is how a link is switched off.
  if (action === 'ppaction://noaction' || (!rid && !action)) return undefined;
  const jump = /^ppaction:\/\/hlinkshowjump\?jump=(\w+)$/i.exec(action);
  const to = jump && SHOW_JUMPS.get(jump[1].toLowerCase());
  if (to) return slideHref({ kind: 'jump', jump: to });
  if (rel && !rel.external && rel.type === 'slide' && ctx.partPath) {
    // The importer names each slide after its part.
    return slideHref({ kind: 'slide', slideId: resolveRelsTarget(ctx.partPath, rel.target) });
  }
  if (!action && rel?.external && rel.target && isSafeHref(rel.target)) return rel.target;
  ctx.report.linksDropped += 1;
  return undefined;
}

/**
 * Allowlist of URL schemes safe to store as a link. Everything else
 * (javascript:, data:, vbscript:, file:, ...) is dropped: PPTX is an untrusted
 * format and a link is a click target.
 */
function isSafeHref(target: string): boolean {
  // Relative or protocol-relative URLs are safe (they resolve under
  // the host's own origin).
  if (!/^[a-z][a-z0-9+.-]*:/i.test(target)) return true;
  return /^(mailto|https?):/i.test(target);
}
