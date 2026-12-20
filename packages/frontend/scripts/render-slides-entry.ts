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
import type { SlidesDocument } from "@wafflebase/slides";
import {
  seedThumbnailSource,
  type SeedContent,
} from "../src/app/templates/seed-thumbnail-source";
import { renderSheetThumbnail } from "../src/app/spreadsheet/sheet-thumbnail";
import { renderBoardThumbnail } from "../src/app/board/board-thumbnail";
import { renderDocThumbnail } from "../src/app/docs/docs-thumbnail";
import { createSlideRenderHook } from "../src/app/slides/slide-render-hook";
import { renderDeckThumbnail } from "../src/app/slides/slides-thumbnail";
import { loadDeckFonts } from "../src/app/slides/pdf-actions";
import {
  NOTE_THUMBNAIL_THEMES,
  renderNoteThumbnail,
} from "../src/app/notes/notes-thumbnail";
import {
  loadFormThumbnailFonts,
  renderFormThumbnail,
} from "../src/app/forms/form-thumbnail";
import { encodeThumbnail } from "../src/lib/thumbnail-capture";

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
  // The deck's own families (theme Inter, Manrope, …) as the PDF export and
  // the board thumbnail load them: the canvas paint alone never requests a
  // web font, so without this every deck card painted in the fallback sans.
  await loadDeckFonts(doc);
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

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

window.__renderThumbnail = async (content) => {
  const source = seedThumbnailSource(content);
  let canvas: HTMLCanvasElement | null;
  switch (source.kind) {
    case "slides": {
      const settled = await settledDeckThumbnail(source.document);
      if (typeof settled === "string") {
        return { ok: false, unsupported: false, reason: settled };
      }
      canvas = settled;
      break;
    }
    case "note":
      // The light card, as `notes-view.tsx` registers it.
      canvas = renderNoteThumbnail(source.content, NOTE_THUMBNAIL_THEMES.light);
      break;
    case "form":
      // The same drawing the form builder registers as its source, in the
      // bundled faces the respondent page uses, never the machine's own.
      try {
        await loadFormThumbnailFonts(source.definition);
      } catch {
        return { ok: false, unsupported: false, reason: "a web font did not finish loading" };
      }
      canvas = renderFormThumbnail(source.definition);
      break;
    case "sheet":
      // The offscreen read-only engine the spreadsheet registers as its
      // source; it resolves only after a completed paint, so the grid is on
      // the canvas.
      canvas = await renderSheetThumbnail(source.worksheet);
      break;
    case "board":
      // The export path the board registers as its source — which loads the
      // deck's fonts and fetches its images before rasterizing.
      canvas = await renderBoardThumbnail(source.document);
      break;
    case "doc":
      // The docs editor itself, mounted read-only offscreen, captured the way
      // its registered source captures the live one.
      canvas = await renderDocThumbnail(source.document);
      break;
    case "unsupported":
      return { ok: false, unsupported: true, reason: source.reason };
  }
  if (!canvas) return { ok: false, unsupported: false, reason: "nothing to render" };
  const blob = await encodeThumbnail(canvas);
  if (!blob) {
    return { ok: false, unsupported: false, reason: "the canvas could not be encoded" };
  }
  return { ok: true, dataUrl: await readAsDataUrl(blob), mimeType: blob.type };
};
