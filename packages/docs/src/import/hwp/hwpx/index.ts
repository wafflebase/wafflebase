/**
 * HWPX (OWPML, KS X 6101) reader: ZIP package + XML parts → `HwpDocument`.
 *
 * Package layout: `mimetype` (`application/hwp+zip`), `version.xml`,
 * `Contents/content.hpf` (OPF manifest + spine), `Contents/header.xml`
 * (ID tables), `Contents/sectionN.xml` (body), `BinData/*` (images, OLE).
 * Password-protected packages list `encryption-data` in
 * `META-INF/manifest.xml` and are rejected.
 */
import JSZip from 'jszip';
import type { HwpBinData, HwpDocument, HwpSection } from '../ir.js';
import { HwpImportError, trackBytes, type HwpReadContext } from '../limits.js';
import { parseHeader, resolveId, type HwpxHeader } from './header.js';
import { SectionReader } from './section.js';
import { attr, descendants, localName, parseXml } from './xml.js';

const HWPX_MIMETYPE = 'application/hwp+zip';
const HEADER_PATH = 'Contents/header.xml';

interface ManifestItem {
  id: string;
  href: string;
  mediaType: string;
  embedded: boolean;
}

/** JSZip keeps entry sizes on an internal field; read it defensively. */
function entrySizes(file: JSZip.JSZipObject): { uncompressed?: number; compressed?: number } {
  const data = (file as unknown as { _data?: { uncompressedSize?: number; compressedSize?: number } })._data;
  return { uncompressed: data?.uncompressedSize, compressed: data?.compressedSize };
}

/**
 * Inflate a zip entry, aborting as soon as the output passes `cap`. The
 * declared `uncompressedSize` is attacker-controlled, so it is only a fast
 * pre-check; this counts the bytes JSZip actually produces (it inflates in
 * small chunks), so a lying header cannot make it allocate past the cap.
 */
interface EntryStream {
  on(event: 'data', cb: (chunk: Uint8Array) => void): EntryStream;
  on(event: 'error', cb: (e: Error) => void): EntryStream;
  on(event: 'end', cb: () => void): EntryStream;
  pause(): EntryStream;
  resume(): EntryStream;
}

export function readEntryCapped(file: JSZip.JSZipObject, cap: number, what: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    let done = false;
    // `internalStream` is JSZip's chunked reader (public API, missing from its typings).
    const stream = (file as unknown as { internalStream(type: 'uint8array'): EntryStream }).internalStream('uint8array');
    stream
      .on('data', (chunk: Uint8Array) => {
        if (done) return;
        total += chunk.byteLength;
        if (total > cap) {
          done = true;
          stream.pause();
          reject(new HwpImportError('limit', `${what} too large: ${file.name}`));
          return;
        }
        chunks.push(chunk);
      })
      .on('error', (e: Error) => {
        if (done) return;
        done = true;
        reject(e);
      })
      .on('end', () => {
        if (done) return;
        done = true;
        const out = new Uint8Array(total);
        let pos = 0;
        for (const c of chunks) {
          out.set(c, pos);
          pos += c.byteLength;
        }
        resolve(out);
      })
      .resume();
  });
}

class Package {
  private readonly lowerIndex = new Map<string, string>();

  constructor(
    readonly zip: JSZip,
    private readonly ctx: HwpReadContext,
  ) {
    for (const name of Object.keys(zip.files)) this.lowerIndex.set(name.toLowerCase(), name);
  }

