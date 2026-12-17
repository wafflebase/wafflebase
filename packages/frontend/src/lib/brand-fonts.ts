import { useEffect } from "react";
import { getLocale } from "@wafflebase/core/i18n";

/**
 * The brand faces (Fraunces / Inter / JetBrains Mono) for the marketing
 * surfaces only — the landing page, sign-in, and the public template gallery.
 *
 * They used to be a render-blocking `<link>` in index.html, which made every
 * route wait on fonts.googleapis.com before first paint, editors included,
 * though the editors and the app shell draw in the system stack and never use
 * them. It also made a self-hosted install call a third party on every load.
 * Now nothing is requested until a brand route is shown.
 *
 * Inside the app, the template gallery is a brand surface too (the
 * workspace Templates tab and the new-from-template dialog), so
 * `TemplateGallery` calls `useBrandFonts()` itself. So is the share card
(`share-card.ts`): it draws brand text onto a canvas, so `brandFontsReady()`
loads the faces, but only when a member's Share dialog redraws a stale card,
never on an ordinary app route. The other brand-face use
 * in the app shell is the sidebar wordmark (`font-display`), deliberately not
 * worth a font request on app routes: it renders in the stack's serif
 * fallback (`ui-serif, Georgia`) unless a brand surface already loaded the
 * faces earlier in the session, since the stylesheet stays once added.
 *
 * Fraunces italic is loaded for 500 only: the hero's second line
 * (hero-section.tsx, `font-medium italic`) is the one italic display text. A
 * new italic weight needs its own `1,9..144,<wght>` tuple here;
 * `.font-display` sets `font-synthesis-style: none`, so a missing face
 * renders upright instead of as a browser-slanted fake.
 */
export const BRAND_FONTS_HREF =
  "https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,500;0,9..144,600;0,9..144,700;1,9..144,500&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap";

/**
 * The families `BRAND_FONTS_HREF` loads in full. The app shell paints two of
 * them outside brand pages (`.font-display`, `--font-code`), so the font
 * catalog must never preview one with a `&text=` subset — see
 * `ensurePreviewFontLink`.
 */
export const BRAND_FONT_FAMILIES: ReadonlySet<string> = new Set([
  "Fraunces",
  "Inter",
  "JetBrains Mono",
]);

const STYLESHEET_ID = "wb-brand-fonts";

/**
 * Pretendard for Korean pages: none of the brand faces carries Hangul, and
 * the system serif a browser falls back to under Fraunces reads as brushed
 * calligraphy beside it. The dynamic-subset build splits Hangul into
 * unicode-range slices, so a page downloads only the slices its text uses.
 * `index.css` swaps it into the display and body stacks under `:lang(ko)`.
 */
export const KOREAN_FONTS_HREF =
  "https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css";

const KOREAN_STYLESHEET_ID = "wb-brand-fonts-ko";

/**
 * Paths that render a brand page. `/` is the landing page for a signed-out
 * visitor; a signed-in one is redirected on, and pays one stylesheet request
 * for it, which is cheaper than waiting on the auth probe to decide.
 */
export function isBrandPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/login" ||
    pathname === "/templates" ||
    pathname.startsWith("/t/")
  );
}

/**
 * Adds the preconnects and the font stylesheet to `<head>`, once. Inserted
 * from script, the stylesheet does not block rendering; `display=swap` paints
 * the fallback until each face arrives.
 */
export function loadBrandFonts(doc: Document = document): void {
  if (doc.getElementById(STYLESHEET_ID)) return;

  for (const [href, crossOrigin] of [
    ["https://fonts.googleapis.com", false],
    ["https://fonts.gstatic.com", true],
  ] as const) {
    const preconnect = doc.createElement("link");
    preconnect.rel = "preconnect";
    preconnect.href = href;
    if (crossOrigin) preconnect.crossOrigin = "";
    doc.head.appendChild(preconnect);
  }

  const stylesheet = doc.createElement("link");
  stylesheet.id = STYLESHEET_ID;
  stylesheet.rel = "stylesheet";
  stylesheet.href = BRAND_FONTS_HREF;
  doc.head.appendChild(stylesheet);

  if (getLocale() === "ko" && !doc.getElementById(KOREAN_STYLESHEET_ID)) {
    const korean = doc.createElement("link");
    korean.id = KOREAN_STYLESHEET_ID;
    korean.rel = "stylesheet";
    korean.href = KOREAN_FONTS_HREF;
    doc.head.appendChild(korean);
  }
}

/**
 * {@link loadBrandFonts}, resolved once its stylesheet has parsed (or failed,
 * or `timeoutMs` passed). For canvas drawing (the share card,
 * `share-card.ts`): `document.fonts.load()` asked before the `@font-face`
 * rules arrive answers about the faces connected so far, which is none, and
 * the canvas would paint the fallback. Never rejects.
 */
export function brandFontsReady(
  doc: Document = document,
  timeoutMs = 4000,
): Promise<void> {
  loadBrandFonts(doc);
  const link = doc.getElementById(STYLESHEET_ID) as HTMLLinkElement | null;
  if (!link || link.sheet) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      link.removeEventListener("load", done);
      link.removeEventListener("error", done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    link.addEventListener("load", done);
    link.addEventListener("error", done);
  });
}

/**
 * Called from `main.tsx` before the app renders, so a cold load of a brand
 * route starts the font fetch in parallel with the route's own chunk rather
 * than after it.
 */
export function loadBrandFontsForPath(pathname: string): void {
  if (isBrandPath(pathname)) loadBrandFonts();
}

/**
 * For brand page components: covers an in-app navigation onto a brand page
 * (the documents list → `/templates`), which `main.tsx` never sees.
 */
export function useBrandFonts(): void {
  useEffect(() => {
    loadBrandFonts();
  }, []);
}
