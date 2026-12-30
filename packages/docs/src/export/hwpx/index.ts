/**
 * Hangul export: a Docs `Document` as `.hwpx` (OWPML, KS X 6101).
 *
 * Written from the importer's knowledge of the format and two Apache-2.0
 * references, read but not copied: `neolord0/hwpxlib` and Hancom's own
 * `hancom-io/hwpx-owpml-model`. See `docs/design/docs/docs-hwp-export.md`.
 *
 * Free of the DOM and of Canvas, so the CLI runs the same code.
 */
import JSZip from 'jszip';
import { withReferencesApart } from '../../model/footnotes.js';
import type { Document } from '../../model/types.js';
import type { ImageErrorReporter } from '../pdf-image-painter.js';
import { collectImages, type HwpxImage, type ImageFetcher } from './images.js';
import { HwpxExportReport } from './report.js';
import { SectionWriter } from './section.js';
import { HeaderTables } from './tables.js';
import { CONTENT_NAMESPACES, el, XML_DECLARATION } from './xml.js';

export { HwpxExportReport } from './report.js';
export type { HwpxNotice, HwpxNoticeKind } from './report.js';

export const HWPX_MIME = 'application/hwp+zip';

export interface HwpxExportResult {
  blob: Blob;
  report: HwpxExportReport;
}

export class HwpxExporter {
  /**
   * `doc` as a `.hwpx` file, with what could not be written.
   *
   * The arguments are those of `DocxExporter.export`: images need a fetcher,
   * and a failed one fails the export unless `onImageError` takes it.
   */
  static async export(
    doc: Document,
    imageFetcher?: ImageFetcher,
    onProgress?: (done: number, total: number, phase: string) => void,
    onImageError?: ImageErrorReporter,
  ): Promise<HwpxExportResult> {
    doc = { ...doc, blocks: withReferencesApart(doc.blocks) };
    const report = new HwpxExportReport();
    const images = await collectImages(doc, report, imageFetcher, onProgress, onImageError);
    const files = [...images.values()].filter((image): image is HwpxImage => typeof image === 'object');
    const tables = new HeaderTables();
    // The body first: it is what fills the header's tables.
    const sections = new SectionWriter(doc, tables, images, report).write();

    const zip = new JSZip();
    const add = (path: string, content: string | Uint8Array) => zip.file(path, content, { createFolders: false });
    // Readers identify the format by an uncompressed first entry.
    zip.file('mimetype', HWPX_MIME, { compression: 'STORE', createFolders: false });
    add('version.xml', XML_DECLARATION + el('hv:HCFVersion', {
      'xmlns:hv': 'http://www.hancom.co.kr/hwpml/2011/version',
      // Sic: Hangul's own spelling.
      tagetApplication: 'WORDPROCESSOR', major: 5, minor: 1, micro: 1, buildNumber: 0, os: 1, xmlVersion: '1.4',
      application: 'Wafflebase', appVersion: '1.0',
    }));
    add('META-INF/container.xml', XML_DECLARATION + el('ocf:container', {
      'xmlns:ocf': 'urn:oasis:names:tc:opendocument:xmlns:container',
      'xmlns:hpf': 'http://www.hancom.co.kr/schema/2011/hpf',
    }, el('ocf:rootfiles', {}, el('ocf:rootfile', {
      'full-path': 'Contents/content.hpf', 'media-type': 'application/hwpml-package+xml',
    }))));
    add('META-INF/manifest.xml', XML_DECLARATION + el('odf:manifest', {
      'xmlns:odf': 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0',
    }));
    add('Contents/content.hpf', packageXml(files, sections.length));
    add('Contents/header.xml', headXml(tables, sections.length));
    sections.forEach((section, i) => add(`Contents/section${i}.xml`, section));
    for (const { href, bytes } of files) add(href, bytes);
    add('settings.xml', XML_DECLARATION + el('ha:HWPApplicationSetting', {
      'xmlns:ha': 'http://www.hancom.co.kr/hwpml/2011/app',
      'xmlns:config': 'urn:oasis:names:tc:opendocument:xmlns:config:1.0',
    }, el('ha:CaretPosition', { listIDRef: 0, paraIDRef: 0, pos: 0 })));

    // An ArrayBuffer, since JSZip's Blob support is not there in Node.
    const buffer = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
    return { blob: new Blob([buffer], { type: HWPX_MIME }), report };
  }
}

function packageXml(images: readonly HwpxImage[], sectionCount: number): string {
  const sections = Array.from({ length: sectionCount }, (_, i) => `section${i}`);
  const part = (id: string, href: string) => el('opf:item', { id, href, 'media-type': 'application/xml' });
  return XML_DECLARATION + `<opf:package ${CONTENT_NAMESPACES} version="" unique-identifier="" id="">`
    + el('opf:metadata', {}, el('opf:title') + el('opf:language', {}, 'ko')
      + el('opf:meta', { name: 'creator', content: 'text' }, 'Wafflebase')
      // Hangul always has these, empty or not.
      + ['subject', 'description', 'lastsaveby', 'keyword'].map((name) => el('opf:meta', { name, content: 'text' })).join(''))
    + el('opf:manifest', {}, part('header', 'Contents/header.xml')
      + images.map(({ id, href, mediaType }) => el('opf:item', { id, href, 'media-type': mediaType, isEmbeded: 1 })).join('')
      + sections.map((id) => part(id, `Contents/${id}.xml`)).join('')
      + part('settings', 'settings.xml'))
    + el('opf:spine', {}, ['header', ...sections].map((idref) => el('opf:itemref', { idref, linear: 'yes' })).join(''))
    + '</opf:package>';
}

function headXml(tables: HeaderTables, sectionCount: number): string {
  return XML_DECLARATION + `<hh:head ${CONTENT_NAMESPACES} version="1.4" secCnt="${sectionCount}">`
    + el('hh:beginNum', { page: 1, footnote: 1, endnote: 1, pic: 1, tbl: 1, equation: 1 })
    + tables.refListXml()
    + el('hh:compatibleDocument', { targetProgram: 'HWP201X' }, el('hh:layoutCompatibility'))
    + el('hh:docOption', {}, el('hh:linkinfo', { path: '', pageInherit: 0, footnoteInherit: 0 }))
    + el('hh:trackchageConfig', { flags: 56 })
    + '</hh:head>';
}
