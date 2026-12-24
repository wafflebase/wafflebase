import type { ConnectorElement } from '../../model/connector';
import type { Element as SlideElement } from '../../model/element';
import {
  connectionSitesForKind,
  elementSiteIndex,
  getConnectionSites,
  presetSiteIndex,
  siteIndexAt,
} from '../../view/canvas/connection-sites';
import { parseCustGeomSite, shapeExtent } from './freeform';
import { prstToShapeKind } from './geometry';
import { attr, attrInt, child } from './xml';

/** `<a:stCxn>` or `<a:endCxn>`. */
type Glue = { spid: number; idx: number };

/**
 * What the connectors of one shape tree are glued to. An end can name a shape
 * further on in the file, and which sites that has depends on the element it
 * becomes, if any: ends are read as free ones and attached when all is there.
 */
export class ConnectorGlue {
  /** `<p:cNvPr id>` → the element it became and the node it came from. */
  private targets = new Map<number, { id: string; source: Element }>();
  private ends = new Map<string, { start?: Glue; end?: Glue }>();

  addTarget(spid: number, id: string, source: Element): void {
    if (!this.targets.has(spid)) this.targets.set(spid, { id, source });
  }

  /** Note the glue under the `<p:nvCxnSpPr>` of the connector `id`. */
  addConnector(id: string, nvCxnSpPr: Element | undefined): void {
    const cNvCxnSpPr = nvCxnSpPr && child(nvCxnSpPr, 'cNvCxnSpPr');
    const read = (name: string): Glue | undefined => {
      const cxn = cNvCxnSpPr && child(cNvCxnSpPr, name);
      const spid = cxn && attrInt(cxn, 'id');
      return spid === undefined ? undefined : { spid, idx: attrInt(cxn!, 'idx') ?? 0 };
    };
    const glue = { start: read('stCxn'), end: read('endCxn') };
    if (glue.start || glue.end) this.ends.set(id, glue);
  }

  /** Attach the ends under `elements` whose shape was imported and has the site. */
  attach(elements: readonly SlideElement[]): void {
    if (this.ends.size === 0) return;
    const byId = new Map<string, SlideElement>();
    const connectors: ConnectorElement[] = [];
    const walk = (list: readonly SlideElement[]): void => {
      for (const el of list) {
        if (el.type === 'group') walk(el.data.children);
        else if (el.type === 'connector') connectors.push(el);
        else byId.set(el.id, el);
      }
    };
    walk(elements);
    for (const connector of connectors) {
      const glue = this.ends.get(connector.id);
      for (const side of ['start', 'end'] as const) {
        const to = glue?.[side];
        const target = to && this.targets.get(to.spid);
        const el = target && byId.get(target.id);
        const siteIndex = el && siteOf(el, target.source, to.idx);
        if (siteIndex !== undefined) connector[side] = { kind: 'attached', elementId: el!.id, siteIndex };
      }
    }
  }
}

/**
 * The `siteIndex` on `el` of site `idx` in the `<a:cxnLst>` of the node it came
 * from. A freeform gets the site if it is new.
 */
function siteOf(el: SlideElement, source: Element, idx: number): number | undefined {
  const spPr = child(source, 'spPr');
  const custGeom = spPr && child(spPr, 'custGeom');
  const custom = custGeom && parseCustGeomSite(custGeom, shapeExtent(spPr), idx);
  if (custom) {
    const sites = getConnectionSites(el);
    const known = siteIndexAt(sites, custom);
    if (known >= 0) return known;
    const path = el.type === 'shape' ? el.data.path : el.type === 'image' ? el.data.clip?.path : undefined;
    if (!path) return undefined;
    (path.sites ??= []).push(custom);
    return sites.length;
  }
  const prstGeom = spPr && child(spPr, 'prstGeom');
  const kind = el.type === 'text' && prstGeom ? prstToShapeKind(attr(prstGeom, 'prst') ?? '') : undefined;
  if (kind) {
    // A text box is a rectangle here, whatever its outline was.
    const site = connectionSitesForKind(kind, el.frame)[presetSiteIndex(idx, kind)];
    const known = site ? siteIndexAt(getConnectionSites(el), site) : -1;
    return known < 0 ? undefined : known;
  }
  const index = elementSiteIndex(el, idx);
  return getConnectionSites(el)[index] ? index : undefined;
}
