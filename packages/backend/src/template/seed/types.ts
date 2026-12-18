import type { FormDefinition } from '@wafflebase/core/forms';
import type { Cell } from '@wafflebase/sheets';
import type { TemplateCategorySlug } from '../template-taxonomy';
import type { NoteDocument } from '../../yorkie/note-content';
import type { DocsDocument, SlidesDocument } from '../../yorkie/yorkie.types';
import type { BoardRoot } from './board';

/**
 * One template's content, in whatever shape its document type stores.
 *
 * These are the *snapshot* types the v1 content endpoints already accept, not
 * a seed-only format: `writeDocsRoot` / `writeSlidesRoot` / `writeNoteRoot`
 * take them verbatim. A seed that typechecks here is a payload the product's
 * own write path accepts, which is the point — a private format would let the
 * catalogue drift away from what the editors can actually open.
 */
export type SeedContent =
  | { kind: 'doc'; document: DocsDocument }
  | { kind: 'slides'; document: SlidesDocument }
  | { kind: 'note'; document: NoteDocument }
  | { kind: 'board'; root: BoardRoot }
  /**
   * A form's Yorkie root *is* its definition (docs/design/forms/forms.md), so
   * the seed holds one verbatim. Ids are fixed strings rather than
   * `createFormItemId()`: an answer, a response column and a branch target are
   * all keyed by them.
   */
  | { kind: 'form'; definition: FormDefinition }
  | {
      kind: 'sheet';
      /** Name for the single tab. */
      tabName: string;
      /** A1-keyed cells, written through `updateWorksheetCell`. */
      cells: Record<string, Cell>;
      /**
       * Rows frozen at the top — a header row, for every sheet here.
       *
       * Column widths are deliberately absent: `colWidths` is keyed by axis
       * **id** (see docs/design/sheets/axis-id-selection.md), not by column
       * index, so setting one means materializing `colOrder` first. Not worth
       * it for a seed; the grid's default width is fine.
       */
      frozenRows?: number;
    };

/** The `Document.type` a seed's content implies. */
export type SeedDocumentType = SeedContent['kind'];

/**
 * One catalogue entry: the listing metadata plus the content to put behind
 * it.
 *
 * `slug` is the seed's identity and never changes — it is how a re-run finds
 * the document it created last time instead of publishing a second copy of
 * the same template. It is not shown anywhere.
 */
export interface TemplateSeed {
  slug: string;
  title: string;
  description: string;
  /**
   * A taxonomy slug — `top/leaf`, the most precise leaf that fits. Typed
   * against the same closed list the DTO validates, so a typo or a v1 label
   * is a compile error rather than a `400` half-way through a seed run.
   */
  category: TemplateCategorySlug;
  tags: string[];
  content: SeedContent;
}
