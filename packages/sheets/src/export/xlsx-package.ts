import type JSZip from 'jszip';
import type {
  SpreadsheetDocument,
  Worksheet,
} from '../model/workbook/worksheet-document';
import type { XlsxExportOptions, XlsxExportReport } from './xlsx-exporter';
import { escapeXml, XmlHeader } from './xlsx-text';

const PackageNs = 'http://schemas.openxmlformats.org/package/2006';
export const OfficeRelationshipNs =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** The relationships of one part, each target once. */
export class PartRelationships {
  private readonly items = new Map<string, string>();

  /** Returns the id to refer to `target` by. */
  add(type: string, target: string, external = false): string {
    const attributes =
      ` Type="${escapeXml(type)}" Target="${escapeXml(target)}"` +
      (external ? ' TargetMode="External"' : '');
    let id = this.items.get(attributes);
    if (!id) this.items.set(attributes, (id = `rId${this.items.size + 1}`));
    return id;
  }

  /** The relationships part, or undefined when the part has none. */
  toXml(): string | undefined {
    if (this.items.size === 0) return undefined;
    const items = [...this.items]
      .map(([attributes, id]) => `<Relationship Id="${id}"${attributes}/>`)
      .join('');
    return `${XmlHeader}<Relationships xmlns="${PackageNs}/relationships">${items}</Relationships>`;
  }
}

/** The zip of a workbook, and the content type of everything in it. */
export class XlsxPackage {
  private readonly extensions = new Map([
    ['rels', 'application/vnd.openxmlformats-package.relationships+xml'],
    ['xml', 'application/xml'],
  ]);
  private readonly overrides = new Map<string, string>();
  private readonly counts = new Map<string, number>();

  constructor(private readonly zip: JSZip) {}

  /** The next free path of a numbered kind: `xl/charts/chart` → `…/chart1.xml`. */
  nextPath(prefix: string, extension = 'xml'): string {
    const n = (this.counts.get(prefix) ?? 0) + 1;
    this.counts.set(prefix, n);
    return `${prefix}${n}.${extension}`;
  }

  /** Adds a part by zip path, such as `xl/styles.xml`. */
  addPart(
    path: string,
    contentType: string,
    xml: string,
    relationships?: PartRelationships,
  ): void {
    this.overrides.set(path, contentType);
    this.zip.file(path, xml);
    const rels = relationships?.toXml();
    if (rels) {
      const slash = path.lastIndexOf('/') + 1;
      this.zip.file(`${path.slice(0, slash)}_rels/${path.slice(slash)}.rels`, rels);
    }
  }

  /** Adds a file whose type goes by its extension: a picture, a VML drawing. */
  addFile(path: string, contentType: string, data: string | Uint8Array): void {
    this.extensions.set(path.slice(path.lastIndexOf('.') + 1), contentType);
    this.zip.file(path, data);
  }

  contentTypesXml(): string {
    const defaults = [...this.extensions].map(
      ([extension, type]) =>
        `<Default Extension="${extension}" ContentType="${type}"/>`,
    );
    const overrides = [...this.overrides].map(
      ([path, type]) => `<Override PartName="/${path}" ContentType="${type}"/>`,
    );
    return `${XmlHeader}<Types xmlns="${PackageNs}/content-types">${defaults.join('')}${overrides.join('')}</Types>`;
  }
}

/** What the writer of one kind of sheet content works with. */
export type SheetPartContext = {
  /** Index of the sheet in the file, from 0. */
  index: number;
  tabId: string;
  /** Name of the sheet in the file. */
  name: string;
  ws: Worksheet;
  doc: SpreadsheetDocument;
  /** Tab id to the sheet's name in the file, for the tabs that are written. */
  namesByTabId: ReadonlyMap<string, string>;
  pkg: XlsxPackage;
  /** Relationships of the worksheet part, `xl/worksheets/sheetN.xml`. */
  rels: PartRelationships;
  report: XlsxExportReport;
  options: XlsxExportOptions;
  /** Names of the workbook, as `<definedName>` elements. */
  definedNames: string[];
};
