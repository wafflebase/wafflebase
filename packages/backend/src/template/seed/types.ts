import type { Locale } from '@wafflebase/core/i18n';
import type { FormDefinition } from '@wafflebase/core/forms';
import type { FieldList } from '@wafflebase/docs';
import type {
  Cell,
  ConditionalFormatRule,
  Worksheet,
} from '@wafflebase/sheets';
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
      /** Rows frozen at the top — a header row, for every sheet here. */
      frozenRows?: number;
      /**
       * Column widths in CSS pixels, stored verbatim as the worksheet's own
       * `colWidths`: keyed by **1-based column position** as a string
       * (`"2"` is column B), never by axis id — sizes are positional in the
       * model (docs/design/sheets/sheet.md). A column left out keeps the
       * grid's default width. Author it with `colWidths({ A: 160 })` from
       * `builders.ts` rather than by hand.
       */
      colWidths?: Worksheet['colWidths'];
      /**
       * Conditional formats, stored verbatim as the worksheet's own rules:
       * 1-based `{ r, c }` ranges, the engine's operators, and the subset of
       * styles a rule may set. Each rule must survive
       * `normalizeConditionalFormatRule` unchanged, which the catalogue spec
       * checks. Author them with `conditionalFormat()` from `builders.ts`.
       */
      conditionalFormats?: ConditionalFormatRule[];
    };

/** A seed's language; the same closed list `TemplateListing.locale` takes. */
export type SeedLocale = Locale;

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
  /**
   * Where the answers go, for a `doc` seed people fill in
   * (docs/design/docs/docs-fillable-forms.md). It points at `content` by
   * block id, so the ids are fixed in the source, not generated.
   */
  fieldList?: FieldList;
  /**
   * The language the seed is written in. Optional because the slug already
   * says it — a `.ko` suffix is Korean, anything else English — and
   * `seedLocale()` in `locale.ts` derives it from there; when set it must
   * agree with the slug (`locale.spec.ts`).
   */
  locale?: SeedLocale;
  /**
   * The en slug this seed's locale variants share
   * (docs/design/template-catalog-scaling.md §1). Defaults to the slug minus
   * any `.ko` suffix (`seedFamilyKey()`); set it only on a ko seed whose en
   * sibling has a different slug base, and then it must name an en seed.
   */
  familyKey?: string;
  /**
   * Provenance of every external reference the content makes — an image URL,
   * an `asset:<sha256>`, a `data:` URI, a link. Absent (or empty) means the
   * content references nothing outside this repository, which
   * `provenance.spec.ts` verifies rather than trusts: each reference found in
   * `content` needs exactly one entry here with an allowed licence, and an
   * entry that matches nothing fails as stale. See `provenance.ts`.
   */
  assets?: SeedAsset[];
  /** Set for an official form (`forms/`): where the whole of it is from. */
  provenance?: ImportedProvenance;
}

/** Where an official form is from; its `provenance.json`. */
export interface ImportedProvenance {
  license: string;
  /** The file that was converted. It is not kept. */
  source: {
    /** A page a person can open to see the official file. */
    url: string;
    sha256: string;
    /** Who issued it. */
    author: string;
    retrievedAt: string;
  };
  form: {
    name: string;
    /** The rule it belongs to, with its number. */
    law: string;
    /** Revision date printed on it. */
    revised: string;
    /**
     * The form prints no date, as one unchanged since its rule was enacted,
     * or last rewritten in full, does not. `revised` is then that date, and
     * `currency.note` says how we know.
     */
    undated?: true;
  };
  attribution?: string;
  /** Everything changed after the conversion. The form's words never are. */
  modifications: string[];
  /** Whether `revised` was the form in force on `checkedAt`, and how we know. */
  currency: {
    status: 'confirmed' | 'unconfirmed';
    checkedAt: string;
    note: string;
  };
  assets: SeedAsset[];
  /** Who compared the page with the official one. Say so when it was an agent. */
  checkedBy: string;
  checkedAt: string;
}

/**
 * Where one external reference in a seed's content came from, and the licence
 * that lets the catalogue redistribute it
 * (docs/design/template-catalog-scaling.md §5).
 */
export interface SeedAsset {
  /**
   * The reference exactly as it appears in the content: the URL, the
   * `asset:<sha256>` id, or the root-relative path. A `data:` URI is keyed by
   * its digest instead of its bytes — `data:sha256-<hex>`, the SHA-256 of the
   * whole URI string (`refKey()` in `provenance.ts` computes it).
   */
  ref: string;
  /** The page the asset was obtained from (the photo page, not the CDN). */
  sourceUrl: string;
  /**
   * An SPDX id or one of the catalogue's `LicenseRef-*` ids; must be on
   * `ALLOWED_LICENSES` in `provenance.ts`.
   */
  license: string;
  /** The creator, as the source credits them. */
  author: string;
  /** ISO date (`YYYY-MM-DD`) the asset was retrieved and its licence read. */
  retrievedAt: string;
  /**
   * The credit line the licence asks for — required for `CC-BY-4.0`, and
   * what the catalogue README's Attribution section prints.
   */
  attribution?: string;
  /** What was changed from the source, if anything (CC BY 4.0 §3(a)(1)(B)). */
  modifications?: string;
}
