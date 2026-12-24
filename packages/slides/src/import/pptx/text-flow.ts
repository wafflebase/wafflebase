import type { TextBody, TextDirection } from '../../model/element';
import { readTextColumns } from '../../model/text-flow';
import { rotEmuToRad } from './geometry';
import { attr, attrBool, attrInt, child } from './xml';

/** Map an `ST_TextVerticalType`; `undefined` for horizontal text. */
export function mapTextDirection(vert: string | undefined): TextDirection | undefined {
  switch (vert) {
    case 'vert':
    case 'vert270':
    case 'eaVert':
    case 'mongolianVert':
    case 'wordArtVert':
    case 'wordArtVertRtl':
      return vert;
    default:
      return undefined;
  }
}

export function detectTextWrap(txBody: Element): 'none' | undefined {
  const bodyPr = child(txBody, 'bodyPr');
  return bodyPr && attr(bodyPr, 'wrap') === 'none' ? 'none' : undefined;
}

/**
 * Columns, `anchorCtr`, `rot` and `upright` of a `<a:bodyPr>`. `sx` turns EMU
 * into deck px, as for the insets.
 */
export function detectTextPlacement(
  txBody: Element,
  sx: number,
): Pick<TextBody, 'columns' | 'anchorCenter' | 'rotation' | 'upright'> {
  const bodyPr = child(txBody, 'bodyPr');
  if (!bodyPr) return {};
  const columns = readTextColumns({
    count: attrInt(bodyPr, 'numCol'),
    gap: (attrInt(bodyPr, 'spcCol') ?? 0) * sx,
    ...(attrBool(bodyPr, 'rtlCol') && { rtl: true }),
  });
  const rot = attrInt(bodyPr, 'rot');
  return {
    ...(columns && { columns }),
    ...(attrBool(bodyPr, 'anchorCtr') && { anchorCenter: true as const }),
    ...(rot && { rotation: rotEmuToRad(rot) }),
    ...(attrBool(bodyPr, 'upright') && { upright: true as const }),
  };
}
