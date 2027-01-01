/**
 * Enhanced Metafile (EMF) parser + player → display list. Record layouts
 * follow [MS-EMF] 2.3, ported from rhwp (MIT) `src/emf/parser/records`.
 * EMF+ (GDI+ records inside EMR_COMMENT) is ignored: dual EMF+ files also
 * carry the equivalent GDI records, which this plays.
 */
import { averageColor, decodeDib } from './dib.js';
import type { DisplayList, ViewBox } from './display-list.js';
import {
  DEFAULT_METAFILE_LIMITS,
  GdiPlayer,
  decodeAnsi,
  decodeUtf16,
  stockObject,
  type GdiObject,
  type MetafileLimits,
} from './gdi.js';
import { MetafileLimitError, RecordView, viewOf } from './reader.js';

const EMF_SIGNATURE = 0x464d4520; // " EMF"

/** Records consumed without drawing (not "unknown"). */
const IGNORED = new Set([
  1, // HEADER
  13, // SETBRUSHORGEX
  16, // SETMAPPERFLAGS
  20, // SETROP2
  21, // SETSTRETCHBLTMODE
  23, // SETCOLORADJUSTMENT
  26, // OFFSETCLIPRGN
  28, // SETMETARGN
  48, // SELECTPALETTE
  50, // SETPALETTEENTRIES
  51, // RESIZEPALETTE
  52, // REALIZEPALETTE
  58, // SETMITERLIMIT
  65, // FLATTENPATH
  66, // WIDENPATH
  70, // GDICOMMENT (incl. EMF+)
  98, // SETICMMODE
  99, // CREATECOLORSPACE
  100, // SETCOLORSPACE
  101, // DELETECOLORSPACE
  115, // SETLAYOUT
  120, // SETTEXTJUSTIFICATION
]);

/** Whether an ignored record makes what follows look other than it is played. */
function changesDrawing(type: number, r: RecordView): boolean {
  if (type === 66) return true; // WIDENPATH
  if (type === 20) return r.u32(8) !== 13; // SETROP2: all but R2_COPYPEN
  return type === 115 && r.u32(8) !== 0; // SETLAYOUT: right to left
}

class EmfObjects {
  private map = new Map<number, GdiObject>();
  constructor(private readonly max: number) {}
  set(handle: number, obj: GdiObject): void {
    if (!this.map.has(handle) && this.map.size >= this.max) throw new MetafileLimitError('objects');
    this.map.set(handle, obj);
  }
  get(handle: number): GdiObject | undefined {
    if (handle & 0x80000000) return stockObject(handle & 0x7fffffff);
    return this.map.get(handle);
  }
  delete(handle: number): void {
    this.map.delete(handle);
  }
}

interface Header {
  bounds: ViewBox;
  frame: ViewBox;
  device: [number, number];
  millimeters: [number, number];
}

function rectAt(dv: DataView, at: number): ViewBox {
  return {
    left: dv.getInt32(at, true),
    top: dv.getInt32(at + 4, true),
    right: dv.getInt32(at + 8, true),
    bottom: dv.getInt32(at + 12, true),
  };
}

function readHeader(dv: DataView, len: number): Header | undefined {
  if (len < 88) return undefined;
  if (dv.getUint32(0, true) !== 1 || dv.getUint32(40, true) !== EMF_SIGNATURE) return undefined;
  const size = dv.getUint32(4, true);
  if (size < 88 || size > len) return undefined;
  return {
    bounds: rectAt(dv, 8),
    frame: rectAt(dv, 24),
    device: [dv.getInt32(72, true), dv.getInt32(76, true)],
    millimeters: [dv.getInt32(80, true), dv.getInt32(84, true)],
  };
}

function points32(r: RecordView, at: number, count: number): number[] {
  const pts = new Array<number>(count * 2);
  for (let i = 0; i < count * 2; i++) pts[i] = r.i32(at + i * 4);
  return pts;
}

