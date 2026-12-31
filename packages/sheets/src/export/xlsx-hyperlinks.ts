import type { Cell, Sref } from '../model/core/types';
import { parseHyperlinkFormula } from '../model/worksheet/hyperlink';
import { wholeTextLink } from '../view/cell-links';
import { OfficeRelationshipNs, type PartRelationships } from './xlsx-package';
import { escapeXml } from './xlsx-text';

/** Excel calls a sheet with more of them damaged. */
const MaxHyperlinks = 65530;

/** Collects the links of one sheet. */
export class SheetHyperlinks {
  /** Links that did not fit. */
  leftOut = 0;
  private readonly links: string[] = [];

  constructor(private readonly rels: PartRelationships) {}

  /**
   * Notes the link of a cell and returns the cell to write. A `HYPERLINK` of
   * plain text becomes its label with a link on the cell, which is what it was
   * before an import, and what readers other than Excel understand too.
   */
  take(sref: Sref, cell: Cell): Cell {
    // The link of a spilled value comes from its formula.
    if (cell.spillAnchor) return cell;
    if (cell.f) {
      const link = parseHyperlinkFormula(cell.f);
      if (!link?.label || !this.add(sref, link.url)) return cell;
      const { f: _, ...rest } = cell;
      return { ...rest, v: link.label };
    }
    const url = wholeTextLink(cell.v ?? '');
    if (url && !this.add(sref, url)) this.leftOut += 1;
    return cell;
  }

  private add(sref: Sref, url: string): boolean {
    if (this.links.length >= MaxHyperlinks) return false;
    // Excel keeps the part after `#` on the cell.
    const hash = url.indexOf('#');
    const target = hash < 0 ? url : url.slice(0, hash);
    const location = hash < 0 ? '' : url.slice(hash + 1);
    const id = this.rels.add(`${OfficeRelationshipNs}/hyperlink`, target, true);
    this.links.push(
      `<hyperlink ref="${sref}" r:id="${id}"${location ? ` location="${escapeXml(location)}"` : ''}/>`,
    );
    return true;
  }

  toXml(): string {
    return this.links.length > 0
      ? `<hyperlinks>${this.links.join('')}</hyperlinks>`
      : '';
  }
}
