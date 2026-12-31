/**
 * Windows Metafile (WMF) parser + player → display list. Record layouts
 * follow [MS-WMF] 2.3, ported from rhwp (MIT) `src/wmf/parser/records`.
 * Parameters are little-endian 16-bit words, many in reverse order
 * (y before x, bottom/right before top/left).
 */
import { averageColor, decodeDib } from './dib.js';
import type { DisplayList, ViewBox } from './display-list.js';
import {
  DEFAULT_METAFILE_LIMITS,
  GdiPlayer,
  decodeAnsi,
  splitAnsiChars,
  type GdiObject,
  type MetafileLimits,
} from './gdi.js';
import { MetafileLimitError, RecordView, viewOf } from './reader.js';

const PLACEABLE_KEY = 0x9ac6cdd7;

/** Records the player consumes without drawing (not "unknown"). */
const IGNORED = new Set([
  0x0104, // SETROP2
  0x0105, // SETRELABS
  0x0107, // SETSTRETCHBLTMODE
  0x0108, // SETTEXTCHAREXTRA
  0x020a, // SETTEXTJUSTIFICATION
  0x0231, // SETMAPPERFLAGS
  0x0234, // SELECTPALETTE
  0x0035, // REALIZEPALETTE
  0x0037, // SETPALENTRIES
  0x0139, // RESIZEPALETTE
  0x0436, // ANIMATEPALETTE
  0x0149, // SETLAYOUT
  0x0626, // ESCAPE
  0x012c, // SELECTCLIPREGION
  0x0220, // OFFSETCLIPRGN
]);

class WmfObjects {
  private slots: (GdiObject | undefined)[];
  constructor(
    count: number,
    private readonly max: number,
  ) {
    this.slots = new Array(Math.min(count, max)).fill(undefined);
  }
  /** WMF objects take the lowest free index. */
  create(obj: GdiObject): void {
    const free = this.slots.indexOf(undefined);
    if (free >= 0) this.slots[free] = obj;
    else if (this.slots.length < this.max) this.slots.push(obj);
    else throw new MetafileLimitError('objects');
  }
  get(i: number): GdiObject | undefined {
    return this.slots[i];
  }
  delete(i: number): void {
    if (i >= 0 && i < this.slots.length) this.slots[i] = undefined;
  }
}

function readPoints(r: RecordView, at: number, count: number): number[] {
  const pts = new Array<number>(count * 2);
  for (let i = 0; i < count * 2; i++) pts[i] = r.i16(at + i * 2);
  return pts;
}

/**
 * Parse a WMF byte stream (placeable or bare) into a display list.
 * Returns `undefined` when the header is not a WMF. Never throws for bad
 * records: playback stops at the first truncated record or limit.
 */
export function parseWmf(bytes: Uint8Array, limits: MetafileLimits = DEFAULT_METAFILE_LIMITS): DisplayList | undefined {
  const dv = viewOf(bytes);
  const len = bytes.byteLength;
  let off = 0;
  let placeable: ViewBox | undefined;
  let inch = 0;
  if (len >= 22 && dv.getUint32(0, true) === PLACEABLE_KEY) {
    placeable = {
      left: dv.getInt16(6, true),
      top: dv.getInt16(8, true),
      right: dv.getInt16(10, true),
      bottom: dv.getInt16(12, true),
    };
    inch = dv.getUint16(14, true);
    off = 22;
  }
  if (off + 18 > len) return undefined;
  const type = dv.getUint16(off, true);
  const headerWords = dv.getUint16(off + 2, true);
  if ((type !== 1 && type !== 2) || headerWords !== 9) return undefined;
  const numObjects = dv.getUint16(off + 10, true);
  off += 18;

  const player = new GdiPlayer('wmf', limits);
  const objects = new WmfObjects(numObjects, Math.min(limits.maxObjects, 65_535));
  if (placeable) {
    player.setWindowOrg(placeable.left, placeable.top);
    player.setWindowExt(placeable.right - placeable.left, placeable.bottom - placeable.top);
  }
  const stats: DisplayList['stats'] = { records: 0, unknown: {}, truncated: false };

  while (off + 6 <= len) {
    if (stats.records >= limits.maxRecords) {
      stats.truncated = true;
      break;
    }
    const words = dv.getUint32(off, true);
    const fn = dv.getUint16(off + 4, true);
    if (fn === 0x0000) break; // META_EOF
    if (words < 3 || words * 2 > len - off) {
      stats.truncated = true;
      break;
    }
    stats.records++;
    const r = new RecordView(dv, bytes, off + 6, off + words * 2);
    off += words * 2;
    try {
      // All but R2_COPYPEN make what follows look other than it is played.
      if (fn === 0x0104 && r.u16(0) !== 13) stats.unknown['0x0104'] = (stats.unknown['0x0104'] ?? 0) + 1;
      if (!playRecord(player, objects, r, fn, words, player.dc.font.charset, limits)) {
        if (!IGNORED.has(fn)) {
          const key = '0x' + fn.toString(16).padStart(4, '0');
          stats.unknown[key] = (stats.unknown[key] ?? 0) + 1;
        }
      }
    } catch (e) {
      if (e instanceof MetafileLimitError) {
        stats.truncated = true;
        break;
      }
      stats.unknown.malformed = (stats.unknown.malformed ?? 0) + 1;
    }
  }

  const viewBox = player.windowViewBox() ?? placeable ?? player.contentBounds();
  if (!viewBox) return undefined;
  const list: DisplayList = { format: 'wmf', viewBox, commands: player.commands, stats };
  if (placeable && inch > 0) {
    const w = Math.abs(placeable.right - placeable.left);
    const h = Math.abs(placeable.bottom - placeable.top);
    if (w > 0 && h > 0) list.naturalSize = { width: (w / inch) * 96, height: (h / inch) * 96 };
  }
  return list;
}

