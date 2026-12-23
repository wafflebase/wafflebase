import type { TextDirection } from '../../model/element';
import type { ImportReport } from './report';
import { attr, child, textOf } from './xml';

/** Scripts whose glyphs stay upright in East-Asian vertical text. */
const EAST_ASIAN = /[\u1100-\u11FF\u2E80-\u9FFF\uA960-\uA97F\uAC00-\uD7FF\uF900-\uFAFF\uFF00-\uFFEF]/;

/** Direction of a `<p:txBody>`, from its `<a:bodyPr vert>`. */
export function detectTextDirection(
  txBody: Element,
  report: ImportReport,
): TextDirection | undefined {
  const bodyPr = child(txBody, 'bodyPr');
  return bodyPr && mapTextDirection(attr(bodyPr, 'vert'), txBody, report);
}

/**
 * Map an `ST_TextVerticalType`. The kinds that keep glyphs upright are painted
 * turned like `vert`, and reported when that shows: always for stacked
 * WordArt text, otherwise only when there is East-Asian text to stand up.
 */
export function mapTextDirection(
  vert: string | undefined,
  txBody: Element | undefined,
  report: ImportReport,
): TextDirection | undefined {
  switch (vert) {
    case 'vert':
    case 'vert270':
      return vert;
    case 'eaVert':
    case 'mongolianVert':
      if (txBody && EAST_ASIAN.test(textOf(txBody))) report.uprightTextRotated += 1;
      return 'vert';
    case 'wordArtVert':
    case 'wordArtVertRtl':
      report.uprightTextRotated += 1;
      return 'vert';
    default:
      return undefined;
  }
}

export function detectTextWrap(txBody: Element): 'none' | undefined {
  const bodyPr = child(txBody, 'bodyPr');
  return bodyPr && attr(bodyPr, 'wrap') === 'none' ? 'none' : undefined;
}
