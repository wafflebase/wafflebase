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
} from "@/lib/thumbnail-capture";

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
 * card's 16:10 at the encoder's own longest edge. Past it the cells would be
 * downscaled below legibility, so a larger used range is cropped to its
 * top-left — where a sheet's headers and first rows are — instead.
 */
const SHEET_THUMBNAIL_MAX = {
  width: THUMBNAIL_MAX_EDGE,
  height: THUMBNAIL_MAX_EDGE / THUMBNAIL_ASPECT,
};

/**
 * The smallest: half of that. A three-cell sheet framed to its own extent
 * would be enlarged into a few giant cells; this keeps it at the scale every
 * other card shows its grid at, with empty grid around it.
 */
const SHEET_THUMBNAIL_MIN = {
  width: SHEET_THUMBNAIL_MAX.width / 2,
  height: SHEET_THUMBNAIL_MAX.height / 2,
};

/**
 * Paint `worksheet`'s used range — every stored cell and merge, plus one
 * empty row and column so the data does not end at the picture's edge — in
 * the light theme, framed to the gallery card, and return the composite.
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
    // A fresh engine puts its active cell on A1, which lights the A and 1
    // headers in butter — a selection nobody made, in every card. Parking it
    // far past the frame leaves no header lit inside the picture.
    // `selectStart` repaints without scrolling to the cell.
    sheet.selectStart({ r: lastRow + 1000, c: lastCol + 1000 });
    const engine = sheet;
    const rendered = waitForRender((onRendered) => engine.onSelectionChange(onRendered));
    engine.render();
    // No completed paint (a hidden tab gets no frames): publish without a
    // picture rather than with a blank one.
    if (!(await rendered)) return null;
    // The far corner of the padding cell, in the grid canvas's coordinates —
    // which, with the formula bar hidden, are the host's.
    const end = sheet.getCellRect({ r: lastRow + 1, c: lastCol + 1 });
    const frame = frameContent(
      { x: 0, y: 0, width: end.left + end.width, height: end.top + end.height },
      {
        anchor: "start",
        aspect: THUMBNAIL_ASPECT,
        minWidth: SHEET_THUMBNAIL_MIN.width,
        minHeight: SHEET_THUMBNAIL_MIN.height,
        maxWidth: SHEET_THUMBNAIL_MAX.width,
        maxHeight: SHEET_THUMBNAIL_MAX.height,
      },
    );
    // The grid paints every pixel it owns; the fill only shows where the
    // frame runs past it, and there it is the light grid's own cell colour
    // (`LightTheme.cellBGColor`, which the engine does not export).
    return captureFromContainer(host, { frame, background: "#ffffff" });
  } finally {
    sheet?.cleanup();
    dispose();
  }
}
