import { BadRequestException } from '@nestjs/common';
import type { TableSpec, ThemeColor } from '@wafflebase/slides';
import { VALID_IMAGE_ID_PATTERN } from '../../image/image.constants';
import { configuredPublicApiUrl } from '../../oauth/oauth-config';
import {
  ADDABLE_SHAPE_KINDS,
  AddableShapeKind,
  MAX_ELEMENT_TEXT_LENGTH,
  NewElementSpec,
  NewFrame,
  NewTextStyle,
  TextFormat,
} from '../../yorkie/slide-elements';

/**
 * Request-body validation shared by the slide element routes
 * (`POST …/elements`, `PATCH …/elements/:id`) and `POST …/slides/build`:
 * one reading of a new text box, shape, image or table, so a spec means the
 * same thing whichever route carries it.
 */

/** Coordinates and sizes past this are a mistake, not a layout. */
const MAX_COORDINATE = 20_000;
const MAX_NEW_FONT_SIZE = 400;
const MAX_ALT_LENGTH = 1_000;
const MAX_TABLE_ROWS = 50;
const MAX_TABLE_COLUMNS = 20;
const MAX_CELL_LENGTH = 2_000;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const ALIGNMENTS = ['left', 'center', 'right'] as const;
const FORMATS: readonly TextFormat[] = ['plain', 'markdown'];

export function asObject(body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Request body must be a JSON object');
  }
  return body as Record<string, unknown>;
}

export function readNewElement(
  body: unknown,
  workspaceId: string,
  defaultFormat: TextFormat = 'plain',
): NewElementSpec {
  const input = asObject(body);
  if (input.type === 'table') {
    return {
      type: 'table',
      table: readTable(input),
      format: readFormat(input, defaultFormat),
    };
  }
  const frame = readFrame(input);
  switch (input.type) {
    case 'text':
      return {
        type: 'text',
        frame,
        text: readText(input),
        ...readTextStyle(input, defaultFormat),
      };
    case 'shape': {
      const shape = input.shape ?? 'rect';
      if (!ADDABLE_SHAPE_KINDS.includes(shape as AddableShapeKind)) {
        throw new BadRequestException(
          `'shape' must be one of: ${ADDABLE_SHAPE_KINDS.join(', ')}`,
        );
      }
      return {
        type: 'shape',
        frame,
        shape: shape as AddableShapeKind,
        ...(input.text !== undefined ? { text: readText(input) } : {}),
        ...(input.fill !== undefined ? { fill: readColor(input, 'fill') } : {}),
        ...readTextStyle(input, defaultFormat),
      };
    }
    case 'image': {
      const alt = input.alt;
      if (
        alt !== undefined &&
        (typeof alt !== 'string' || alt.length > MAX_ALT_LENGTH)
      ) {
        throw new BadRequestException(
          `'alt' must be a string of at most ${MAX_ALT_LENGTH} characters`,
        );
      }
      return {
        type: 'image',
        frame,
        src: readImageSrc(input, workspaceId),
        ...(alt ? { alt } : {}),
      };
    }
    default:
      throw new BadRequestException(
        "'type' must be one of: text, shape, image, table",
      );
  }
}

function num(
  input: Record<string, unknown>,
  key: string,
  min: number,
  max = MAX_COORDINATE,
): number {
  const value = input[key];
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    throw new BadRequestException(
      `'${key}' must be a number from ${min} to ${max}`,
    );
  }
  return value;
}

export function readFrame(input: Record<string, unknown>): NewFrame {
  const w = num(input, 'width', 1);
  const h = num(input, 'height', 1);
  return {
    x: num(input, 'x', -MAX_COORDINATE),
    y: num(input, 'y', -MAX_COORDINATE),
    w,
    h,
  };
}

export function readFormat(
  input: Record<string, unknown>,
  fallback: TextFormat = 'plain',
): TextFormat {
  const { format } = input;
  if (format === undefined) return fallback;
  if (!FORMATS.includes(format as TextFormat)) {
    throw new BadRequestException(
      `'format' must be one of: ${FORMATS.join(', ')}`,
    );
  }
  return format as TextFormat;
}

function readTextStyle(
  input: Record<string, unknown>,
  defaultFormat: TextFormat,
): NewTextStyle {
  const style: NewTextStyle = {};
  const { bold, italic, align } = input;
  if (input.fontSize !== undefined) {
    style.fontSize = num(input, 'fontSize', 1, MAX_NEW_FONT_SIZE);
  }
  if (input.lineHeight !== undefined) {
    style.lineHeight = num(input, 'lineHeight', 1, 3);
  }
  if (bold !== undefined) {
    if (typeof bold !== 'boolean') {
      throw new BadRequestException("'bold' must be a boolean");
    }
    style.bold = bold;
  }
  if (italic !== undefined) {
    if (typeof italic !== 'boolean') {
      throw new BadRequestException("'italic' must be a boolean");
    }
    style.italic = italic;
  }
  if (input.color !== undefined) style.color = readColor(input, 'color');
  if (align !== undefined) {
    if (!ALIGNMENTS.includes(align as (typeof ALIGNMENTS)[number])) {
      throw new BadRequestException(
        `'align' must be one of: ${ALIGNMENTS.join(', ')}`,
      );
    }
    style.align = align as NewTextStyle['align'];
  }
  const format = readFormat(input, defaultFormat);
  if (format !== 'plain') style.format = format;
  return style;
}

