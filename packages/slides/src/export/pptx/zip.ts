import JSZip from 'jszip';
import type { EmbeddedObjectFile } from '../../model/embedded-object.js';
import { contentTypesXml, REL_TYPES, rootRelsXml } from './templates.js';
import { escapeXmlAttr } from './xml.js';

interface Rel { id: string; type: string; target: string; external?: boolean; }

export class PptxWriter {
  private parts = new Map<string, string>();
  private overrides: string[] = [];
  private rels = new Map<string, Rel[]>(); // ownerPartPath → rels
  private relCounters = new Map<string, number>();
  private media = new Map<string, Uint8Array>(); // path → bytes
  private workbooks = new Map<string, () => Promise<Uint8Array>>();
  private mediaSeq = 0;
  private fontSeq = 0;
  private chartSeq = 0;
  private embeddingSeq = 0;

  addPart(path: string, xml: string, contentType?: string): void {
    this.parts.set(path, xml);
    if (contentType) this.addOverride(`/${path}`, contentType);
  }

  addOverride(partName: string, contentType: string): void {
    this.overrides.push(`  <Override PartName="${partName}" ContentType="${contentType}"/>`);
  }

  addMedia(bytes: Uint8Array, ext: string): string {
    const path = `media/image${++this.mediaSeq}.${ext}`;
    this.media.set(`ppt/${path}`, bytes);
    return path;
  }

  addFont(eot: Uint8Array): string {
    const path = `fonts/font${++this.fontSeq}.fntdata`;
    this.media.set(`ppt/${path}`, eot);
    return path;
  }

  /** Add the file of an embedded object; its path under `ppt/`. */
  addEmbedding({ bytes, ext, contentType }: EmbeddedObjectFile): string {
    const path = `embeddings/oleObject${++this.embeddingSeq}.${ext}`;
    this.media.set(`ppt/${path}`, bytes);
    this.addOverride(`/ppt/${path}`, contentType);
    return path;
  }

  /** Add a chart part, which refers to its workbook as `rId1` and to `media` as `rId2` and on; its path under `ppt/`. */
  addChart(xml: string, workbook: () => Promise<Uint8Array>, ex = false, media: readonly string[] = []): string {
    const n = ++this.chartSeq;
    const path = `charts/chart${ex ? 'Ex' : ''}${n}.xml`;
    const type = ex ? 'application/vnd.ms-office.chartex+xml' : 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml';
    this.addPart(`ppt/${path}`, xml, type);
    const book = `embeddings/Microsoft_Excel_Sheet${n}.xlsx`;
    this.workbooks.set(`ppt/${book}`, workbook);
    this.addRel(`ppt/${path}`, REL_TYPES.package, `../${book}`);
    for (const m of media) this.addRel(`ppt/${path}`, REL_TYPES.image, `../${m}`);
    return path;
  }

  addRel(
    ownerPartPath: string,
    type: string,
    target: string,
    external = false,
  ): string {
    const n = (this.relCounters.get(ownerPartPath) ?? 0) + 1;
    this.relCounters.set(ownerPartPath, n);
    const id = `rId${n}`;
    const list = this.rels.get(ownerPartPath) ?? [];
    list.push({ id, type, target, external });
    this.rels.set(ownerPartPath, list);
    return id;
  }

  async build(): Promise<Uint8Array> {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', contentTypesXml(this.overrides));
    zip.file('_rels/.rels', rootRelsXml());
    for (const [path, xml] of this.parts) zip.file(path, xml);
    for (const [path, bytes] of this.media) zip.file(path, bytes);
    for (const [path, build] of this.workbooks) zip.file(path, await build());
    for (const [owner, list] of this.rels) {
      const relsPath = relsPathFor(owner);
      const body = list
        .map(
          (r) =>
            `  <Relationship Id="${r.id}" Type="${r.type}" Target="${escapeXmlAttr(
              r.target,
            )}"${r.external ? ' TargetMode="External"' : ''}/>`,
        )
        .join('\n');
      zip.file(
        relsPath,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${body}
</Relationships>`,
      );
    }
    const buf = await zip.generateAsync({ type: 'arraybuffer' });
    return new Uint8Array(buf);
  }
}

function relsPathFor(partPath: string): string {
  const slash = partPath.lastIndexOf('/');
  const dir = slash === -1 ? '' : partPath.slice(0, slash + 1);
  const name = slash === -1 ? partPath : partPath.slice(slash + 1);
  return `${dir}_rels/${name}.rels`;
}