function points16(r: RecordView, at: number, count: number): number[] {
  const pts = new Array<number>(count * 2);
  for (let i = 0; i < count * 2; i++) pts[i] = r.i16(at + i * 2);
  return pts;
}

/**
 * Parse an EMF byte stream into a display list. Returns `undefined` when
 * the header is not an EMF. Never throws for bad records: playback stops at
 * the first truncated record or limit.
 */
export function parseEmf(bytes: Uint8Array, limits: MetafileLimits = DEFAULT_METAFILE_LIMITS): DisplayList | undefined {
  const dv = viewOf(bytes);
  const len = bytes.byteLength;
  const header = readHeader(dv, len);
  if (!header) return undefined;

  const valid = (v: number, w: number) => v > 0 && w > 0 && Number.isFinite(v / w);
  const pxPerMm: [number, number] = [
    valid(header.device[0], header.millimeters[0]) ? header.device[0] / header.millimeters[0] : 96 / 25.4,
    valid(header.device[1], header.millimeters[1]) ? header.device[1] / header.millimeters[1] : 96 / 25.4,
  ];
  const player = new GdiPlayer('emf', limits, pxPerMm);
  const objects = new EmfObjects(limits.maxObjects);
  const stats: DisplayList['stats'] = { records: 0, unknown: {}, truncated: false };

  let off = 0;
  while (off + 8 <= len) {
    if (stats.records >= limits.maxRecords) {
      stats.truncated = true;
      break;
    }
    const type = dv.getUint32(off, true);
    const size = dv.getUint32(off + 4, true);
    if (size < 8 || size > len - off) {
      stats.truncated = true;
      break;
    }
    stats.records++;
    if (type === 14) break; // EOF
    const r = new RecordView(dv, bytes, off, off + size);
    off += size;
    try {
      if (changesDrawing(type, r)) stats.unknown[String(type)] = (stats.unknown[String(type)] ?? 0) + 1;
      if (!playRecord(player, objects, r, type, limits)) {
        if (!IGNORED.has(type)) stats.unknown[String(type)] = (stats.unknown[String(type)] ?? 0) + 1;
      }
    } catch (e) {
      if (e instanceof MetafileLimitError) {
        stats.truncated = true;
        break;
      }
      stats.unknown.malformed = (stats.unknown.malformed ?? 0) + 1;
    }
  }

  // GDI maps the physical frame (0.01 mm) onto the output; bounds (device
  // pixels, inclusive) are the fallback.
  const f = header.frame;
  const b = header.bounds;
  let viewBox: ViewBox | undefined;
  let naturalSize: DisplayList['naturalSize'];
  if (f.right > f.left && f.bottom > f.top) {
    viewBox = {
      left: (f.left / 100) * pxPerMm[0],
      top: (f.top / 100) * pxPerMm[1],
      right: (f.right / 100) * pxPerMm[0],
      bottom: (f.bottom / 100) * pxPerMm[1],
    };
    naturalSize = { width: ((f.right - f.left) / 2540) * 96, height: ((f.bottom - f.top) / 2540) * 96 };
  } else if (b.right >= b.left && b.bottom >= b.top) {
    viewBox = { left: b.left, top: b.top, right: b.right + 1, bottom: b.bottom + 1 };
    naturalSize = {
      width: ((b.right + 1 - b.left) / pxPerMm[0] / 25.4) * 96,
      height: ((b.bottom + 1 - b.top) / pxPerMm[1] / 25.4) * 96,
    };
  } else {
    viewBox = player.contentBounds();
  }
  if (!viewBox) return undefined;
  const list: DisplayList = { format: 'emf', viewBox, commands: player.commands, stats };
  if (naturalSize) list.naturalSize = naturalSize;
  return list;
}