/** Returns false for records it does not handle. */
function playRecord(
  p: GdiPlayer,
  objects: WmfObjects,
  r: RecordView,
  fn: number,
  words: number,
  charset: number,
  limits: MetafileLimits,
): boolean {
  const w = (i: number) => r.i16(i * 2);
  const uw = (i: number) => r.u16(i * 2);
  switch (fn) {
    // --- state
    case 0x0201: // SETBKCOLOR
      p.dc.bkColor = r.u32(0);
      return true;
    case 0x0102: // SETBKMODE
      p.dc.bkMode = uw(0);
      return true;
    case 0x0103: // SETMAPMODE
      p.setMapMode(uw(0));
      return true;
    case 0x0106: // SETPOLYFILLMODE
      p.dc.polyFillMode = uw(0);
      return true;
    case 0x0209: // SETTEXTCOLOR
      p.dc.textColor = r.u32(0);
      return true;
    case 0x012e: // SETTEXTALIGN
      p.dc.textAlign = uw(0);
      return true;
    case 0x020b: // SETWINDOWORG
      p.setWindowOrg(w(1), w(0));
      return true;
    case 0x020c: // SETWINDOWEXT
      p.setWindowExt(w(1), w(0));
      return true;
    case 0x020d: // SETVIEWPORTORG
      p.setViewportOrg(w(1), w(0));
      return true;
    case 0x020e: // SETVIEWPORTEXT
      p.setViewportExt(w(1), w(0));
      return true;
    case 0x020f: // OFFSETWINDOWORG
      p.setWindowOrg(p.dc.windowOrg[0] + w(1), p.dc.windowOrg[1] + w(0));
      return true;
    case 0x0211: // OFFSETVIEWPORTORG
      p.setViewportOrg(p.dc.viewportOrg[0] + w(1), p.dc.viewportOrg[1] + w(0));
      return true;
    case 0x0410: // SCALEWINDOWEXT: yDenom, yNum, xDenom, xNum
      if (w(0) && w(2)) p.setWindowExt((p.dc.windowExt[0] * w(3)) / w(2), (p.dc.windowExt[1] * w(1)) / w(0));
      return true;
    case 0x0412: // SCALEVIEWPORTEXT
      if (w(0) && w(2)) p.setViewportExt((p.dc.viewportExt[0] * w(3)) / w(2), (p.dc.viewportExt[1] * w(1)) / w(0));
      return true;
    case 0x001e: // SAVEDC
      p.save();
      return true;
    case 0x0127: // RESTOREDC
      p.restore(w(0));
      return true;
    case 0x0416: // INTERSECTCLIPRECT: bottom, right, top, left
      p.intersectClipRect(w(3), w(2), w(1), w(0));
      return true;
    case 0x0415: // EXCLUDECLIPRECT
      p.excludeClipRect(w(3), w(2), w(1), w(0));
      return true;

    // --- objects
    case 0x02fa: {
      // CREATEPENINDIRECT: style, width.x, width.y, color
      const width = w(1);
      objects.create({ type: 'pen', pen: { style: uw(0), width, color: r.u32(6), cosmetic: width <= 0 } });
      return true;
    }
    case 0x02fc: // CREATEBRUSHINDIRECT: style, color, hatch
      objects.create({ type: 'brush', brush: { style: uw(0), color: r.u32(2), hatch: r.has(6, 2) ? uw(3) : 0 } });
      return true;
    case 0x02fb: {
      // CREATEFONTINDIRECT
      const fcharset = r.u8(13);
      const face = r.has(18, 1) ? r.bytes(18, Math.min(32, r.size - 18)) : new Uint8Array();
      objects.create({
        type: 'font',
        font: {
          height: w(0),
          escapement: w(2),
          weight: w(4),
          italic: r.u8(10) !== 0,
          underline: r.u8(11) !== 0,
          strikeout: r.u8(12) !== 0,
          charset: fcharset,
          face: decodeAnsi(face, face.some((b) => b >= 0x80) ? 129 : fcharset).trim(),
        },
      });
      return true;
    }
    case 0x0142: {
      // DIBCREATEPATTERNBRUSH: style, colorUsage, DIB
      const img = decodeDib(r.rest(4), undefined, { maxPixels: 1 << 16 });
      objects.create({
        type: 'brush',
        brush: { style: 0, color: img ? averageColor(img) : 0x808080, hatch: 0 },
      });
      return true;
    }
    case 0x01f9: // CREATEPATTERNBRUSH (Bitmap16): approximate as gray
      objects.create({ type: 'brush', brush: { style: 0, color: 0x808080, hatch: 0 } });
      return true;
    case 0x00f7: // CREATEPALETTE
    case 0x06ff: // CREATEREGION
      objects.create({ type: 'other' });
      return true;
    case 0x012d: // SELECTOBJECT
      p.select(objects.get(uw(0)));
      return true;
    case 0x01f0: // DELETEOBJECT
      objects.delete(uw(0));
      return true;

    // --- drawing
    case 0x0214: // MOVETO: y, x
      p.moveTo(w(1), w(0));
      return true;
    case 0x0213: // LINETO
      p.lineTo(w(1), w(0));
      return true;
    case 0x041b: // RECTANGLE: bottom, right, top, left
      p.rectangle(w(3), w(2), w(1), w(0));
      return true;
    case 0x0418: // ELLIPSE
      p.ellipse(w(3), w(2), w(1), w(0));
      return true;
    case 0x061c: // ROUNDRECT: height, width, bottom, right, top, left
      p.roundRect(w(5), w(4), w(3), w(2), w(1), w(0));
      return true;
    case 0x0817: // ARC: yEnd, xEnd, yStart, xStart, bottom, right, top, left
    case 0x081a: // PIE
    case 0x0830: // CHORD
      p.arc(fn === 0x0817 ? 'arc' : fn === 0x081a ? 'pie' : 'chord', w(7), w(6), w(5), w(4), w(3), w(2), w(1), w(0));
      return true;
    case 0x0324: // POLYGON
    case 0x0325: {
      // POLYLINE
      const n = Math.min(Math.max(w(0), 0), Math.floor((r.size - 2) / 4));
      const pts = readPoints(r, 2, n);
      if (fn === 0x0324) p.polygon(pts);
      else p.polyline(pts);
      return true;
    }
    case 0x0538: {
      // POLYPOLYGON: nPolys, counts[], points
      const polys = Math.max(w(0), 0);
      if (2 + polys * 2 > r.size) return true;
      let at = 2 + polys * 2;
      const list: number[][] = [];
      for (let i = 0; i < polys; i++) {
        const n = Math.max(w(1 + i), 0);
        if (at + n * 4 > r.size) break;
        list.push(readPoints(r, at, n));
        at += n * 4;
      }
      p.polyPolygon(list);
      return true;
    }
    case 0x041f: // SETPIXEL: color, y, x
      p.setPixel(w(3), w(2), r.u32(0));
      return true;
    case 0x0521: {
      // TEXTOUT: length, string (even-padded), y, x
      const n = Math.max(w(0), 0);
      const padded = n + (n & 1);
      const bytes = r.bytes(2, n);
      const y = r.i16(2 + padded);
      const x = r.i16(4 + padded);
      p.text({ x, y, chars: [decodeAnsi(bytes, charset)], options: 0 });
      return true;
    }
    case 0x0a32: {
      // EXTTEXTOUT: y, x, length, options, [rect], string, [dx]
      const y = w(0);
      const x = w(1);
      const n = Math.max(w(2), 0);
      const options = uw(3);
      let at = 8;
      let rect: [number, number, number, number] | undefined;
      if (options & 0x0006) {
        rect = [r.i16(8), r.i16(10), r.i16(12), r.i16(14)];
        at = 16;
      }
      if (options & 0x0010) return true; // ETO_GLYPH_INDEX: no font to map glyphs
      const bytes = r.bytes(at, n);
      at += n + (n & 1);
      const runs = splitAnsiChars(bytes, charset);
      let chars = runs.length > 1 ? runs.map((b) => decodeAnsi(b, charset)) : [decodeAnsi(bytes, charset)];
      let dx: number[] | undefined;
      let dy: number[] | undefined;
      const pdy = (options & 0x2000) !== 0;
      if (r.has(at, n * (pdy ? 4 : 2))) {
        // One dx per byte: a DBCS character advances by its bytes' sum.
        dx = [];
        dy = pdy ? [] : undefined;
        let k = 0;
        for (const run of runs) {
          let sx = 0;
          let sy = 0;
          for (let j = 0; j < run.length; j++, k++) {
            sx += r.i16(at + k * (pdy ? 4 : 2));
            if (pdy) sy += r.i16(at + k * 4 + 2);
          }
          dx.push(sx);
          dy?.push(sy);
        }
      } else if (runs.length > 1) {
        chars = [chars.join('')];
      }
      p.text({ x, y, chars, dx, dy, options, rect });
      return true;
    }
    case 0x061d: // PATBLT: rop, height, width, y, x
      p.patBlt(w(5), w(4), w(3), w(2), r.u32(0));
      return true;
    case 0x0922: // BITBLT
    case 0x0b23: // STRETCHBLT
      // Without a bitmap these are pattern fills; Bitmap16 sources are skipped.
      if (words === (fn >> 8) + 3) {
        const base = fn === 0x0922 ? 0 : 2;
        p.patBlt(w(base + 8), w(base + 7), w(base + 6), w(base + 5), r.u32(0));
        return true;
      }
      return false;
    case 0x0940: {
      // DIBBITBLT: rop, ySrc, xSrc, height, width, yDest, xDest, DIB
      if (words === (fn >> 8) + 3) {
        p.patBlt(w(8), w(7), w(6), w(5), r.u32(0));
        return true;
      }
      const h = w(4);
      const wd = w(5);
      blitDib(p, r, 16, limits, { rop: r.u32(0), sx: w(3), sy: w(2), sw: wd, sh: h, dx: w(7), dy: w(6), dw: wd, dh: h }, false);
      return true;
    }
    case 0x0b41: {
      // DIBSTRETCHBLT: rop, srcH, srcW, ySrc, xSrc, destH, destW, yDest, xDest, DIB
      if (words === (fn >> 8) + 3) {
        p.patBlt(w(10), w(9), w(8), w(7), r.u32(0));
        return true;
      }
      blitDib(p, r, 20, limits, { rop: r.u32(0), sh: w(2), sw: w(3), sy: w(4), sx: w(5), dh: w(6), dw: w(7), dy: w(8), dx: w(9) }, false);
      return true;
    }
    case 0x0f43: // STRETCHDIB: rop, colorUsage, srcH, srcW, ySrc, xSrc, destH, destW, yDest, xDest, DIB
      if (uw(2) !== 0) return true; // DIB_PAL_COLORS: no palette to resolve
      blitDib(p, r, 22, limits, { rop: r.u32(0), sh: w(3), sw: w(4), sy: w(5), sx: w(6), dh: w(7), dw: w(8), dy: w(9), dx: w(10) }, true);
      return true;
    case 0x0d33: // SETDIBTODEV: colorUsage, scanCount, startScan, yDib, xDib, height, width, yDest, xDest, DIB
      if (uw(0) !== 0) return true;
      blitDib(p, r, 18, limits, { rop: 0x00cc0020, sy: w(3), sx: w(4), sh: w(5), sw: w(6), dh: w(5), dw: w(6), dy: w(7), dx: w(8) }, true);
      return true;
    default:
      return IGNORED.has(fn) ? true : false;
  }
}

interface BlitParams {
  rop: number;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

function blitDib(p: GdiPlayer, r: RecordView, at: number, limits: MetafileLimits, b: BlitParams, bottomUpSource: boolean): void {
  const image = decodeDib(r.rest(at), undefined, { maxPixels: limits.maxImagePixels });
  if (!image || !p.countImage(image.width * image.height)) return;
  // DIB functions measure ySrc from the bottom row of a bottom-up bitmap.
  const sy = bottomUpSource ? image.height - b.sy - Math.abs(b.sh) : b.sy;
  p.blit({ image, sx: b.sx, sy, sw: b.sw, sh: b.sh, dx: b.dx, dy: b.dy, dw: b.dw, dh: b.dh, rop: b.rop });
}
