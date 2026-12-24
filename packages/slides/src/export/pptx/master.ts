import type { Master } from '../../model/master.js';
import type { ElementXmlCtx } from './group.js';
import { backgroundToXml, EMPTY_SP_TREE, spTreeXml } from './slide.js';

/**
 * Default OOXML `<p:clrMap>` attribute string (identity mapping).
 *
 * The master's clrMap translates logical slot aliases (bg1/tx1/bg2/tx2) to
 * actual scheme slot names. The default OOXML mapping is:
 *   bg1→lt1, tx1→dk1, bg2→lt2, tx2→dk2; accent/hlink are identity.
 * We emit the identity mapping explicitly so PowerPoint reads the file cleanly.
 */
export const DEFAULT_CLR_MAP_ATTRS =
  'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" ' +
  'accent1="accent1" accent2="accent2" accent3="accent3" ' +
  'accent4="accent4" accent5="accent5" accent6="accent6" ' +
  'hlink="hlink" folHlink="folHlink"';

/**
 * Serialize a `Master` to `ppt/slideMasters/slideMasterN.xml` content.
 *
 * v1 scope:
 * - Background picture or fill, solid, gradient or pattern.
 * - The decoration (`staticElements`) becomes the master's shapes; it needs
 *   `ctx` to wire its images and links, and is left out without one.
 * - Standard `<p:clrMap>` with the OOXML identity mapping.
 * - `<p:sldLayoutIdLst>` lists the master's layout relationships
 *   (`layoutIds`, in order). PowerPoint and LibreOffice tolerate an empty
 *   list, but Keynote refuses to open a package whose master names none of
 *   the layouts its relationships point at.
 * - No `<p:txStyles>` — placeholder typography overrides are deferred to v1.5.
 */
export function masterToXml(
  master: Master,
  layoutIds: readonly LayoutId[],
  ctx?: ElementXmlCtx,
): string {
  const { image, fill = { kind: 'role' as const, role: 'background' as const } } = master.background ?? {};

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<p:sldMaster` +
    ` xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"` +
    ` xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"` +
    ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"` +
    `>` +
    `<p:cSld>` +
    backgroundToXml({ fill, image }, ctx) +
    (ctx ? spTreeXml(master.staticElements ?? [], ctx).xml : EMPTY_SP_TREE) +
    `</p:cSld>` +
    `<p:clrMap ${DEFAULT_CLR_MAP_ATTRS}/>` +
    sldLayoutIdLstXml(layoutIds) +
    `</p:sldMaster>`
  );
}

/**
 * A layout's entry in its master's `<p:sldLayoutIdLst>`. `id` must be at least
 * 2^31 and unique in the package, among slide masters too.
 */
export interface LayoutId {
  id: number;
  rId: string;
}

export function sldLayoutIdLstXml(layoutIds: readonly LayoutId[]): string {
  if (layoutIds.length === 0) return `<p:sldLayoutIdLst/>`;
  const ids = layoutIds.map(({ id, rId }) => `<p:sldLayoutId id="${id}" r:id="${rId}"/>`).join('');
  return `<p:sldLayoutIdLst>${ids}</p:sldLayoutIdLst>`;
}

