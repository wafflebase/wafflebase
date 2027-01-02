import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import { Resvg } from '@resvg/resvg-js';
import { bmpToPng, drawingSvg, HwpImporter } from '@wafflebase/docs';
import type { DocsDocument } from '../../yorkie/yorkie.types';
import { renumberBlocks, stringifyContent } from './content-json';
import { collectExternalRefs, refKey } from './provenance';
import type { SeedAsset } from './types';

/**
 * Turn a Hangul file into the directory of an official form.
 *
 *   pnpm backend catalog:import-form <file.hwp|hwpx> <dir>/<slug>
 *
 * Writes `content.json`, and the other files to complete when there are none:
 * `card.json`, `provenance.json`, `samples.json`. Run it once per revision of the form: a field list refers to the block
 * ids, and corrections made by hand afterwards would be lost.
 */

// The .hwpx reader parses XML with the global DOMParser, which Node lacks.
const g = globalThis as { DOMParser?: unknown };
g.DOMParser ??= DOMParser;

/** Larger than any arrow or box; a picture of this size is no small drawing. */
const MAX_DRAWING_PNG = 64 * 1024;

/**
 * A simple drawing of the form, as an arrow between two boxes, as PNG. Any
 * other picture a browser would convert is left out with a notice, but for a BMP.
 */
function drawPng(bytes: Uint8Array, mime: string): Buffer | undefined {
  const drawing = drawingSvg(bytes, mime);
  if (!drawing) return undefined;
  const font = { loadSystemFonts: false };
  const png = new Resvg(drawing.svg, { font }).render().asPng();
  return png.byteLength <= MAX_DRAWING_PNG ? png : undefined;
}

/** `drawn` has the refs (`refKey`) of the pictures converted to PNG. */
export async function importForm(bytes: Uint8Array): Promise<{
  document: DocsDocument;
  notices: string[];
  drawn: ReadonlySet<string>;
}> {
  const buffer = new Uint8Array(bytes).buffer;
  const dataUri = (mime: string, data: Buffer) =>
    `data:${mime};base64,${data.toString('base64')}`;
  const drawn = new Set<string>();
  const { document, report } = await HwpImporter.import(buffer, {
    // Kept in the text: a form's pictures are QR codes of a few hundred
    // bytes, and `assets` in provenance.json accounts for each of them.
    imageUploader: async (blob) =>
      dataUri(blob.type, Buffer.from(await blob.arrayBuffer())),
    convertImage: async (image, mime) => {
      const png =
        mime === 'image/bmp' ? await bmpToPng(image) : drawPng(image, mime);
      if (!png) return undefined;
      drawn.add(refKey(dataUri('image/png', Buffer.from(png))));
      return { bytes: new Uint8Array(png), mime: 'image/png' };
    },
  });
  return {
    document: renumberBlocks(document as unknown as DocsDocument),
    notices: report.notices().map((n) => JSON.stringify(n)),
    drawn,
  };
}

/** What `assets` of provenance.json must list for `document`, to complete. */
export function assetSkeletons(
  document: DocsDocument,
  drawn: ReadonlySet<string>,
  retrievedAt: string,
): SeedAsset[] {
  return collectExternalRefs(document, { printedText: true }).map(
    ({ ref }) => ({
      ref,
      sourceUrl: '',
      license: '',
      author: '',
      retrievedAt,
      ...(drawn.has(ref) && {
        modifications: 'A picture of the form, converted to PNG',
      }),
    }),
  );
}

async function main(): Promise<void> {
  const [file, target] = process.argv.slice(2);
  if (!file || !target) {
    throw new Error(
      'Usage: pnpm backend catalog:import-form <file> <dir>/<slug>',
    );
  }
  const cwd = process.env.INIT_CWD ?? process.cwd();
  const bytes = await readFile(path.resolve(cwd, file));
  const { document, notices, drawn } = await importForm(bytes);
  const dir = path.resolve(cwd, target);
  await mkdir(dir, { recursive: true });
  const content = path.join(dir, 'content.json');
  if (existsSync(content)) {
    throw new Error(
      `${content} exists. Delete it first: importing again drops the corrections made to it.`,
    );
  }
  await writeFile(content, stringifyContent(document));

  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const today = new Date().toISOString().slice(0, 10);
  const assets = assetSkeletons(document, drawn, today);
  const skeletons = {
    'card.json': {
      title: '',
      description: '',
      category: 'operations/requests',
      tags: [],
    },
    'samples.json': {},
    'provenance.json': {
      license: '',
      source: { url: '', sha256, author: '', retrievedAt: today },
      form: { name: '', law: '', revised: '' },
      modifications: [],
      currency: { status: 'unconfirmed', checkedAt: '', note: '' },
      assets,
      checkedBy: '',
      checkedAt: '',
    },
  };
  for (const [name, value] of Object.entries(skeletons)) {
    const skeleton = path.join(dir, name);
    if (existsSync(skeleton)) continue;
    await writeFile(skeleton, `${JSON.stringify(value, null, 2)}\n`);
  }
  console.log(`${content}\nsha256 ${sha256}`);
  for (const { ref, modifications } of assets) {
    console.log(
      `list in assets: ${ref}${modifications ? ` (${modifications})` : ''}`,
    );
  }
  for (const notice of notices) console.warn(`not imported: ${notice}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
