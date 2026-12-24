import type { TextDirection } from '../../model/element';
import { attr, child } from './xml';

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
