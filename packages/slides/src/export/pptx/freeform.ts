import type { FreeformPath, Frame } from '../../model/element.js';
import { freeformParts, freeformTextRect } from '../../model/freeform-parts.js';
import { exportedFreeformSites } from '../../view/canvas/connection-sites/index.js';
import { pxToEmuX, pxToEmuY, radToRot60k } from './units.js';

/**
 * The custGeom path coordinate space uses a fixed 100 000-unit guide so
 * that the renderer can scale the path to any frame size.  The importer
 * normalizes all coordinates to `[0, 1]` of the `<a:path w h>` extents;
 * we scale back to `GUIDE` on export so the round-trip is lossless.
 */
const GUIDE = 100_000;

/** Convert a [0,1]-normalized coordinate to GUIDE path-space. */
const g = (v: number): number => Math.round(v * GUIDE);

/**
 * Convert radians to OOXML 60 000ths-of-a-degree angle units.
 * Inverse of `angToRad` in `src/import/pptx/freeform.ts`.
 */
const radTo60k = (rad: number): number => Math.round(rad * (180 / Math.PI) * 60_000);

/**
 * The angle of the ray from the center of an ellipse to its point at parameter
 * `t`, which is what OOXML counts in. Inverse of `ellipseParameter` there.
 */
function rayAngle(t: number, rx: number, ry: number): number {
  const angle = Math.atan2(ry * Math.sin(t), rx * Math.cos(t));
  return angle + 2 * Math.PI * Math.round((t - angle) / (2 * Math.PI));
}

const FILL_MODES = ['none', 'darken', 'darkenLess', 'lighten', 'lightenLess'] as const;

/** `<a:rect>`, in EMU of the shape. */
function textRectXml(path: FreeformPath, { w, h }: Frame): string {
  const rect = freeformTextRect(path);
  if (!rect) return '<a:rect l="0" t="0" r="r" b="b"/>';
  const [l, r] = [rect.l, rect.r].map((v) => pxToEmuX(v * w));
  const [t, b] = [rect.t, rect.b].map((v) => pxToEmuY(v * h));
  return `<a:rect l="${l}" t="${t}" r="${r}" b="${b}"/>`;
}

/** `<a:cxnLst>`, in EMU of the shape. */
function sitesXml(path: FreeformPath, { w, h }: Frame): string {
  const sites = exportedFreeformSites(path).map(
    ({ x, y, angle }) =>
      `<a:cxn ang="${radToRot60k(angle)}"><a:pos x="${pxToEmuX(x * w)}" y="${pxToEmuY(y * h)}"/></a:cxn>`,
  );
  return `<a:cxnLst>${sites.join('')}</a:cxnLst>`;
}

/**
 * Serialize a normalized {@link FreeformPath} to an OOXML `<a:custGeom>`.
 *
 * Coordinate space: the importer stores commands normalized to `[0, 1]`
 * of the path's own `<a:path w h>` extents.  We export with
 * `w = h = GUIDE (100 000)` so coordinates round-trip without loss.
 *
 * Arc encoding: the importer reduces OOXML `<a:arcTo wR hR stAng swAng>`
 * (a pen-relative arc) to a centre-parametrised form
 * `{ cx, cy, rx, ry, start, sweep }` with angles in radians.  The
 * inverse here re-emits `<a:arcTo>` using the GUIDE-scaled radii and
 * the angles converted back to OOXML 60 000ths-of-a-degree.
 *
 * Note: OOXML `<a:arcTo>` does NOT carry the arc centre — it is
 * pen-relative (the centre is inferred from the current point + start
 * angle + radii, exactly as the importer reverses it).  Re-emitting it
 * with `wR/hR/stAng/swAng` is therefore the correct inverse.
 */
export function freeformToCustGeom(path: FreeformPath, frame: Frame): string {
  const segments = path.commands
    .map((c) => {
      switch (c.c) {
        case 'M':
          return `<a:moveTo><a:pt x="${g(c.x)}" y="${g(c.y)}"/></a:moveTo>`;
        case 'L':
          return `<a:lnTo><a:pt x="${g(c.x)}" y="${g(c.y)}"/></a:lnTo>`;
        case 'Q':
          return (
            `<a:quadBezTo>` +
            `<a:pt x="${g(c.x1)}" y="${g(c.y1)}"/>` +
            `<a:pt x="${g(c.x)}" y="${g(c.y)}"/>` +
            `</a:quadBezTo>`
          );
        case 'C':
          return (
            `<a:cubicBezTo>` +
            `<a:pt x="${g(c.x1)}" y="${g(c.y1)}"/>` +
            `<a:pt x="${g(c.x2)}" y="${g(c.y2)}"/>` +
            `<a:pt x="${g(c.x)}" y="${g(c.y)}"/>` +
            `</a:cubicBezTo>`
          );
        case 'A': {
          // rx/ry are normalized to [0,1]; scale to GUIDE for OOXML wR/hR.
          // start/sweep are in radians; convert to OOXML 60000ths of a degree.
          const stAng = radTo60k(rayAngle(c.start, c.rx, c.ry));
          return (
            `<a:arcTo` +
            ` wR="${g(c.rx)}"` +
            ` hR="${g(c.ry)}"` +
            ` stAng="${stAng}"` +
            ` swAng="${radTo60k(rayAngle(c.start + c.sweep, c.rx, c.ry)) - stAng}"/>`
          );
        }
        case 'Z':
          return `<a:close/>`;
      }
    });
  // One `<a:path>` per part, so that each keeps its fill mode and outline.
  let at = 0;
  const paths = freeformParts(path).map((part, i) => {
    const mode = FILL_MODES.find((m) => m === path.parts?.[i]?.fill);
    const own = segments.slice(at, (at += part.commands.length)).join('');
    const fill = mode ? ` fill="${mode}"` : '';
    const stroke = part.stroke ? '' : ' stroke="0"';
    return `<a:path w="${GUIDE}" h="${GUIDE}"${fill}${stroke}>${own}</a:path>`;
  });
  return (
    `<a:custGeom>` +
    `<a:avLst/>` +
    `<a:gdLst/>` +
    sitesXml(path, frame) +
    textRectXml(path, frame) +
    `<a:pathLst>` +
    paths.join('') +
    `</a:pathLst>` +
    `</a:custGeom>`
  );
}
