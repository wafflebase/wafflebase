import type { XlsxDrawingObjectParser } from "@wafflebase/sheets";
import { parseXlsxDrawingObject } from "@wafflebase/slides";

/**
 * The slides DrawingML adapter, typed as the sheets importer's parser seam
 * (sheets cannot depend on slides, so the two mirror one input shape).
 *
 * Its own module so the import path can load it with a dynamic `import()`:
 * importing the `@wafflebase/slides` barrel dynamically would keep every
 * export of it alive in that chunk, not just this one.
 */
export const parseDrawingObjectWithSlides: XlsxDrawingObjectParser = async (
  input,
) =>
  (await parseXlsxDrawingObject(input)) as unknown as Awaited<
    ReturnType<XlsxDrawingObjectParser>
  >;
