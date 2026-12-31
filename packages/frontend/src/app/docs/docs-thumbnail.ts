import {
  getTheme,
  getThemeMode,
  initialize,
  MemDocStore,
  RULER_SIZE,
  type Document,
  type EditorAPI,
  type ThemeMode,
} from "@wafflebase/docs";
import { paintWithWebFonts } from "@/components/text-formatting/font-catalog";
import {
  THUMBNAIL_ASPECT,
  THUMBNAIL_MAX_EDGE,
  captureFromContainer,
  mountOffscreenHost,
  withTheme,
} from "@/lib/thumbnail-capture";

/**
 * The document's picture for the template gallery
 * (docs/design/template-gallery.md), taken from a mounted editor.
 *
 * The paginated page renderer is private to the editor, so the capture reads
 * the canvas it already painted — the same pixels, framed at wherever the
 * editor is scrolled.
 *
 * Painted in the light theme whatever `current` (the app theme) is: a
 * published template is a white page to everyone who opens it, and a card
 * captured from a dark-mode session showed a black one. Spell-check squiggles
 * are switched off for the same frame — they mark the author's session, not
 * the document — and come back on the next recheck.
 */
export function captureDocThumbnail(
  editor: EditorAPI | null,
  container: HTMLElement | null,
  current: ThemeMode,
): HTMLCanvasElement | null {
  if (!editor) return captureFromContainer(container);
  // A phone's reflowed column is not what the document looks like.
  if (editor.getViewMode?.() === "reflow") {
    const zoom = editor.getZoom();
    const scrollTop = container?.scrollTop ?? 0;
    editor.setViewMode("pages");
    editor.setZoom("fit");
    try {
      return captureDocThumbnail(editor, container, current);
    } finally {
      editor.setViewMode("reflow");
      editor.setZoom(zoom);
      if (container) container.scrollTop = scrollTop;
    }
  }
  editor.setSpellCheckEnabled(false);
  try {
    return withTheme(current, "light", editor.setTheme, () =>
      captureFromContainer(container, {
        background: getTheme().canvasBackground,
      }),
    );
  } finally {
    editor.setSpellCheckEnabled(true);
  }
}

/**
 * The editor viewport an offline doc thumbnail is taken through: the card's
 * 16:10 at the encoder's own longest edge, so the capture is the size the
 * encoder keeps and nothing is resampled. A desktop window this wide shows
 * the page at 100% (no fit-to-width shrink), centred on the editor's grey
 * canvas, from its top — what an author who just opened the document sees.
 */
const DOC_THUMBNAIL_VIEWPORT = {
  width: THUMBNAIL_MAX_EDGE,
  height: THUMBNAIL_MAX_EDGE / THUMBNAIL_ASPECT,
};

/**
 * Paint `document` with the editor itself — `initialize` over a `MemDocStore`
 * copy, read-only, in an offscreen host — and capture it exactly as the
 * mounted editor's thumbnail source does ({@link captureDocThumbnail}).
 * Used where no editor is mounted: `pnpm frontend render:thumbnails` renders
 * a doc seed's card from the catalogue.
 *
 * The host is a ruler taller than the viewport: the rulers are chrome the
 * capture leaves out, so the page canvas under them comes out 16:10.
 *
 * No `DocsView` is mounted to bring the bootstrap web fonts, and the others
 * load as the editor paints, so the capture waits for all of them. Without
 * them a Korean form had its brackets away from the words they open. Inline
 * images are not awaited (no seed has one today).
 */
export async function renderDocThumbnail(
  document: Document,
): Promise<HTMLCanvasElement | null> {
  const { host, dispose } = mountOffscreenHost(
    DOC_THUMBNAIL_VIEWPORT.width,
    DOC_THUMBNAIL_VIEWPORT.height + RULER_SIZE,
  );
  let editor: EditorAPI | null = null;
  try {
    // No theme argument: `initialize` would otherwise switch the docs
    // package's global theme for every mounted editor; the capture switches
    // to light for its own frame and back.
    const mounted = initialize(host, new MemDocStore(document), undefined, true);
    editor = mounted;
    await paintWithWebFonts(() => mounted.render());
    return captureDocThumbnail(mounted, host, getThemeMode());
  } finally {
    editor?.dispose();
    dispose();
  }
}
