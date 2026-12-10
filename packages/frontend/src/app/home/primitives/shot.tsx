import type { Shot as ShotData } from "@/assets/home/shots";
import { useTheme } from "@/components/theme-provider";
import { cn } from "@/lib/utils";

type ShotProps = {
  shot: ShotData;
  /** What the screenshot shows, read in place of the picture. */
  alt: string;
  /** The `sizes` hint for the 1x/2x `srcset`, e.g. "(min-width: 1024px) 960px, 100vw". */
  sizes: string;
  className?: string;
};

/**
 * A homepage screenshot in the visitor's theme.
 *
 * The theme comes from the app's resolved theme, not `prefers-color-scheme`,
 * so the nav's theme toggle swaps the picture along with the page. Width and
 * height are the 1x pixel size: with `h-auto`, the box keeps its aspect ratio
 * before the file arrives, so nothing below it shifts.
 */
export function Shot({ shot, alt, sizes, className }: ShotProps) {
  const { resolvedTheme } = useTheme();
  const srcSet = resolvedTheme === "dark" ? shot.dark : shot.light;
  // The 1x entry is the fallback `src` for a browser without srcset.
  const src = srcSet.split(",")[0].trim().split(" ")[0];
  return (
    <img
      src={src}
      srcSet={srcSet}
      sizes={sizes}
      alt={alt}
      width={shot.width}
      height={shot.height}
      loading="lazy"
      decoding="async"
      className={cn("block w-full h-auto", className)}
    />
  );
}
