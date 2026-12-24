import type { Picture } from './bitmap';
import { decodeBitmap16, decodeDib, decodeDibPicture, dibHeaderSize } from './dib';
import { brushOf, cropPicture, MAX_RECORDS, type Drawing } from './emf';
import { colorOf, decodeAnsi, Gdi, twoColors, type Brush, type GdiObject, type Point, type Rect } from './gdi';

export const PLACEABLE_KEY = 0x9ac6cdd7;
/** Longest side of a drawing that does not state its size. */
const DEFAULT_SIDE = 1000;

/** Records that only tune what we do not do: palettes, mappers, stretch modes, layout. */
const SILENT = new Set([0x35, 0x37, 0x105, 0x107, 0x139, 0x231, 0x234, 0x626]);

/**
 * Play a Windows metafile ([MS-WMF]) into an SVG. The window it draws in fills
 * the picture; `undefined` when it names none or draws nothing we can.
 */
export async function playWmf(file: Uint8Array): Promise<Drawing | undefined> {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const placeable = view.getUint32(0, true) === PLACEABLE_KEY;
  const start = placeable ? 22 : 0;
  const records: { type: number; data: DataView }[] = [];
  let cut = false;
  for (let at = start + view.getUint16(start + 2, true) * 2; at + 6 <= file.length; ) {
    const size = view.getUint32(at, true) * 2;
    const type = view.getUint16(at + 4, true);
    if (type === 0 || size < 6 || at + size > file.length) break;
    if (records.length >= MAX_RECORDS) {
      cut = true;
      break;
    }
    records.push({ type, data: new DataView(file.buffer, file.byteOffset + at + 6, size - 6) });
    at += size;
  }

  // Values stand in reverse order, so y comes first.
  const first = (type: number): Point | undefined => {
    const data = records.find((r) => r.type === type && r.data.byteLength >= 4)?.data;
    return data && [data.getInt16(2, true), data.getInt16(0, true)];
  };
  let windowOrg = first(0x20b) ?? [0, 0];
  let windowExt = first(0x20c);
  let scale: number | undefined;
  if (placeable) {
    const [l, t, r, b] = [6, 8, 10, 12].map((at) => view.getInt16(at, true));
    if (l !== r && t !== b) [windowOrg, windowExt] = [[l, t], [r - l, b - t]];
    scale = 96 / (view.getUint16(14, true) || 1440);
  }
  if (!windowExt?.[0] || !windowExt[1]) return undefined;
  const [w, h] = windowExt.map(Math.abs);
  scale ??= DEFAULT_SIDE / Math.max(w, h);

  const box = { l: 0, t: 0, r: w * scale, b: h * scale };
  const gdi = new Gdi(box, [96 / 25.4, 96 / 25.4]);
  gdi.set({ mapMode: 8, windowOrg, windowExt, viewportExt: [box.r, box.b] });
  if (cut) gdi.unsupported++;
  for (const { type, data } of records) {
    if (gdi.full) break; // counted when it became so
    try {
      play(gdi, type, data);
    } catch {
      gdi.unsupported++;
    }
  }
  const svg = await gdi.finish();
  return svg ? { svg, unsupported: gdi.unsupported } : undefined;
}

