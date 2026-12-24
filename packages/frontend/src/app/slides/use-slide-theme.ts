import { useEffect, useMemo, useState } from "react";
import {
  slideMaster,
  slideTheme,
  type SlidesEditor,
  type SlidesStore,
  type Theme,
} from "@wafflebase/slides";

/**
 * The master the current slide is on and the theme it is painted with, kept
 * current across local and remote changes. The Theme panel edits these two
 * and the color and font pickers resolve against the theme. They are not the
 * deck's own only on a slide of a secondary master in an imported deck. The
 * theme is null while the store loads.
 */
export function useSlideTheme(
  store: SlidesStore | null,
  editor: SlidesEditor | null,
): { currentMasterId: string | undefined; activeTheme: Theme | null } {
  const [ids, setIds] = useState<{ master?: string; theme: string }>({ theme: "default-light" });

  useEffect(() => {
    if (!store) return;
    const refresh = () => {
      const doc = store.read();
      const currentId = editor?.getCurrentSlideId();
      const slide = doc.slides.find((s) => s.id === currentId) ?? {};
      const master = slideMaster(slide, doc)?.id;
      const theme = slideTheme(slide, doc)?.id ?? doc.meta.themeId;
      setIds((prev) => (prev.master === master && prev.theme === theme ? prev : { master, theme }));
    };
    refresh();
    const offs = [store.onChange?.(refresh), editor?.onCurrentSlideChange(refresh)];
    return () => offs.forEach((off) => off?.());
  }, [store, editor]);

  const activeTheme = useMemo(
    () => store?.read().themes.find((t) => t.id === ids.theme) ?? null,
    [store, ids.theme],
  );
  return { currentMasterId: ids.master, activeTheme };
}
