import { setCellFontResolver } from "@wafflebase/sheets";

/**
 * Draws the fonts of cells as docs draws them: with its substitutes, and from
 * the same web fonts. Importing this is enough. Its parts come with the first
 * cell that has a font, since they bring the docs engine along.
 */
let loading: Promise<void> | undefined;
/** After a failure, when to try again: every painted cell asks. */
let retryAt = 0;
const RETRY_MS = 30_000;
/** Stylesheets and modules on their way, for `sheetFontsLoaded`. */
const pending = new Set<Promise<unknown>>();

function track(promise: Promise<unknown>): void {
  pending.add(promise);
  void promise.finally(() => pending.delete(promise));
}

/** A canvas asks for a font only when it is painted with its stylesheet in. */
const repaint = () => {
  document.fonts?.dispatchEvent(new Event("loadingdone"));
};

async function loadResolver(): Promise<void> {
  try {
    const [{ resolveFontFamily }, { ensureFontLink, isCatalogWebFont }] =
      await Promise.all([
        import("@wafflebase/docs"),
        import("@/components/text-formatting/font-catalog"),
      ]);
    setCellFontResolver((family) => {
      if (isCatalogWebFont(family)) {
        track(ensureFontLink(family).then(repaint));
      }
      return resolveFontFamily(family);
    });
    repaint();
  } catch (error) {
    // Off line, say: cells keep the fonts of the device.
    loading = undefined;
    retryAt = Date.now() + RETRY_MS;
    console.warn("Failed to load the fonts of a sheet", error);
  }
}

setCellFontResolver((family) => {
  if (!loading && Date.now() >= retryAt) track((loading = loadResolver()));
  return `"${family}", Arial, sans-serif`;
});

/**
 * Waits for the stylesheets of the fonts painted so far, at most `timeoutMs`.
 * False when there was nothing to wait for.
 */
export async function sheetFontsLoaded(timeoutMs = 3000): Promise<boolean> {
  if (pending.size === 0) return false;
  await Promise.race([
    Promise.all(pending),
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
  return true;
}
