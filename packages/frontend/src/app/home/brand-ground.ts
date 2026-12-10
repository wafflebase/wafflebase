import { useEffect } from "react";

/**
 * Paints the page *behind* a brand surface with the brand ground (`--wb-bg`,
 * ivory light / charcoal dark) while one is mounted.
 *
 * A brand page paints ivory only on its own wrapper. `body` is the app's
 * `bg-background` (white / zinc), and on a phone the body is what shows
 * wherever the wrapper does not reach: the safe-area insets `#root` is padded
 * by (the notch, the home indicator) and the rubber-band overscroll past
 * either end of the page. On an ivory page that read as white strips. The
 * browser chrome is the same problem one layer out: `theme-color` in
 * index.html is the app's white, so Safari tinted its bars white above an
 * ivory page.
 *
 * An inline style on `body` rather than a class so it needs no stylesheet
 * rule and cannot lose a specificity contest with `bg-background`, and
 * `var(--wb-bg)` rather than a resolved value so it follows a mode switch
 * (the brand nav's own theme toggle) with no listener. `theme-color` cannot
 * take a `var()`, so it is resolved from the token and re-resolved when the
 * mode class on `<html>` changes. Both are restored on unmount: the app's
 * own routes keep the app's ground.
 */
export function useBrandGround(): void {
  useEffect(() => {
    const doc = document;
    const root = doc.documentElement;
    const body = doc.body;
    const previousBackground = body.style.backgroundColor;
    body.style.backgroundColor = "var(--wb-bg)";

    // index.html ships one tag per `prefers-color-scheme`; both get the
    // brand ground of the mode the page is actually in, which is the class
    // on <html> (an explicit choice can disagree with the system scheme).
    const metas = Array.from(
      doc.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'),
    );
    const previousContent = metas.map((meta) => meta.content);
    const syncThemeColor = () => {
      const ground = getComputedStyle(root).getPropertyValue("--wb-bg").trim();
      if (!ground) return;
      for (const meta of metas) meta.content = ground;
    };
    syncThemeColor();
    const observer = new MutationObserver(syncThemeColor);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });

    return () => {
      observer.disconnect();
      body.style.backgroundColor = previousBackground;
      metas.forEach((meta, i) => {
        meta.content = previousContent[i];
      });
    };
  }, []);
}
