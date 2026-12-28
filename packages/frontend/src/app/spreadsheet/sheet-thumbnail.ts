import {
  getWorksheetEntries,
  initialize,
  MemStore,
  parseRef,
  type Spreadsheet,
} from "@wafflebase/sheets";
import type { Worksheet } from "@wafflebase/sheets";
import { yorkiePlain } from "@/app/board/rituals/yorkie-plain";
import {
  THUMBNAIL_ASPECT,
  THUMBNAIL_MAX_EDGE,
  captureFromContainer,
  frameContent,
  mountOffscreenHost,
  type FrameRect,
} from "@/lib/thumbnail-capture";
import { sheetFontsLoaded } from "./sheet-fonts";

/**
 * The worksheet a sheet thumbnail paints, and the last row and column it has
 * to show. `null` for a sheet with nothing in it.
 *
 * `worksheet` is usually a Yorkie proxy. It is unwrapped through `toJSON()`
 * (`yorkiePlain`) like every other proxy here, so the offscreen engine reads
 * a detached copy and can never touch CRDT state outside a `doc.update`.
 *
 * The freeze pane is dropped from the copy: it is scroll behaviour, and a
 * picture never scrolls, but the engine marks it with a thick grey band
 * across the whole grid — the heaviest line in the thumbnail, under every
 * header row.
 */
export function prepareSheetThumbnail(
  worksheet: unknown,
): { worksheet: Worksheet; lastRow: number; lastCol: number } | null {
  const snapshot = yorkiePlain<Worksheet>(worksheet);
  if (!snapshot) return null;
  const plain: Worksheet = { ...snapshot, frozenRows: 0, frozenCols: 0 };

  let lastRow = 0;
  let lastCol = 0;
  for (const [sref] of getWorksheetEntries(plain)) {
    const { r, c } = parseRef(sref);
    lastRow = Math.max(lastRow, r);
    lastCol = Math.max(lastCol, c);
  }
  for (const [sref, span] of Object.entries(plain.merges ?? {})) {
    const { r, c } = parseRef(sref);
    lastRow = Math.max(lastRow, r + span.rs - 1);
    lastCol = Math.max(lastCol, c + span.cs - 1);
  }
  if (lastRow === 0 || lastCol === 0) return null;
  return { worksheet: plain, lastRow, lastCol };
}

const withTimeout = (promise: Promise<unknown>, timeoutMs = 3000) =>
  Promise.race([
    promise,
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ]);

/**
 * Resolve `true` at the engine's next completed render, or `false` after
 * `timeoutMs` without one.
 *
 * The engine's `render()` only schedules a frame, and the paint behind it is
 * async, so neither a synchronous call nor a fixed number of animation frames
 * says the grid is on the canvas; capturing early yields a blank picture. Its
 * own "render finished" signal does: `onSelectionChange` fires after every
 * completed render. `subscribe` must be called after anything that notifies
 * synchronously (a selection move), so the first notification seen here is a
 * paint.
 *
 * Frames are not delivered to a hidden tab, so a capture started there times
 * out; the caller then publishes without a picture rather than with a blank
 * one, and unmounts the engine — whose document-level listeners are live for
 * as long as it is mounted.
 */
export function waitForRender(
  subscribe: (onRendered: () => void) => () => void,
  timeoutMs = 3000,
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (rendered: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe();
      resolve(rendered);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    const unsubscribe = subscribe(() => finish(true));
  });
}

/**
 * The largest grid a sheet thumbnail shows, in CSS pixels at 100% zoom: the
 * card's 16:10 at 1.25× the encoder's longest edge, so a template's full
 * width (thirteen columns at their seeded widths) stays in the picture,
 * downscaled to 0.8 — still legible. Past it a used range is cropped to its
 * top-left, where a sheet's headers and first rows are.
 */
const SHEET_THUMBNAIL_MAX = {
  width: (THUMBNAIL_MAX_EDGE * 5) / 4,
  height: (THUMBNAIL_MAX_EDGE * 5) / 4 / THUMBNAIL_ASPECT,
};

/**
 * The smallest: 480 × 300, about four columns by twelve rows. A three-cell
 * sheet framed to its own extent would be enlarged into a few giant cells;
 * this caps the enlargement at 1280 / 480, with a little empty grid around
 * it.
 */
const SHEET_THUMBNAIL_MIN = {
  width: (THUMBNAIL_MAX_EDGE * 3) / 8,
  height: (THUMBNAIL_MAX_EDGE * 3) / 8 / THUMBNAIL_ASPECT,
};

/**
 * How far a tall, narrow used range's width may grow to reach the card's
 * aspect: at most double, so at most half a card is columns nobody filled
 * in. A range taller than that (three columns down two hundred rows) is
 * cropped from the bottom instead, the way the maximum crops a large one.
 * Width is never cropped below the used range: a wide, short sheet keeps
 * every column — its rightmost are often the point (a status, a summary
 * block) — and takes empty rows below to reach the aspect.
 */
const SHEET_THUMBNAIL_MAX_GROWTH = 2;

/** The grid's zoom range (`MinZoom`/`MaxZoom` in `@wafflebase/sheets`). */
const SHEET_MAX_ZOOM = 2;

/**
 * Ceiling on the device-pixel ratio `captureFromContainer` composites at
 * (its `MAX_CAPTURE_DPR`): the bitmap is `frame × zoom × this` pixels.
 */
const CAPTURE_MAX_DPR = 2;

