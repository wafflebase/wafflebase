import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import { HwpImporter } from '@wafflebase/docs';
import type { DocsDocument } from '../../yorkie/yorkie.types';
import { renumberBlocks, stringifyContent } from './content-json';
import { importedDir } from './catalog/imported/load';
import { collectExternalRefs } from './provenance';

/**
 * Turn a Hangul file into the committed content of an imported form.
 *
 *   pnpm backend catalog:import-form <file.hwp|hwpx> <slug>
 *
 * Writes `content.json`, and a `provenance.json` to complete when there is
 * none. Run it once per revision of the form: a field list refers to the block
 * ids, and corrections made by hand afterwards would be lost.
 */

// The .hwpx reader parses XML with the global DOMParser, which Node lacks.
const g = globalThis as { DOMParser?: unknown };
g.DOMParser ??= DOMParser;

export async function importForm(
  bytes: Uint8Array,
): Promise<{ document: DocsDocument; notices: string[] }> {
  const buffer = new Uint8Array(bytes).buffer;
  const { document, report } = await HwpImporter.import(buffer, {
    // Kept in the text: a form's pictures are QR codes of a few hundred
    // bytes, and `assets` in provenance.json accounts for each of them.
    imageUploader: async (blob) =>
      `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}`,
  });
  return {
    document: renumberBlocks(document as unknown as DocsDocument),
    notices: report.notices().map((n) => JSON.stringify(n)),
  };
}

async function main(): Promise<void> {
  const [file, slug] = process.argv.slice(2);
  if (!file || !slug) {
    throw new Error('Usage: pnpm backend catalog:import-form <file> <slug>');
  }
  const bytes = await readFile(
    path.resolve(process.env.INIT_CWD ?? process.cwd(), file),
  );
  const { document, notices } = await importForm(bytes);
  const dir = importedDir(slug);
  await mkdir(dir, { recursive: true });
  const content = path.join(dir, 'content.json');
  if (existsSync(content)) {
    throw new Error(
      `${content} exists. Delete it first: importing again drops the corrections made to it.`,
    );
  }
  await writeFile(content, stringifyContent(document));

  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const provenance = path.join(dir, 'provenance.json');
  if (!existsSync(provenance)) {
    const today = new Date().toISOString().slice(0, 10);
    const skeleton = {
      license: '',
      source: { url: '', sha256, author: '', retrievedAt: today },
      form: { name: '', law: '', revised: '' },
      modifications: [],
      currency: { status: 'unconfirmed', checkedAt: '', note: '' },
      assets: collectExternalRefs(document).map(({ ref }) => ({
        ref,
        sourceUrl: '',
        license: '',
        author: '',
        retrievedAt: today,
      })),
      checkedBy: '',
      checkedAt: '',
    };
    await writeFile(provenance, `${JSON.stringify(skeleton, null, 2)}\n`);
  }
  console.log(`${content}\nsha256 ${sha256}`);
  for (const notice of notices) console.warn(`not imported: ${notice}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
