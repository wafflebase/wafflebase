import {
  disposeMeasureCache,
  exportPdf,
  measureDocument,
  missingGlyphs,
  planFill,
  prepareMeasurer,
} from '@wafflebase/docs';

/** The layout and PDF functions of `@wafflebase/docs` a render job calls. */
export const docsEngine = {
  disposeMeasureCache,
  exportPdf,
  measureDocument,
  missingGlyphs,
  planFill,
  prepareMeasurer,
};

export type RenderEngine = typeof docsEngine;
