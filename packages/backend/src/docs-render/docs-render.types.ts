import type {
  Document,
  FieldList,
  FieldValue,
  FillOptions,
  FillOutcome,
} from '@wafflebase/docs';

/**
 * Layout work on a docs document, done off the event loop
 * (docs/design/docs/docs-fillable-forms.md §4). Both calls measure text with
 * the same fonts, so a value that fits when it is filled also fits in the PDF.
 */
export abstract class DocsRenderer {
  /** Check the values and lay the filled document out. Writes nothing. */
  abstract planFill(
    doc: Document,
    list: FieldList,
    values: Record<string, FieldValue>,
    options: FillOptions,
  ): Promise<FillOutcome>;

  abstract exportPdf(doc: Document, title: string): Promise<DocsPdf>;
}

export interface DocsPdf {
  bytes: Uint8Array;
  pages: number;
  /** What the PDF could not show: characters no font has, images left out. */
  problems: string[];
}
