import type { TextDirection } from '../../model/element';
import type { ImportReport } from './report';
import { attr, child, textOf } from './xml';

/**
 * Map an `ST_TextVerticalType`. The two kinds PowerPoint fills with columns
 * from the left are reported when there is text: ours run from the right.
 */
export function mapTextDirection(
  vert: string | undefined,
  txBody: Element | undefined,
  report: ImportReport,
): TextDirection | undefined {
  switch (vert) {
    case 'mongolianVert':
    case 'wordArtVert':
      if (txBody && textOf(txBody).trim()) report.textColumnsReversed += 1;
      return vert;
    case 'vert':
    case 'vert270':
    case 'eaVert':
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
