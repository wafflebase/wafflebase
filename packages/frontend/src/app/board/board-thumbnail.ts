import {
  rasterizeSlideRegion,
  regionRasterSize,
  type SlidesDocument,
} from "@wafflebase/slides";
import { BOARD_PLANE_BACKGROUND } from "./board-plane";
import { paintSections, TITLE_FONT_PX } from "./board-section-paint";
import {
  THUMBNAIL_ASPECT,
  THUMBNAIL_MAX_EDGE,
  canvasFromImageBytes,
  frameContent,
} from "@/lib/thumbnail-capture";

/**
 * Share of the content's longer side kept as plane around it in a board
 * thumbnail, on top of the export's own fixed pad: enough that the outermost
 * sticky does not touch the card's edge, not so much that a small board
 * shrinks to a cluster in the middle of a grey card.
 */
const BOARD_THUMBNAIL_PAD_RATIO = 0.04;

/**
 * Section title size in a board thumbnail, in output pixels. The pill is
 * screen-sized chrome (12 px at any zoom), so painted at world scale and then
 * downscaled with the rest of a large board it came out a few pixels tall —
 * a coloured speck where the section's name should be. Sized for the output
 * instead, it reads as the section's label.
 */
const BOARD_THUMBNAIL_TITLE_PX = 16;

/**
 * The most a thumbnail's section pill may grow past its 100%-zoom size in
 * world units. The pill grows down into its section, and a board is laid out
 * around the pill its author saw — 30 world px of inset and pill at 100%, of
 * the 72 the seed boards leave above a section's first row. At twice that it
 * still clears the stickies; at the 16 px target on a large board it sat on
 * them. So a large board's pills land a little under the target instead.
 */
const BOARD_THUMBNAIL_TITLE_MAX_GROWTH = 2;

/**
 * Rasterize the board's content, framed to the gallery card's 16:10 box, at
 * no more than the thumbnail's own longest edge. `null` for an empty board —
 * an empty plane says less than the document-type icon it would replace.
 */
export async function renderBoardThumbnail(
  doc: SlidesDocument,
): Promise<HTMLCanvasElement | null> {
  const slide = doc.slides[0];
  if (!slide) return null;
  const [{ boardExportPlan }, { loadDeckFonts }, { docsImageFetcher }] =
    await Promise.all([
      import("./board-export"),
      import("../slides/deck-fonts"),
      import("../docs/export-utils"),
    ]);
  const plan = boardExportPlan(slide.elements);
  if (!plan.region) return null;
  const { x, y, w, h } = plan.region;
  const frame = frameContent(
    { x, y, width: w, height: h },
    {
      pad: Math.round(BOARD_THUMBNAIL_PAD_RATIO * Math.max(w, h)),
      aspect: THUMBNAIL_ASPECT,
    },
  );
  const releaseFonts = await loadDeckFonts(doc);
  try {
    const region = { x: frame.x, y: frame.y, w: frame.width, h: frame.height };
    const { scale } = regionRasterSize(region, 2, THUMBNAIL_MAX_EDGE);
    const titleZoom = Math.max(
      (TITLE_FONT_PX * scale) / BOARD_THUMBNAIL_TITLE_PX,
      1 / BOARD_THUMBNAIL_TITLE_MAX_GROWTH,
    );
    const { bytes } = await rasterizeSlideRegion(
      doc,
      slide,
      region,
      {
        scale: 2,
        maxSide: THUMBNAIL_MAX_EDGE,
        background: BOARD_PLANE_BACKGROUND,
        elementIds: plan.elementIds,
        imageFetcher: docsImageFetcher,
        paintAfterElements: (ctx: CanvasRenderingContext2D) =>
          paintSections(ctx, plan.sectionElements, titleZoom),
      },
    );
    return canvasFromImageBytes(bytes);
  } finally {
    releaseFonts();
  }
}
