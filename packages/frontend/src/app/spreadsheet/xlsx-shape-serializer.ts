import type { XlsxShapeSerializer } from "@wafflebase/sheets";
import { serializeXlsxDrawingObject } from "@wafflebase/slides";
import {
  fitShapeElement,
  parseShapeElement,
  shapeElementJson,
} from "./shape-object-utils";

/**
 * Writes a shape as the grid paints it, refit to its box, with the slides
 * DrawingML serializers. Its own module for the reason `xlsx-drawing-parser.ts`
 * gives.
 */
export const serializeShapeWithSlides: XlsxShapeSerializer = async (shape) => {
  const element = parseShapeElement(shapeElementJson(shape.element));
  return element
    ? serializeXlsxDrawingObject(
        fitShapeElement(element, shape.width, shape.height),
        { name: shape.name },
      )
    : undefined;
};
