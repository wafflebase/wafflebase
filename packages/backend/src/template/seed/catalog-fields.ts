import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import {
  PdfFonts,
  applyFillEdits,
  checkFieldList,
  parseFieldList,
  type FieldList,
} from '@wafflebase/docs';
import { importedDir } from './catalog/imported/load';
import { parseContent } from './content-json';
import { draftFields, markFields } from './field-draft';
import { pdfEngine } from './field-engine';
import type { ImportedProvenance } from './types';

/**
 * Draft or check the field list of an imported form.
 *
 *   pnpm backend catalog:fields <slug> [--out <file.pdf>]
 *
 * Without a `fields.json` it writes a draft to finish by hand. With one it
 * checks it and names the blanks the list leaves out. Both write a PDF with
 * each field's id in its blanks, to compare with the form by eye.
 */

function dataUrlBlob(url: string): Blob {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  if (!match) throw new Error('An imported form holds its pictures itself');
  return new Blob([Buffer.from(match[2], 'base64')], { type: match[1] });
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const outAt = args.indexOf('--out');
  const out = outAt < 0 ? undefined : args.splice(outAt, 2)[1];
  const [slug] = args;
  if (!slug || (outAt >= 0 && !out)) {
    throw new Error(
      'Usage: pnpm backend catalog:fields <slug> [--out <file.pdf>]',
    );
  }
  const dir = importedDir(slug);
  const read = (file: string) => readFile(path.join(dir, file), 'utf8');
  const doc = parseContent(await read('content.json'));
  const draft = draftFields(doc);
  const file = path.join(dir, 'fields.json');

  let list: FieldList;
  if (existsSync(file)) {
    list = parseFieldList(JSON.parse(await read('fields.json')));
    for (const problem of checkFieldList(doc, list)) {
      console.error(`problem: ${problem}`);
      process.exitCode = 1;
    }
    const listed = new Set(Object.values(list.lines).map((l) => l.block));
    for (const field of draft.fields) {
      const block = field.id.split('_')[0];
      if (!listed.has(block)) {
        console.log(`not in the list: ${block} (${field.label})`);
      }
    }
  } else {
    const { form, source } = JSON.parse(
      await read('provenance.json'),
    ) as ImportedProvenance;
    const engine = pdfEngine();
    const measurer = await engine.prepareMeasurer(doc, new PdfFonts());
    list = {
      version: 1,
      source: {
        name: form.name,
        law: form.law,
        revised: form.revised,
        url: source.url,
        checkedAt: '',
      },
      pages: engine.measureDocument(doc, measurer).pages,
      ...draft,
    };
    await writeFile(file, `${JSON.stringify(list, null, 2)}\n`);
    console.log(`draft: ${file}`);
  }

  const marked = applyFillEdits(doc, markFields(list));
  const pdf = await pdfEngine().exportPdf(marked, {
    imageFetcher: (url) => Promise.resolve(dataUrlBlob(url)),
  });
  const target = path.resolve(
    process.env.INIT_CWD ?? process.cwd(),
    out ?? `${slug}.fields.pdf`,
  );
  await writeFile(target, pdf);
  console.log(`marked page: ${target}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