/** Returns false for records it does not handle. */
function playRecord(p: GdiPlayer, objects: EmfObjects, r: RecordView, type: number, limits: MetafileLimits): boolean {
  const i32 = (o: number) => r.i32(o);
  const rect = (o: number): [number, number, number, number] => [i32(o), i32(o + 4), i32(o + 8), i32(o + 12)];
  switch (type) {
    // --- mapping / state
    case 9: // SETWINDOWEXTEX
      p.setWindowExt(i32(8), i32(12));
      return true;
    case 10: // SETWINDOWORGEX
      p.setWindowOrg(i32(8), i32(12));
      return true;
    case 11: // SETVIEWPORTEXTEX
      p.setViewportExt(i32(8), i32(12));
      return true;
    case 12: // SETVIEWPORTORGEX
      p.setViewportOrg(i32(8), i32(12));
      return true;
    case 31: // SCALEVIEWPORTEXTEX: xNum, xDenom, yNum, yDenom
    case 32: {
      // SCALEWINDOWEXTEX
      const [xn, xd, yn, yd] = rect(8);
      if (!xd || !yd) return true;
      const ext = type === 31 ? p.dc.viewportExt : p.dc.windowExt;
      if (type === 31) p.setViewportExt((ext[0] * xn) / xd, (ext[1] * yn) / yd);
      else p.setWindowExt((ext[0] * xn) / xd, (ext[1] * yn) / yd);
      return true;
    }
    case 17: // SETMAPMODE
      p.setMapMode(r.u32(8));
      return true;
    case 18: // SETBKMODE
      p.dc.bkMode = r.u32(8);
      return true;
    case 19: // SETPOLYFILLMODE
      p.dc.polyFillMode = r.u32(8);
      return true;
    case 22: // SETTEXTALIGN
      p.dc.textAlign = r.u32(8);
      return true;
    case 24: // SETTEXTCOLOR
      p.dc.textColor = r.u32(8);
      return true;
    case 25: // SETBKCOLOR
      p.dc.bkColor = r.u32(8);
      return true;
    case 57: // SETARCDIRECTION
      p.dc.arcClockwise = r.u32(8) === 2;
      return true;
    case 33: // SAVEDC
      p.save();
      return true;
    case 34: // RESTOREDC
      p.restore(i32(8));
      return true;
    case 35: // SETWORLDTRANSFORM
      p.setWorld([r.f32(8), r.f32(12), r.f32(16), r.f32(20), r.f32(24), r.f32(28)]);
      return true;
    case 36: // MODIFYWORLDTRANSFORM
      p.modifyWorld([r.f32(8), r.f32(12), r.f32(16), r.f32(20), r.f32(24), r.f32(28)], r.u32(32));
      return true;

    // --- clipping
    case 30: // INTERSECTCLIPRECT
      p.intersectClipRect(...rect(8));
      return true;
    case 29: // EXCLUDECLIPRECT
      p.excludeClipRect(...rect(8));
      return true;
    case 67: // SELECTCLIPPATH
      p.selectClipPath(r.u32(8));
      return true;
    case 75: {
      // EXTSELECTCLIPRGN: cbRgnData, mode, RGNDATA (32-byte header + RECTLs, device units)
      const cb = r.u32(8);
      const mode = r.u32(12);
      if (cb < 32) {
        p.selectClipRects([], mode);
        return true;
      }
      const count = Math.min(r.u32(16 + 8), Math.floor((cb - 32) / 16), 4096);
      const rects: [number, number, number, number][] = [];
      for (let i = 0; i < count; i++) rects.push(rect(16 + 32 + i * 16));
      p.selectClipRects(rects, mode);
      return true;
    }

    // --- objects
    case 38: {
      // CREATEPEN: ih, style, width (POINTL), color
      const width = i32(16);
      objects.set(r.u32(8), {
        type: 'pen',
        pen: { style: r.u32(12), width, color: r.u32(24), cosmetic: width <= 0 },
      });
      return true;
    }
    case 95: {
      // EXTCREATEPEN: ih, offBmi, cbBmi, offBits, cbBits, LOGPENEX
      const style = r.u32(28);
      const geometric = (style & 0x000f0000) === 0x00010000;
      const width = r.u32(32);
      const brushStyle = r.u32(36);
      const entries = Math.min(r.u32(48), 16);
      const userDash: number[] = [];
      for (let i = 0; i < entries && r.has(52 + i * 4, 4); i++) userDash.push(r.u32(52 + i * 4));
      objects.set(r.u32(8), {
        type: 'pen',
        pen: {
          style: brushStyle === 1 ? 5 : style & 0xffff,
          width: geometric ? width : 0,
          color: r.u32(40),
          cosmetic: !geometric || width === 0,
          userDash,
        },
      });
      return true;
    }
    case 39: // CREATEBRUSHINDIRECT: ih, style, color, hatch
      objects.set(r.u32(8), { type: 'brush', brush: { style: r.u32(12), color: r.u32(16), hatch: r.u32(20) } });
      return true;
    case 93: // CREATEMONOBRUSH
    case 94: {
      // CREATEDIBPATTERNBRUSHPT: ih, usage, offBmi, cbBmi, offBits, cbBits
      const img = dibAt(r, r.u32(16), r.u32(20), r.u32(24), r.u32(28), 1 << 16);
      objects.set(r.u32(8), { type: 'brush', brush: { style: 0, color: img ? averageColor(img) : 0x808080, hatch: 0 } });
      return true;
    }
    case 82: {
      // EXTCREATEFONTINDIRECTW: ih, LOGFONTW
      const face = decodeUtf16(r.bytes(40, Math.min(64, r.size - 40)));
      objects.set(r.u32(8), {
        type: 'font',
        font: {
          height: i32(12),
          escapement: i32(20),
          weight: i32(28),
          italic: r.u8(32) !== 0,
          underline: r.u8(33) !== 0,
          strikeout: r.u8(34) !== 0,
          charset: r.u8(35),
          face: face.trim(),
        },
      });
      return true;
    }
    case 49: // CREATEPALETTE
      objects.set(r.u32(8), { type: 'other' });
      return true;
    case 37: // SELECTOBJECT
      p.select(objects.get(r.u32(8)));
      return true;
    case 40: // DELETEOBJECT
      objects.delete(r.u32(8));
      return true;

    // --- drawing
    case 27: // MOVETOEX
      p.moveTo(i32(8), i32(12));
      return true;
    case 54: // LINETO
      p.lineTo(i32(8), i32(12));
      return true;
    case 43: // RECTANGLE
      p.rectangle(...rect(8));
      return true;
    case 44: // ROUNDRECT
      p.roundRect(...rect(8), i32(24), i32(28));
      return true;
    case 42: // ELLIPSE
      p.ellipse(...rect(8));
      return true;
    case 45: // ARC
    case 46: // CHORD
    case 47: // PIE
    case 55: {
      // ARCTO
      const [l, t, rr, b] = rect(8);
      const args = [l, t, rr, b, i32(24), i32(28), i32(32), i32(36)] as const;
      if (type === 55) p.arcTo(...args);
      else p.arc(type === 45 ? 'arc' : type === 46 ? 'chord' : 'pie', ...args);
      return true;
    }
    case 15: // SETPIXELV
      p.setPixel(i32(8), i32(12), r.u32(16));
      return true;
    case 2: // POLYBEZIER
    case 3: // POLYGON
    case 4: // POLYLINE
    case 5: // POLYBEZIERTO
    case 6: // POLYLINETO
    case 85: // POLYBEZIER16
    case 86: // POLYGON16
    case 87: // POLYLINE16
    case 88: // POLYBEZIERTO16
    case 89: {
      // POLYLINETO16: bounds, count, points
      const small = type >= 85;
      const size = small ? 4 : 8;
      const n = Math.min(r.u32(24), Math.floor((r.size - 28) / size));
      const pts = small ? points16(r, 28, n) : points32(r, 28, n);
      const kind = small ? type - 83 : type;
      if (kind === 2) p.polyBezier(pts);
      else if (kind === 3) p.polygon(pts);
      else if (kind === 4) p.polyline(pts);
      else if (kind === 5) p.polyBezierTo(pts);
      else p.polylineTo(pts);
      return true;
    }
    case 7: // POLYPOLYLINE
    case 8: // POLYPOLYGON
    case 90: // POLYPOLYLINE16
    case 91: {
      // POLYPOLYGON16: bounds, nPolys, cpts, counts[], points
      const small = type >= 90;
      const size = small ? 4 : 8;
      const polys = r.u32(24);
      const total = r.u32(28);
      if (32 + polys * 4 > r.size || 32 + polys * 4 + total * size > r.size) return true;
      let at = 32 + polys * 4;
      const list: number[][] = [];
      let used = 0;
      for (let i = 0; i < polys; i++) {
        const n = r.u32(32 + i * 4);
        if (used + n > total) break;
        list.push(small ? points16(r, at, n) : points32(r, at, n));
        at += n * size;
        used += n;
      }
      if (type === 7 || type === 90) p.polyPolyline(list);
      else p.polyPolygon(list);
      return true;
    }

    // --- paths
    case 59:
      p.beginPath();
      return true;
    case 60:
      p.endPath();
      return true;
    case 61:
      p.closeFigure();
      return true;
    case 68:
      p.abortPath();
      return true;
    case 62: // FILLPATH
      p.drawPath(true, false);
      return true;
    case 63: // STROKEANDFILLPATH
      p.drawPath(true, true);
      return true;
    case 64: // STROKEPATH
      p.drawPath(false, true);
      return true;

    // --- text
    case 83: // EXTTEXTOUTA
    case 84: {
      // EXTTEXTOUTW: bounds, graphicsMode, exScale, eyScale, EMRTEXT
      const x = i32(36);
      const y = i32(40);
      const n = Math.min(r.u32(44), 65_536);
      const offString = r.u32(48);
      const options = r.u32(52);
      let textRect: [number, number, number, number] | undefined;
      let offDxAt = 56;
      if (!(options & 0x0100)) {
        // ETO_NO_RECT absent: a RECTL precedes offDx.
        textRect = rect(56);
        offDxAt = 72;
      }
      if (options & 0x0010) return true; // ETO_GLYPH_INDEX
      const offDx = r.u32(offDxAt);
      let chars: string[];
      if (type === 84) {
        const s = decodeUtf16(r.bytes(offString, n * 2));
        chars = Array.from(s);
      } else {
        chars = [decodeAnsi(r.bytes(offString, n), p.dc.font.charset)];
      }
      const pdy = (options & 0x2000) !== 0;
      let dx: number[] | undefined;
      let dy: number[] | undefined;
      if (type === 84 && offDx && r.has(offDx, n * 4 * (pdy ? 2 : 1))) {
        // One dx per UTF-16 unit; a surrogate pair advances by both.
        const s = decodeUtf16(r.bytes(offString, n * 2));
        dx = [];
        dy = pdy ? [] : undefined;
        let unit = 0;
        for (const ch of Array.from(s)) {
          let ax = 0;
          let ay = 0;
          for (let k = 0; k < ch.length; k++, unit++) {
            ax += r.i32(offDx + unit * 4 * (pdy ? 2 : 1));
            if (pdy) ay += r.i32(offDx + unit * 8 + 4);
          }
          dx.push(ax);
          dy?.push(ay);
        }
        if (dx.length !== chars.length) dx = dy = undefined;
      }
      p.text({ x, y, chars, dx, dy, options, rect: textRect });
      return true;
    }

    // --- bitmaps
    case 76: // BITBLT
    case 77: // STRETCHBLT
    case 114: // ALPHABLEND
    case 116: {
      // TRANSPARENTBLT — bounds, xDest, yDest, cxDest, cyDest, rop, xSrc, ySrc, xform, crBk,
      // usage, offBmi, cbBmi, offBits, cbBits, [cxSrc, cySrc]
      const [dx, dy, dw, dh] = rect(24);
      const rop = r.u32(40);
      const cbBmi = r.u32(88);
      if (type === 76 && cbBmi === 0) {
        p.patBlt(dx, dy, dw, dh, rop);
        return true;
      }
      if (r.u32(80) !== 0) return true; // DIB_PAL_COLORS
      const alpha = type === 114 && ((rop >>> 24) & 0xff) === 1;
      const img = dibAt(r, r.u32(84), cbBmi, r.u32(92), r.u32(96), limits.maxImagePixels, alpha);
      if (!img || !p.countImage(img.width * img.height)) return true;
      if (type === 114) applyConstantAlpha(img, (rop >>> 16) & 0xff);
      if (type === 116) keyOut(img, rop);
      const sw = type === 76 ? dw : i32(100);
      const sh = type === 76 ? dh : i32(104);
      p.blit({
        image: img,
        sx: i32(44),
        sy: i32(48),
        sw,
        sh,
        dx,
        dy,
        dw,
        dh,
        rop: type === 76 || type === 77 ? rop : 0x00cc0020,
      });
      return true;
    }
    case 81: {
      // STRETCHDIBITS: bounds, xDest, yDest, xSrc, ySrc, cxSrc, cySrc, offBmi, cbBmi,
      // offBits, cbBits, usage, rop, cxDest, cyDest
      if (r.u32(64) !== 0) return true;
      const img = dibAt(r, r.u32(48), r.u32(52), r.u32(56), r.u32(60), limits.maxImagePixels);
      if (!img || !p.countImage(img.width * img.height)) return true;
      const sh = i32(44);
      p.blit({
        image: img,
        sx: i32(32),
        sy: img.height - i32(36) - Math.abs(sh),
        sw: i32(40),
        sh,
        dx: i32(24),
        dy: i32(28),
        dw: i32(72),
        dh: i32(76),
        rop: r.u32(68),
      });
      return true;
    }
    case 80: {
      // SETDIBITSTODEVICE: bounds, xDest, yDest, xSrc, ySrc, cxSrc, cySrc, offBmi, cbBmi,
      // offBits, cbBits, usage, startScan, cScans
      if (r.u32(64) !== 0) return true;
      const img = dibAt(r, r.u32(48), r.u32(52), r.u32(56), r.u32(60), limits.maxImagePixels);
      if (!img || !p.countImage(img.width * img.height)) return true;
      const sw = i32(40);
      const sh = i32(44);
      p.blit({
        image: img,
        sx: i32(32),
        sy: img.height - i32(36) - Math.abs(sh),
        sw,
        sh,
        dx: i32(24),
        dy: i32(28),
        dw: sw,
        dh: sh,
        rop: 0x00cc0020,
      });
      return true;
    }
    default:
      return IGNORED.has(type);
  }
}

function dibAt(
  r: RecordView,
  offBmi: number,
  cbBmi: number,
  offBits: number,
  cbBits: number,
  maxPixels: number,
  premultipliedAlpha = false,
) {
  if (!cbBmi || !r.has(offBmi, cbBmi) || !r.has(offBits, cbBits)) return undefined;
  return decodeDib(r.bytes(offBmi, cbBmi), r.bytes(offBits, cbBits), { maxPixels, premultipliedAlpha });
}

function applyConstantAlpha(img: { data: Uint8ClampedArray }, alpha: number): void {
  if (alpha >= 255) return;
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = (img.data[i] * alpha) / 255;
}

/** TRANSPARENTBLT: pixels of the key colour (COLORREF) become transparent. */
function keyOut(img: { data: Uint8ClampedArray }, colorref: number): void {
  const kr = colorref & 0xff;
  const kg = (colorref >>> 8) & 0xff;
  const kb = (colorref >>> 16) & 0xff;
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] === kr && d[i + 1] === kg && d[i + 2] === kb) d[i + 3] = 0;
  }
}
