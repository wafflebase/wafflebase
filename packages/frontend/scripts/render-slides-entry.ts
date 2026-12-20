/**
 * Browser half of `render-slides.mjs` and `render-thumbnails.mjs`.
 *
 * `__renderSlide` exposes the editor's own offscreen slide renderer
 * (`renderSlideCanvas`, the call the left rail and the template thumbnail
 * make) through the same settle-until-images-load capture
 * `wafflebase slides render` uses.
 *
 * `__renderThumbnail` produces a template gallery thumbnail from a seed's
 * content with the very functions the mounted editors register as their
 * thumbnail source, encoded by the same `encodeThumbnail` the Share dialog
 * uses — so an offline card is the 1280 px WebP a publish from the editor
 * would have uploaded.
 *
 * Unlike a publish from the editor, nothing here has warmed the asset cache,
 * so a deck thumbnail goes through the same bounded settle as `__renderSlide`
 * (repaint until no image is loading) and waits for web fonts too. A deck
 * whose assets have not arrived by the deadline is a failed render, never a
 * card with a hole in it that the manifest would then record as current.
 */
import type { FormDefinition } from "@wafflebase/core/forms";
import {
  createWorksheet,
  parseRef,
  replaceWorksheetCells,
  type Cell,
  type Ref,
  type Worksheet,
} from "@wafflebase/sheets";
import type { SlidesDocument } from "@wafflebase/slides";
import type { YorkieBoardRoot } from "../src/types/board-document";
import { boardRootToSlidesDocument } from "../src/components/history/snapshot-adapters";
import { renderSheetThumbnail } from "../src/app/spreadsheet/sheet-thumbnail";
import { renderBoardThumbnail } from "../src/app/board/board-thumbnail";
import { createSlideRenderHook } from "../src/app/slides/slide-render-hook";
import { renderDeckThumbnail } from "../src/app/slides/slides-thumbnail";
import {
  NOTE_THUMBNAIL_THEMES,
  renderNoteThumbnail,
} from "../src/app/notes/notes-thumbnail";
import {
  loadFormThumbnailFonts,
  renderFormThumbnail,
} from "../src/app/forms/form-thumbnail";
import { encodeThumbnail } from "../src/lib/thumbnail-capture";

/** A seed's content, as `pnpm backend template:dump` writes it. */
type SeedContent =
  | { kind: "slides"; document: SlidesDocument }
  | { kind: "note"; document: { content: string } }
  | { kind: "form"; definition: FormDefinition }
  | { kind: "sheet"; tabName: string; cells: Record<string, Cell>; frozenRows?: number }
  | { kind: "board"; root: Partial<YorkieBoardRoot> }
  | { kind: string };

type ThumbnailResult =
  | { ok: true; dataUrl: string; mimeType: string }
  | { ok: false; unsupported: boolean; reason: string };

declare global {
  interface Window {
    __renderSlide?: (doc: SlidesDocument, index: number) => Promise<string | null>;
    __renderThumbnail?: (content: SeedContent) => Promise<ThumbnailResult>;
  }
}

window.__renderSlide = (doc, index) => createSlideRenderHook(() => doc).render(index);

/**
 * `renderDeckThumbnail`, settled: the slide-render hook's repaint-until-no-
 * image-is-pending loop (it answers `null` past its deadline, or for a
 * tainted canvas), plus web fonts. A font the paint asks for loads
 * asynchronously and repaints nothing, so once fonts are ready the deck is
 * painted again; still loading after a second pass is a failure.
 */
async function settledDeckThumbnail(
  doc: SlidesDocument,
): Promise<HTMLCanvasElement | string> {
  let painted: HTMLCanvasElement | null = null;
  const hook = createSlideRenderHook(() => doc, {
    render: async (d) => (painted = await renderDeckThumbnail(d)),
  });
  for (let pass = 0; pass < 2; pass++) {
    await document.fonts.ready;
    if ((await hook.render(0)) === null) {
      return painted
        ? "an image did not finish loading in time, or the canvas is tainted"
        : "nothing to render";
    }
    if (document.fonts.status === "loaded" && painted) return painted;
  }
  return "a web font did not finish loading";
}

/**
 * The worksheet a sheet seed becomes, built the way the backend's seed
 * writer (`seed-templates.ts` `applyContent`) builds it: the canonical empty
 * worksheet, the seed's frozen rows, and its A1-keyed cells written through
 * `replaceWorksheetCells`. The tab name is chrome the thumbnail never shows.
 */
function seedWorksheet(content: {
  cells: Record<string, Cell>;
  frozenRows?: number;
}): Worksheet {
  const worksheet = createWorksheet({ frozenRows: content.frozenRows ?? 0 });
  replaceWorksheetCells(
    worksheet,
    Object.entries(content.cells).map(
      ([ref, cell]): [Ref, Cell] => [parseRef(ref), cell],
    ),
  );
  return worksheet;
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

window.__renderThumbnail = async (content) => {
  let canvas: HTMLCanvasElement | null;
  if (content.kind === "slides" && "document" in content) {
    const settled = await settledDeckThumbnail(
      content.document as SlidesDocument,
    );
    if (typeof settled === "string") {
      return { ok: false, unsupported: false, reason: settled };
    }
    canvas = settled;
  } else if (content.kind === "note" && "document" in content) {
    // The light card, as `notes-view.tsx` registers it.
    canvas = renderNoteThumbnail(
      (content.document as { content: string }).content,
      NOTE_THUMBNAIL_THEMES.light,
    );
  } else if (content.kind === "form" && "definition" in content) {
    // The same drawing the form builder registers as its source, in the
    // bundled faces the respondent page uses, never the machine's own.
    const definition = content.definition as FormDefinition;
    try {
      await loadFormThumbnailFonts(definition);
    } catch {
      return { ok: false, unsupported: false, reason: "a web font did not finish loading" };
    }
    canvas = renderFormThumbnail(definition);
  } else if (content.kind === "sheet" && "cells" in content) {
    // The offscreen read-only engine the spreadsheet registers as its source;
    // it resolves only after a completed paint, so the grid is on the canvas.
    canvas = await renderSheetThumbnail(
      seedWorksheet(content as { cells: Record<string, Cell>; frozenRows?: number }),
    );
  } else if (content.kind === "board" && "root" in content) {
    // The stored root, read as `YorkieBoardStore.read()` reads it, through the
    // export path the board registers as its source — which loads the deck's
    // fonts and fetches its images before rasterizing.
    canvas = await renderBoardThumbnail(
      boardRootToSlidesDocument(
        (content as { root: Partial<YorkieBoardRoot> }).root,
      ),
    );
  } else {
    return {
      ok: false,
      unsupported: true,
      reason: `no model-driven thumbnail renderer for "${content.kind}" yet`,
    };
  }
  if (!canvas) return { ok: false, unsupported: false, reason: "nothing to render" };
  const blob = await encodeThumbnail(canvas);
  if (!blob) {
    return { ok: false, unsupported: false, reason: "the canvas could not be encoded" };
  }
  return { ok: true, dataUrl: await readAsDataUrl(blob), mimeType: blob.type };
};