function play(gdi: Gdi, type: number, data: DataView): void {
  const i16 = (at: number): number => data.getInt16(at, true);
  const u16 = (at: number): number => data.getUint16(at, true);
  const u32 = (at: number): number => data.getUint32(at, true);
  /** A point stored y first. */
  const point = (at: number): Point => [i16(at + 2), i16(at)];
  /** A rectangle stored bottom, right, top, left. */
  const rect = (at: number): Rect => ({ b: i16(at), r: i16(at + 2), t: i16(at + 4), l: i16(at + 6) });
  const bytes = (at: number, length = data.byteLength - at): Uint8Array =>
    new Uint8Array(data.buffer, data.byteOffset + at, Math.min(length, data.byteLength - at));
  const points = (at: number, count: number): Point[] => {
    if (at + count * 4 > data.byteLength) throw new RangeError('outside the record');
    return Array.from({ length: count }, (_, i) => [i16(at + i * 4), i16(at + i * 4 + 2)] as const);
  };
  const dib = (at: number): Picture => {
    const packed = bytes(at);
    return decodeDibPicture(packed, packed.subarray(dibHeaderSize(packed)), gdi.budget);
  };
  /** A bitmap of the device, of whose two colors one is the text's. */
  const bitmap16 = (at: number, skip = 10): { bitmap: ReturnType<typeof decodeBitmap16>; mono: boolean } => ({
    bitmap: decodeBitmap16(new DataView(data.buffer, data.byteOffset + at, 10), bytes(at + skip), gdi.budget),
    mono: data.getUint8(at + 9) === 1,
  });
  const drawBitmap16 = (at: number, xSrc: number, ySrc: number, sw: number, sh: number, x: number, y: number, w: number, h: number): void => {
    const { bitmap, mono } = bitmap16(at);
    const { textColor, backColor } = gdi.get();
    const colored = mono ? twoColors(bitmap, textColor, backColor) : bitmap;
    gdi.drawBitmap(cropPicture(colored, xSrc, ySrc, sw, sh, false), x, y, w, h, u32(0));
  };
  const region = (index: number): Rect[] => {
    const object = gdi.object(index);
    return object?.type === 'region' ? object.rects : [];
  };
  const brush = (index: number): Brush | undefined => {
    const object = gdi.object(index);
    return object?.type === 'brush' ? object : undefined;
  };
  const add = (read: () => GdiObject): void => {
    // It takes an index even when we cannot read it, or later ones would shift.
    let object: GdiObject = { type: 'other' };
    try {
      object = read();
    } catch {
      gdi.unsupported++;
    }
    gdi.add(object);
  };
  const pattern = (rop: number, x: number, y: number, w: number, h: number): void =>
    gdi.pattern(rop, { l: x, t: y, r: x + w, b: y + h });
  const dc = gdi.get();

  switch (type) {
    case 0x1e: return gdi.save();
    case 0x127: return gdi.restore(i16(0));
    case 0x102: return gdi.set({ opaque: u16(0) === 2 });
    case 0x103: return; // the window always fills the picture
    case 0x104: return gdi.set({ rop: u16(0) });
    case 0x106: return gdi.set({ evenOdd: u16(0) !== 2 });
    case 0x12e: return gdi.set({ textAlign: u16(0) });
    case 0x201: return gdi.set({ backColor: colorOf(u32(0)) });
    case 0x209: return gdi.set({ textColor: colorOf(u32(0)) });
    case 0x20b: return gdi.set({ windowOrg: point(0) });
    case 0x20c: return gdi.set({ windowExt: point(0) });
    case 0x20f: {
      const [x, y] = point(0);
      return gdi.set({ windowOrg: [dc.windowOrg[0] + x, dc.windowOrg[1] + y] });
    }
    case 0x410: {
      const [yd, yn, xd, xn] = [0, 2, 4, 6].map(i16);
      if (!xd || !yd) return;
      return gdi.set({ windowExt: [(dc.windowExt[0] * xn) / xd, (dc.windowExt[1] * yn) / yd] });
    }
    case 0x213: return gdi.polylineTo([point(0)]);
    case 0x214: return gdi.moveTo(point(0));
    case 0x220: return gdi.offsetClip(point(0));
    case 0x415: return gdi.excludeRect(rect(0));
    case 0x416: return gdi.clipToRects([rect(0)], 1);

    case 0x12d: return gdi.select(u16(0));
    case 0x1f0: return gdi.remove(u16(0));
    case 0x2fa: return add(() => ({ type: 'pen', style: u16(0), width: i16(2), color: colorOf(u32(6)) }));
    case 0x2fc: return add(() => brushOf(u16(0), colorOf(u32(2)), u16(6)));
    case 0x2fb:
      return add(() => {
        const charset = data.getUint8(13);
        return {
          type: 'font',
          font: {
            height: i16(0),
            escapement: i16(4),
            weight: i16(8),
            italic: data.getUint8(10) !== 0,
            underline: data.getUint8(11) !== 0,
            strikeOut: data.getUint8(12) !== 0,
            charset,
            face: decodeAnsi(bytes(18, 32), charset).text.split('\0')[0],
          },
        };
      });
    case 0x142:
      return add(() => {
        const packed = bytes(4);
        return { type: 'brush', bitmap: decodeDib(packed, packed.subarray(dibHeaderSize(packed)), gdi.budget) };
      });
    case 0xf7: return gdi.add({ type: 'other' });
    // A Bitmap16, 22 bytes of no use, and its pixels.
    case 0x1f9: return add(() => ({ type: 'brush', ...bitmap16(0, 32) }));
    case 0x6ff: return add(() => ({ type: 'region', rects: readRegion(data) }));

    case 0x12b: return gdi.fillRects(region(u16(0)));
    case 0x12a: return gdi.invertRects(region(u16(0)));
    case 0x228: {
      const own = dc.brush;
      gdi.set({ brush: brush(u16(2)) ?? own });
      gdi.fillRects(region(u16(0)));
      return gdi.set({ brush: own });
    }
    case 0x429: {
      const frame = brush(u16(2));
      if (frame) gdi.frameRects(region(u16(0)), frame, i16(6), i16(4));
      return;
    }

    case 0x108: return gdi.set({ charExtra: i16(0) });
    case 0x20a: return gdi.set({ wordExtra: u16(0) ? i16(2) / u16(0) : 0 });
    case 0x149: // SETLAYOUT: the only one that matters mirrors the page
      if (u16(0) & 1) gdi.unsupported++;
      return;
    case 0x41f: {
      const [x, y] = point(4);
      return gdi.fillRects([{ l: x, t: y, r: x + 1, b: y + 1 }], colorOf(u32(0)));
    }

    case 0x324: return gdi.polygons([points(2, u16(0))]);
    case 0x325: return gdi.polyline(points(2, u16(0)));
    case 0x538: {
      const count = u16(0);
      if (2 + count * 2 > data.byteLength) throw new RangeError('outside the record');
      let at = 2 + count * 2;
      return gdi.polygons(
        Array.from({ length: count }, (_, i) => {
          const figure = points(at, u16(2 + i * 2));
          at += figure.length * 4;
          return figure;
        }),
      );
    }
    case 0x418: return gdi.ellipse(rect(0));
    case 0x41b: return gdi.rect(rect(0));
    case 0x61c: return gdi.roundRect(rect(4), i16(2), i16(0));
    case 0x817: return gdi.arc(rect(8), point(4), point(0), 'arc');
    case 0x81a: return gdi.arc(rect(8), point(4), point(0), 'pie');
    case 0x830: return gdi.arc(rect(8), point(4), point(0), 'chord');

    case 0x521: {
      const length = u16(0);
      const { text } = decodeAnsi(bytes(2, length), dc.font.charset);
      return gdi.text(text, point(2 + length + (length & 1)), undefined);
    }
    case 0xa32: {
      const [length, options] = [u16(4), u16(6)];
      let at = 8;
      let box: Rect | undefined;
      if (options & 6) {
        const [l, t, r, b] = [8, 10, 12, 14].map(i16);
        if (options & 2) gdi.fillRects([{ l, t, r, b }], dc.backColor);
        if (options & 4) box = { l, t, r, b };
        at = 16;
      }
      if (!length) return;
      if (options & 0x10) break; // glyph numbers, not characters
      const { text, sizes } = decodeAnsi(bytes(at, length), dc.font.charset);
      at += length + (length & 1);
      let advances: number[] | undefined;
      if (at + length * 2 <= data.byteLength) {
        advances = sizes.map((size) => {
          let sum = 0;
          for (let i = 0; i < size && at + 2 <= data.byteLength; i++, at += 2) sum += i16(at);
          return sum;
        });
      }
      return gdi.text(text, point(0), advances, { rtl: (options & 0x80) !== 0, box });
    }

    case 0x61d: return pattern(u32(0), i16(10), i16(8), i16(6), i16(4));
    case 0x940: {
      if (data.byteLength < 18 + 12) return pattern(u32(0), i16(16), i16(14), i16(12), i16(10));
      const [ySrc, xSrc, h, w, y, x] = [4, 6, 8, 10, 12, 14].map(i16);
      return gdi.drawBitmap(cropPicture(dib(16), xSrc, ySrc, w, h, false), x, y, w, h, u32(0));
    }
    case 0xb41: {
      if (data.byteLength < 22 + 12) return pattern(u32(0), i16(20), i16(18), i16(16), i16(14));
      const [sh, sw, ySrc, xSrc, h, w, y, x] = [4, 6, 8, 10, 12, 14, 16, 18].map(i16);
      return gdi.drawBitmap(cropPicture(dib(20), xSrc, ySrc, sw, sh, false), x, y, w, h, u32(0));
    }
    case 0xf43: {
      const [sh, sw, ySrc, xSrc, h, w, y, x] = [6, 8, 10, 12, 14, 16, 18, 20].map(i16);
      return gdi.drawBitmap(cropPicture(dib(22), xSrc, ySrc, sw, sh, true), x, y, w, h, u32(0));
    }
    case 0xd33: {
      const [ySrc, xSrc, h, w, y, x] = [6, 8, 10, 12, 14, 16].map(i16);
      return gdi.drawBitmap(cropPicture(dib(18), xSrc, ySrc, w, h, true), x, y, w, h);
    }
    // The same with a bitmap of the device.
    case 0x922: {
      if (data.byteLength < 16 + 10) return pattern(u32(0), i16(16), i16(14), i16(12), i16(10));
      const [ySrc, xSrc, h, w, y, x] = [4, 6, 8, 10, 12, 14].map(i16);
      return drawBitmap16(16, xSrc, ySrc, w, h, x, y, w, h);
    }
    case 0xb23: {
      if (data.byteLength < 20 + 10) return pattern(u32(0), i16(20), i16(18), i16(16), i16(14));
      const [sh, sw, ySrc, xSrc, h, w, y, x] = [4, 6, 8, 10, 12, 14, 16, 18].map(i16);
      return drawBitmap16(20, xSrc, ySrc, sw, sh, x, y, w, h);
    }
  }
  if (!SILENT.has(type)) gdi.unsupported++;
}

/** A Region (2.2.1.5): its bounds, and scans of pairs of ends between two heights. */
function readRegion(data: DataView): Rect[] {
  const i16 = (at: number): number => data.getInt16(at, true);
  const rects: Rect[] = [];
  let at = 22;
  for (let scans = data.getUint16(10, true); scans > 0; scans--) {
    const count = data.getUint16(at, true);
    const [t, b] = [i16(at + 2), i16(at + 4)];
    for (let k = 0; k + 1 < count; k += 2) rects.push({ l: i16(at + 6 + k * 2), t, r: i16(at + 8 + k * 2), b });
    at += 8 + count * 2;
  }
  return rects;
}