  /** Resolve a manifest href to a zip entry (root-relative, then Contents/-relative, case-insensitive). */
  entry(href: string): JSZip.JSZipObject | undefined {
    const clean = href.replace(/\\/g, '/').replace(/^\.?\//, '');
    for (const candidate of [clean, `Contents/${clean}`]) {
      const direct = this.zip.file(candidate);
      if (direct) return direct;
      const real = this.lowerIndex.get(candidate.toLowerCase());
      if (real) {
        const f = this.zip.file(real);
        if (f) return f;
      }
    }
    return undefined;
  }

  /** Read an XML part as text, enforcing `maxXmlBytes` and byte accounting. */
  async text(file: JSZip.JSZipObject): Promise<string> {
    const { maxXmlBytes } = this.ctx.limits;
    const sizes = entrySizes(file);
    if (sizes.uncompressed !== undefined && sizes.uncompressed > maxXmlBytes) {
      throw new HwpImportError('limit', `XML part too large: ${file.name}`);
    }
    const bytes = await readEntryCapped(file, maxXmlBytes, 'XML part');
    trackBytes(this.ctx, bytes.byteLength, sizes.compressed);
    return new TextDecoder('utf-8').decode(bytes);
  }

  async xml(file: JSZip.JSZipObject): Promise<Element> {
    return parseXml(await this.text(file), file.name);
  }
}

async function openZip(buffer: ArrayBuffer, ctx: HwpReadContext): Promise<JSZip> {
  let zip: JSZip;
  try {
    // A Uint8Array view survives cross-realm ArrayBuffers (jsdom, workers),
    // which JSZip's type sniffing rejects.
    zip = await JSZip.loadAsync(new Uint8Array(buffer));
  } catch {
    throw new HwpImportError('invalid', 'Not a valid HWPX package (unreadable zip)');
  }
  const count = Object.keys(zip.files).length;
  if (count > ctx.limits.maxEntries) {
    throw new HwpImportError('limit', `Too many entries in package (${count})`);
  }
  return zip;
}

async function readManifest(pkg: Package): Promise<{ items: ManifestItem[]; spine: string[] }> {
  const items: ManifestItem[] = [];
  const spine: string[] = [];
  const hpf = pkg.entry('Contents/content.hpf');
  if (!hpf) return { items, spine };
  let root: Element;
  try {
    root = await pkg.xml(hpf);
  } catch (e) {
    if (e instanceof HwpImportError && e.code === 'limit') throw e;
    return { items, spine }; // fall back to scanning the zip
  }
  for (const item of descendants(root, 'item')) {
    const id = attr(item, 'id');
    const href = attr(item, 'href');
    if (!id || !href) continue;
    items.push({
      id,
      href,
      mediaType: attr(item, 'media-type') ?? '',
      embedded: attr(item, 'isEmbeded') !== '0' && attr(item, 'isEmbedded') !== '0',
    });
  }
  for (const ref of descendants(root, 'itemref')) {
    const idref = attr(ref, 'idref');
    if (idref) spine.push(idref);
  }
  return { items, spine };
}

const SECTION_RE = /(^|\/)section(\d+)\.xml$/i;

function sectionNumber(path: string): number {
  const m = SECTION_RE.exec(path);
  return m ? Number(m[2]) : Number.MAX_SAFE_INTEGER;
}

/** Section part paths in reading order: spine, then manifest, then zip scan. */
function sectionPaths(pkg: Package, items: ManifestItem[], spine: string[]): string[] {
  const isSection = (it: ManifestItem) => SECTION_RE.test(it.href) && pkg.entry(it.href) !== undefined;
  const byId = new Map(items.map((it) => [it.id, it]));
  const fromSpine = spine.map((id) => byId.get(id)).filter((it): it is ManifestItem => !!it && isSection(it));
  if (fromSpine.length > 0) return fromSpine.map((it) => it.href);
  const fromManifest = items.filter(isSection).sort((a, b) => sectionNumber(a.href) - sectionNumber(b.href));
  if (fromManifest.length > 0) return fromManifest.map((it) => it.href);
  return Object.keys(pkg.zip.files)
    .filter((name) => /^Contents\/section\d+\.xml$/i.test(name))
    .sort((a, b) => sectionNumber(a) - sectionNumber(b));
}

/**
 * Master page parts a section references by manifest id. A dangling or
 * unreadable reference is skipped; only a tripped limit is fatal. A part
 * referenced twice (same id, or ids sharing a file) is read once, and a
 * section reads at most `maxMasterPages` parts; further ones are counted
 * as dropped without being read. Each read counts against the byte budget,
 * so sections sharing a part cannot re-read it for free.
 */
async function readMasterPages(
  pkg: Package,
  ctx: HwpReadContext,
  byId: Map<string, ManifestItem>,
  reader: SectionReader,
): Promise<void> {
  const seen = new Set<string>();
  let read = 0;
  for (const id of reader.masterPageRefs) {
    const item = byId.get(id);
    // Master pages are XML parts; never inflate a BinData blob as XML.
    const file = item && /\.xml$/i.test(item.href) ? pkg.entry(item.href) : undefined;
    if (!file || seen.has(file.name)) continue;
    seen.add(file.name);
    if (read >= ctx.limits.maxMasterPages) {
      ctx.report.masterPagesDropped++;
      continue;
    }
    read++;
    let root: Element;
    try {
      root = await pkg.xml(file);
    } catch (e) {
      if (e instanceof HwpImportError && e.code === 'limit') throw e;
      continue;
    }
    reader.readMasterPage(root);
  }
}

function extOf(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : '';
}

function makeBinData(pkg: Package, ctx: HwpReadContext, href: string, embedded: boolean): HwpBinData {
  const file = embedded ? pkg.entry(href) : undefined;
  if (!file) {
    return {
      ext: extOf(href),
      kind: 'link',
      load: () => Promise.reject(new HwpImportError('invalid', `Binary item is not embedded: ${href}`)),
    };
  }
  return {
    ext: extOf(href),
    kind: 'embedding',
    load: async () => {
      const sizes = entrySizes(file);
      if (sizes.uncompressed !== undefined && sizes.uncompressed > ctx.limits.maxStreamBytes) {
        throw new HwpImportError('limit', `Binary item too large: ${href}`);
      }
      const bytes = await readEntryCapped(file, ctx.limits.maxStreamBytes, 'Binary item');
      trackBytes(ctx, bytes.byteLength, sizes.compressed);
      return bytes;
    },
  };
}

function collectBinData(pkg: Package, ctx: HwpReadContext, items: ManifestItem[]): Map<string, HwpBinData> {
  const out = new Map<string, HwpBinData>();
  for (const it of items) {
    const inBinData = /(^|\/)BinData\//i.test(it.href);
    const isPart = /\.(xml|hpf|js)$/i.test(it.href) && !inBinData;
    if (isPart) continue;
    if (!inBinData && !it.mediaType.startsWith('image/') && it.embedded) continue;
    out.set(it.id, makeBinData(pkg, ctx, it.href, it.embedded));
  }
  // Entries missing from the manifest: key by file name without extension
  // (`BinData/image3.png` → `image3`), which is what writers use as the id.
  for (const name of Object.keys(pkg.zip.files)) {
    if (!/^BinData\/[^/]+$/i.test(name)) continue;
    const base = name.slice(name.indexOf('/') + 1);
    const id = base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base;
    if (!out.has(id)) out.set(id, makeBinData(pkg, ctx, name, true));
  }
  return out;
}

async function checkEncryption(pkg: Package): Promise<void> {
  const manifest = pkg.entry('META-INF/manifest.xml');
  if (!manifest) return;
  let text: string;
  try {
    text = await pkg.text(manifest);
  } catch (e) {
    if (e instanceof HwpImportError && e.code === 'limit') throw e;
    return;
  }
  if (/encryption-data/i.test(text)) {
    throw new HwpImportError('encrypted', 'Password-protected HWPX documents are not supported');
  }
}

async function readVersion(pkg: Package): Promise<{ version?: string; physicalUnits: boolean }> {
  const file = pkg.entry('version.xml');
  if (!file) return { physicalUnits: false };
  try {
    const root = await pkg.xml(file);
    const xmlVersion = attr(root, 'xmlVersion');
    const m = xmlVersion ? /^(\d+)\.(\d+)/.exec(xmlVersion) : null;
    const physicalUnits = !!m && (Number(m[1]) > 1 || (Number(m[1]) === 1 && Number(m[2]) >= 4));
    return { version: xmlVersion, physicalUnits };
  } catch (e) {
    if (e instanceof HwpImportError && e.code === 'limit') throw e;
    return { physicalUnits: false };
  }
}

/** Point outline headings at the section's outline numbering (`secPr outlineShapeIDRef`). */
function applyOutlineNumbering(header: HwpxHeader, outlineRef: string | undefined): void {
  if (outlineRef === undefined || header.outlineParaShapes.length === 0) return;
  const id = resolveId(header.maps.numbering, outlineRef);
  if (id === undefined) return;
  for (const index of header.outlineParaShapes) header.paraShapes[index].headingRefId = id;
}

const MAX_MIMETYPE_BYTES = 256;

/** Decode an HWPX (OWPML, ZIP + XML) file into the IR. */
export async function readHwpx(buffer: ArrayBuffer, ctx: HwpReadContext): Promise<HwpDocument> {
  const zip = await openZip(buffer, ctx);
  const pkg = new Package(zip, ctx);

  // `mimetype` is a few bytes; anything bigger is not a real one, and is
  // never inflated (an unbounded read would be a zip bomb).
  const mimeFile = zip.file('mimetype');
  const mimeSize = mimeFile ? entrySizes(mimeFile).uncompressed : undefined;
  const mimetype =
    mimeFile && mimeSize !== undefined && mimeSize <= MAX_MIMETYPE_BYTES ? (await pkg.text(mimeFile)).trim() : '';
  const headerFile = pkg.entry(HEADER_PATH);
  if (mimetype !== HWPX_MIMETYPE && !headerFile) {
    throw new HwpImportError('invalid', 'Not an HWPX document');
  }
  await checkEncryption(pkg);
  if (!headerFile) throw new HwpImportError('invalid', 'HWPX package has no Contents/header.xml');

  const { version, physicalUnits } = await readVersion(pkg);
  const headerRoot = await pkg.xml(headerFile);
  if (localName(headerRoot) !== 'head') {
    throw new HwpImportError('invalid', 'Contents/header.xml is not an OWPML head part');
  }
  const header = parseHeader(headerRoot, { physicalUnits });

  const { items, spine } = await readManifest(pkg);
  const sections: HwpSection[] = [];
  let outlineRef: string | undefined;
  const byId = new Map<string, ManifestItem>();
  for (const it of items) if (!byId.has(it.id)) byId.set(it.id, it);
  for (const path of sectionPaths(pkg, items, spine)) {
    const file = pkg.entry(path);
    if (!file) continue;
    const reader = new SectionReader(ctx, header);
    sections.push(reader.read(await pkg.xml(file)));
    if (outlineRef === undefined) outlineRef = reader.outlineShapeIdRef;
    await readMasterPages(pkg, ctx, byId, reader);
  }
  if (sections.length === 0) sections.push({ headers: [], footers: [], paragraphs: [] });
  applyOutlineNumbering(header, outlineRef);

  return {
    format: 'hwpx',
    version: version ?? attr(headerRoot, 'version') ?? '',
    fontFaces: header.fontFaces,
    charShapes: header.charShapes,
    paraShapes: header.paraShapes,
    styles: header.styles,
    borderFills: header.borderFills,
    numberings: header.numberings,
    bullets: header.bullets,
    binData: collectBinData(pkg, ctx, items),
    sections,
  };
}
