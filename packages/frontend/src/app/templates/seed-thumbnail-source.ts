/**
 * What a template seed's content becomes before an editor's thumbnail
 * renderer draws it — the model half of `pnpm frontend render:thumbnails`
 * (`scripts/render-slides-entry.ts`), kept free of canvas work so the
 * conversion is unit-testable without a browser.
 */
import type { FormDefinition } from '@wafflebase/core/forms';
import {
  cloneConditionalFormatRule,
  createWorksheet,
  parseRef,
  replaceWorksheetCells,
  type Cell,
  type ConditionalFormatRule,
  type Ref,
  type Worksheet,
} from '@wafflebase/sheets';
import type { Document as DocsDocument } from '@wafflebase/docs';
import type { SlidesDocument } from '@wafflebase/slides';
import type { YorkieBoardRoot } from '@/types/board-document';
import { boardRootToSlidesDocument } from '@/components/history/snapshot-adapters';

/** A seed's content, as `pnpm backend template:dump` writes it. */
export type SeedContent =
  | { kind: 'doc'; document: DocsDocument }
  | { kind: 'slides'; document: SlidesDocument }
  | { kind: 'note'; document: { content: string } }
  | { kind: 'form'; definition: FormDefinition }
  | {
      kind: 'sheet';
      tabName: string;
      cells: Record<string, Cell>;
      frozenRows?: number;
      colWidths?: Worksheet['colWidths'];
      conditionalFormats?: ConditionalFormatRule[];
    }
  | { kind: 'board'; root: Partial<YorkieBoardRoot> }
  | { kind: string };

/** The model each editor's thumbnail renderer takes, by seed kind. */
export type SeedThumbnailSource =
  | { kind: 'doc'; document: DocsDocument }
  | { kind: 'slides'; document: SlidesDocument }
  | { kind: 'note'; content: string }
  | { kind: 'form'; definition: FormDefinition }
  | { kind: 'sheet'; worksheet: Worksheet }
  | { kind: 'board'; document: SlidesDocument }
  | { kind: 'unsupported'; reason: string };

/** The sheet branch of {@link SeedContent}, less the tab name. */
type SheetSeedContent = {
  cells: Record<string, Cell>;
  frozenRows?: number;
  colWidths?: Worksheet['colWidths'];
  conditionalFormats?: ConditionalFormatRule[];
};

/**
 * The worksheet a sheet seed becomes, built the way the backend's seed
 * writer (`seed-templates.ts` `applyContent`) builds it: the canonical empty
 * worksheet, the seed's frozen rows, column widths (already keyed by 1-based
 * position, as the worksheet stores them) and conditional-format rules, and
 * its A1-keyed cells written through `replaceWorksheetCells`. The tab name is
 * chrome the thumbnail never shows.
 */
export function seedWorksheet(content: SheetSeedContent): Worksheet {
  const worksheet = createWorksheet({
    frozenRows: content.frozenRows ?? 0,
    colWidths: { ...content.colWidths },
    conditionalFormats: (content.conditionalFormats ?? []).map(
      cloneConditionalFormatRule,
    ),
  });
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
 * model-driven renderer draws.
 */
export function seedThumbnailSource(content: SeedContent): SeedThumbnailSource {
  if (content.kind === 'doc' && 'document' in content) {
    // The docs editor's own model: the backend writes this snapshot into the
    // Yorkie tree verbatim (`writeDocsRoot`), and `YorkieDocStore` reads the
    // same shape back, so the editor takes it through a `MemDocStore` as is.
    return { kind: 'doc', document: content.document as DocsDocument };
  }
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
      worksheet: seedWorksheet(content as SheetSeedContent),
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
