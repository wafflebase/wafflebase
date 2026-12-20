/**
 * What a template seed's content becomes before an editor's thumbnail
 * renderer draws it — the model half of `pnpm frontend render:thumbnails`
 * (`scripts/render-slides-entry.ts`), kept free of canvas work so the
 * conversion is unit-testable without a browser.
 */
import type { FormDefinition } from '@wafflebase/core/forms';
import {
  createWorksheet,
  parseRef,
  replaceWorksheetCells,
  type Cell,
  type Ref,
  type Worksheet,
} from '@wafflebase/sheets';
import type { SlidesDocument } from '@wafflebase/slides';
import type { YorkieBoardRoot } from '@/types/board-document';
import { boardRootToSlidesDocument } from '@/components/history/snapshot-adapters';

/** A seed's content, as `pnpm backend template:dump` writes it. */
export type SeedContent =
  | { kind: 'slides'; document: SlidesDocument }
  | { kind: 'note'; document: { content: string } }
  | { kind: 'form'; definition: FormDefinition }
  | {
      kind: 'sheet';
      tabName: string;
      cells: Record<string, Cell>;
      frozenRows?: number;
    }
  | { kind: 'board'; root: Partial<YorkieBoardRoot> }
  | { kind: string };

/** The model each editor's thumbnail renderer takes, by seed kind. */
export type SeedThumbnailSource =
  | { kind: 'slides'; document: SlidesDocument }
  | { kind: 'note'; content: string }
  | { kind: 'form'; definition: FormDefinition }
  | { kind: 'sheet'; worksheet: Worksheet }
  | { kind: 'board'; document: SlidesDocument }
  | { kind: 'unsupported'; reason: string };

/**
 * The worksheet a sheet seed becomes, built the way the backend's seed
 * writer (`seed-templates.ts` `applyContent`) builds it: the canonical empty
 * worksheet, the seed's frozen rows, and its A1-keyed cells written through
 * `replaceWorksheetCells`. The tab name is chrome the thumbnail never shows.
 */
export function seedWorksheet(content: {
  cells: Record<string, Cell>;
  frozenRows?: number;
}): Worksheet {
  const worksheet = createWorksheet({ frozenRows: content.frozenRows ?? 0 });
  replaceWorksheetCells(
    worksheet,
    Object.entries(content.cells).map(([ref, cell]): [Ref, Cell] => [
      parseRef(ref),
      cell,
    ]),
  );
  return worksheet;
}

/**
 * The renderer input for `content`, or `unsupported` for a kind no
 * model-driven renderer draws yet (a doc seed, which is rendered from a
 * registered document instead).
 */
export function seedThumbnailSource(content: SeedContent): SeedThumbnailSource {
  if (content.kind === 'slides' && 'document' in content) {
    return { kind: 'slides', document: content.document as SlidesDocument };
  }
  if (content.kind === 'note' && 'document' in content) {
    return {
      kind: 'note',
      content: (content.document as { content: string }).content,
    };
  }
  if (content.kind === 'form' && 'definition' in content) {
    return { kind: 'form', definition: content.definition as FormDefinition };
  }
  if (content.kind === 'sheet' && 'cells' in content) {
    return {
      kind: 'sheet',
      worksheet: seedWorksheet(
        content as { cells: Record<string, Cell>; frozenRows?: number },
      ),
    };
  }
  if (content.kind === 'board' && 'root' in content) {
    // The stored root, read as `YorkieBoardStore.read()` reads it.
    return {
      kind: 'board',
      document: boardRootToSlidesDocument(
        (content as { root: Partial<YorkieBoardRoot> }).root,
      ),
    };
  }
  return {
    kind: 'unsupported',
    reason: `no model-driven thumbnail renderer for "${content.kind}" yet`,
  };
}
