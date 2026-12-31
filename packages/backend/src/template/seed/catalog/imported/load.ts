import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import type { FieldList } from '@wafflebase/docs';
import { parseContent } from '../../content-json';
import type { ImportedProvenance, TemplateSeed } from '../../types';

/** What the gallery card says; the rest of a form's seed is in its directory. */
export type ImportedCard = Pick<
  TemplateSeed,
  'slug' | 'title' | 'description' | 'category' | 'tags'
>;

export function importedDir(slug: string): string {
  return path.join(__dirname, slug);
}

/**
 * The seed of one imported form. Read from disk rather than imported:
 * `nest-cli.json` copies the JSON to `dist`, and tsc would otherwise infer a
 * type for every one of these files.
 */
export function loadImportedForm(card: ImportedCard): TemplateSeed {
  const read = (file: string) =>
    readFileSync(path.join(importedDir(card.slug), file), 'utf8');
  const provenance = JSON.parse(read('provenance.json')) as ImportedProvenance;
  return {
    ...card,
    content: { kind: 'doc', document: parseContent(read('content.json')) },
    // Validated by `imported.spec.ts`, and again when it is written.
    fieldList: JSON.parse(read('fields.json')) as FieldList,
    assets: provenance.assets,
    provenance,
  };
}
