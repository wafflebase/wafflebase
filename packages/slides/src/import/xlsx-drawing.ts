import type { Element } from '../model/element';

/**
 * One anchored DrawingML object from an `.xlsx` drawing part
 * (`xl/drawings/drawingN.xml`). Structurally identical to
 * `XlsxDrawingObjectInput` in `@wafflebase/sheets` — slides must not depend
 * on sheets, so the shape is mirrored here and the frontend glues the two.
 */
export interface XlsxDrawingObjectInput {
  /** Serialized `<xdr:sp>` / `<xdr:cxnSp>` / `<xdr:grpSp>`, ns on itself. */
  objectXml: string;
  /** Zip path of the drawing part, e.g. `xl/drawings/drawing1.xml`. */
  drawingPartPath: string;
  /** Drawing part relationships keyed by rId (targets as written). */
  rels: Map<string, { type: string; target: string; external: boolean }>;
  /** `xl/theme/theme1.xml`, when present. */
  themeXml?: string;
  readBytes(path: string): Promise<Uint8Array | undefined>;
  /** Anchor box in CSS px; authoritative over the object's `<a:xfrm>`. */
  width: number;
  height: number;
}

/**
 * Parse one spreadsheet DrawingML object into a slides {@link Element} whose
 * frame is `(0, 0, width, height)`, reusing the PPTX DrawingML parser
 * (it matches on local names, so `xdr:` parses like `p:`). Returns `null`
 * for objects with no slides equivalent.
 */
export async function parseXlsxDrawingObject(
  _input: XlsxDrawingObjectInput,
): Promise<Element | null> {
  throw new Error('parseXlsxDrawingObject: not implemented');
}