export function readColor(input: Record<string, unknown>, key: string): string {
  const value = input[key];
  if (typeof value !== 'string' || !HEX_COLOR.test(value)) {
    throw new BadRequestException(`'${key}' must be a #RRGGBB color`);
  }
  return value;
}

function srgb(value: string): ThemeColor {
  return { kind: 'srgb', value };
}

/**
 * A table: `rows` of cell strings (the first row styled as a header unless
 * `header: false`), placed at `x`/`y` with total `width` (and an optional
 * minimum `height`), `columnWidths` as relative weights, `fontSize` in
 * points, header and per-cell fills as `#RRGGBB` (`cellFills` rows and
 * columns 1-based, the header being row 1). How the cell text is read
 * (`format`) is the caller's: see `readNewElement`.
 */
export function readTable(input: Record<string, unknown>): TableSpec {
  const rows = input.rows;
  if (
    !Array.isArray(rows) ||
    rows.length === 0 ||
    rows.length > MAX_TABLE_ROWS ||
    !rows.every(
      (r) =>
        Array.isArray(r) &&
        r.length > 0 &&
        r.length <= MAX_TABLE_COLUMNS &&
        r.every((c) => typeof c === 'string' && c.length <= MAX_CELL_LENGTH),
    )
  ) {
    throw new BadRequestException(
      `'rows' must be 1–${MAX_TABLE_ROWS} non-empty arrays of up to ` +
        `${MAX_TABLE_COLUMNS} strings (each at most ${MAX_CELL_LENGTH} characters)`,
    );
  }
  const spec: TableSpec = {
    x: num(input, 'x', -MAX_COORDINATE),
    y: num(input, 'y', -MAX_COORDINATE),
    width: num(input, 'width', 1),
    rows: rows as string[][],
  };
  if (input.height !== undefined) spec.height = num(input, 'height', 1);
  if (input.header !== undefined) {
    if (typeof input.header !== 'boolean') {
      throw new BadRequestException("'header' must be a boolean");
    }
    spec.header = input.header;
  }
  if (input.columnWidths !== undefined) {
    const w = input.columnWidths;
    if (
      !Array.isArray(w) ||
      w.length === 0 ||
      w.length > MAX_TABLE_COLUMNS ||
      !w.every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0)
    ) {
      throw new BadRequestException(
        "'columnWidths' must be an array of positive numbers (relative weights)",
      );
    }
    spec.columnWeights = w as number[];
  }
  if (input.fontSize !== undefined) {
    spec.fontSize = num(input, 'fontSize', 1, MAX_NEW_FONT_SIZE);
  }
  if (input.headerFill !== undefined) {
    spec.headerFill = srgb(readColor(input, 'headerFill'));
  }
  if (input.headerColor !== undefined) {
    spec.headerColor = srgb(readColor(input, 'headerColor'));
  }
  if (input.cellFills !== undefined) {
    const fills = input.cellFills;
    if (
      !Array.isArray(fills) ||
      fills.length > MAX_TABLE_ROWS * MAX_TABLE_COLUMNS
    ) {
      throw new BadRequestException("'cellFills' must be an array");
    }
    spec.cellFills = fills.map((f) => {
      const o = asObject(f);
      const row = num(o, 'row', 1, MAX_TABLE_ROWS);
      const col = num(o, 'col', 1, MAX_TABLE_COLUMNS);
      if (!Number.isInteger(row) || !Number.isInteger(col)) {
        throw new BadRequestException(
          "'cellFills' row and col must be 1-based integers",
        );
      }
      return { row: row - 1, col: col - 1, fill: srgb(readColor(o, 'fill')) };
    });
  }
  return spec;
}

/**
 * Exactly one of `imageId` (a workspace image) or `src` (an https URL;
 * anything else — `http:`, `javascript:`, a multi-megabyte `data:` URI — is
 * refused).
 *
 * A workspace image is stored as the editor stores one (`resolveImageUrl`):
 * the upload's path on the API's public base URL, because in production the
 * frontend and the API are different origins and a relative path would
 * resolve against the frontend. With no public API URL configured (local,
 * same-origin) the path stays relative, as the editor's does.
 */
export function readImageSrc(
  input: Record<string, unknown>,
  workspaceId: string,
): string {
  const { imageId, src } = input;
  if ((imageId === undefined) === (src === undefined)) {
    throw new BadRequestException(
      "An image needs exactly one of 'imageId' or 'src'",
    );
  }
  if (imageId !== undefined) {
    if (typeof imageId !== 'string' || !VALID_IMAGE_ID_PATTERN.test(imageId)) {
      throw new BadRequestException("'imageId' is not a valid image id");
    }
    const path = `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/images/${imageId}`;
    return `${configuredPublicApiUrl() ?? ''}${path}`;
  }
  let url: URL | undefined;
  try {
    url =
      typeof src === 'string' && src.length <= 2048 ? new URL(src) : undefined;
  } catch {
    url = undefined;
  }
  if (!url || url.protocol !== 'https:') {
    throw new BadRequestException("'src' must be an https URL");
  }
  return url.toString();
}

export function readText(body: unknown, key = 'text'): string {
  const text = asObject(body)[key];
  if (typeof text !== 'string') {
    throw new BadRequestException(`'${key}' must be a string`);
  }
  if (text.length > MAX_ELEMENT_TEXT_LENGTH) {
    throw new BadRequestException(
      `'${key}' must be at most ${MAX_ELEMENT_TEXT_LENGTH} characters`,
    );
  }
  return text;
}