/**
 * Where a sheet thumbnail looks and how far it zooms in. Pure.
 *
 * `extent` is the used range's far corner in CSS pixels at 100% zoom,
 * headers included. The returned `frame` is in the same 100% space: the used
 * range (a tall one cropped from the bottom, `SHEET_THUMBNAIL_MAX_GROWTH`),
 * grown to the card's aspect with empty rows or columns, and held between the
 * minimum and maximum. `zoom` is the grid
 * zoom that paints that frame at the encoder's full 1280 px on a display of
 * `devicePixelRatio`, so a small sheet fills its card with sharp, larger cells
 * rather than sitting in the corner of a screenful of empty grid. Never below
 * 1 — a frame wider than the output is downscaled by the encoder, as before
 * — and never past the grid's own 200%, which on a 1× display leaves a small
 * frame's picture under 1280 px rather than upscaled — nor past what the
 * offscreen host (`SHEET_THUMBNAIL_MAX`) can hold.
 */
export function sheetThumbnailFrame(
  extent: { width: number; height: number },
  devicePixelRatio: number,
): { frame: FrameRect; zoom: number } {
  const { width } = extent;
  const height = Math.min(
    extent.height,
    Math.max(
      (width / THUMBNAIL_ASPECT) * SHEET_THUMBNAIL_MAX_GROWTH,
      SHEET_THUMBNAIL_MIN.height,
    ),
  );
  const frame = frameContent(
    { x: 0, y: 0, width, height },
    {
      anchor: "start",
      aspect: THUMBNAIL_ASPECT,
      minWidth: SHEET_THUMBNAIL_MIN.width,
      minHeight: SHEET_THUMBNAIL_MIN.height,
      maxWidth: SHEET_THUMBNAIL_MAX.width,
      maxHeight: SHEET_THUMBNAIL_MAX.height,
    },
  );
  const dpr = Math.min(devicePixelRatio || 1, CAPTURE_MAX_DPR);
  // The offscreen host is a fixed SHEET_THUMBNAIL_MAX, and the grid canvas
  // paints only its viewport: a zoomed frame larger than the host would come
  // out with its right columns and bottom rows blank. Below 1× (a zoomed-out
  // browser) the DPR term alone could ask for that, so the host caps it too.
  // At 1× and above it never binds: the DPR term is then ≤ 1280 / width.
  const hostZoom = Math.min(
    SHEET_THUMBNAIL_MAX.width / frame.width,
    SHEET_THUMBNAIL_MAX.height / frame.height,
  );
  const zoom = Math.min(
    SHEET_MAX_ZOOM,
    hostZoom,
    Math.max(1, THUMBNAIL_MAX_EDGE / (frame.width * dpr)),
  );
  return { frame, zoom };
}

/**
 * Paint `worksheet`'s used range — every stored cell and merge, plus one
 * empty row and column so the data does not end at the picture's edge — in
 * the light theme, framed to the gallery card and zoomed to fill it
 * (`sheetThumbnailFrame`), and return the composite.
 * `null` for a sheet with nothing in it.
 *
 * The engine is the editor's own (`initialize`) over a `MemStore` copy, the
 * mount the revision preview uses, so the pixels are the grid's real ones; it
 * is read-only and never touches the live document or its presence.
 */
export async function renderSheetThumbnail(
  worksheet: Worksheet,
): Promise<HTMLCanvasElement | null> {
  const prepared = prepareSheetThumbnail(worksheet);
  if (!prepared) return null;
  const { worksheet: plain, lastRow, lastCol } = prepared;

  const { host, dispose } = mountOffscreenHost(
    SHEET_THUMBNAIL_MAX.width,
    SHEET_THUMBNAIL_MAX.height,
  );
  let sheet: Spreadsheet | undefined;
  try {
    const store = new MemStore();
    store.load(plain);
    sheet = await initialize(host, {
      theme: "light",
      store,
      readOnly: true,
      hideFormulaBar: true,
      hideAutofillHandle: true,
    });
    // The far corner of the padding cell, in the grid canvas's coordinates —
    // which, with the formula bar hidden, are the host's. Measured before the
    // zoom, so the frame is chosen in 100% space; every length the grid
    // paints (headers too) scales with its zoom, so the frame scales with it.
    const end = sheet.getCellRect({ r: lastRow + 1, c: lastCol + 1 });
    const { frame, zoom } = sheetThumbnailFrame(
      { width: end.left + end.width, height: end.top + end.height },
      window.devicePixelRatio,
    );
    sheet.setZoom(zoom);
    // A fresh engine puts its active cell on A1, which lights the A and 1
    // headers in butter — a selection nobody made, in every card. Parking it
    // far past the frame leaves no header lit inside the picture.
    // `selectStart` repaints without scrolling to the cell.
    sheet.selectStart({ r: lastRow + 1000, c: lastCol + 1000 });
    const engine = sheet;
    const paint = () => {
      const rendered = waitForRender((onRendered) => engine.onSelectionChange(onRendered));
      engine.render();
      return rendered;
    };
    let rendered = await paint();
    // Painting is what asks for a font, first its stylesheet and then the
    // face: a picture taken before both would keep the fallback for good.
    // The first round may only have brought the code that knows the fonts.
    for (let i = 0; i < 2 && rendered && (await sheetFontsLoaded()); i++) {
      rendered = await paint();
      await withTimeout(Promise.resolve(document.fonts?.ready));
      rendered &&= await paint();
    }
    // No completed paint (a hidden tab gets no frames): publish without a
    // picture rather than with a blank one.
    if (!rendered) return null;
    // The grid paints every pixel it owns; the fill only shows where the
    // frame runs past it, and there it is the light grid's own cell colour
    // (`LightTheme.cellBGColor`, which the engine does not export).
    return captureFromContainer(host, {
      frame: {
        x: 0,
        y: 0,
        width: frame.width * zoom,
        height: frame.height * zoom,
      },
      background: "#ffffff",
    });
  } finally {
    sheet?.cleanup();
    dispose();
  }
}
