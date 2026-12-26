import { FontFamilyPicker } from "@/components/text-formatting/font-family-picker";
import { ensureFontLink } from "@/components/text-formatting/font-catalog";

/**
 * The font picker of docs and slides. In a chunk of its own, since its catalog
 * brings the docs engine along, which a sheet does not load otherwise.
 */
export default function ChartFontPicker({
  value,
  auto,
  onChange,
}: {
  value: string | undefined;
  /** Shown while no font is set. */
  auto: string;
  onChange: (family: string) => void;
}) {
  return (
    <FontFamilyPicker
      value={value ?? auto}
      onPrefetch={(family) => void ensureFontLink(family)}
      onChange={(family) => {
        void ensureFontLink(family);
        onChange(family);
      }}
    />
  );
}
