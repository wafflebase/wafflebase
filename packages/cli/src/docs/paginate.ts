import {
  bodyPageSetup,
  computeLayout,
  docsLayoutOptions,
  DOCS_LAYOUT_OPTIONS,
  paginateLayout,
  resolvePageSetup,
  contentWidths,
  type Document,
  type PaginatedLayout,
  type TextMeasurer,
} from '@wafflebase/docs';

/**
 * Run `computeLayout` + `paginateLayout` for a fetched `Document` using
 * the supplied measurer. The CLI calls this only when `--pages` is set
 * (or any other flag that needs page boundaries) — the bare `docs
 * content` JSON path skips pagination entirely.
 *
 * Page setup falls back to `DEFAULT_PAGE_SETUP` (US Letter portrait, 1in
 * margins) when the document doesn't carry one.
 */
export function paginateForCli(
  doc: Document,
  measurer: TextMeasurer,
): PaginatedLayout {
  const pageSetup = resolvePageSetup(doc.pageSetup);
  const { layout } = computeLayout(
    doc.blocks, measurer, contentWidths(doc.blocks, pageSetup), undefined, undefined, undefined, doc.styles,
    docsLayoutOptions(doc),
  );
  return paginateLayout(
    layout, bodyPageSetup(doc, pageSetup, measurer, DOCS_LAYOUT_OPTIONS),
  );
}
