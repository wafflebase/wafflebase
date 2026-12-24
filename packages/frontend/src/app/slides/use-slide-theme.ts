import { useEffect, useMemo, useState } from "react";
import { slideTheme, type SlidesEditor, type SlidesStore, type Theme } from "@wafflebase/slides";

/**
 * The themes the slides chrome shows, kept current across local and remote
 * changes: the deck's active theme id (the Theme panel's selection), and the
 * theme the current slide is painted with, which the color and font pickers
 * resolve against. They differ only on a slide of a secondary master in an
 * imported deck. `activeTheme` is null while the store loads.
 */
export function useSlideTheme(
  store: SlidesStore | null,
  editor: SlidesEditor | null,
): { currentThemeId: string; activeTheme: Theme | null } {
  const [ids, setIds] = useState({ deck: "default-light", slide: "default-light" });

  useEffect(() => {
    if (!store) return;
    const refresh = () => {
      const doc = store.read();
      const currentId = editor?.getCurrentSlideId();
      const slide = doc.slides.find((s) => s.id === currentId);
      const deck = doc.meta.themeId;
      const own = slideTheme(slide ?? {}, doc)?.id ?? deck;
      setIds((prev) => (prev.deck === deck && prev.slide === own ? prev : { deck, slide: own }));
    };
    refresh();
    const offs = [store.onChange?.(refresh), editor?.onCurrentSlideChange(refresh)];
    return () => offs.forEach((off) => off?.());
  }, [store, editor]);

  const activeTheme = useMemo(
    () => store?.read().themes.find((t) => t.id === ids.slide) ?? null,
    [store, ids.slide],
  );
  return { currentThemeId: ids.deck, activeTheme };
}
