import { useRef } from "react";
import type { CellStyle, Spreadsheet } from "@wafflebase/sheets";
import { DefaultCellFontFamily, DefaultCellFontSize } from "@wafflebase/sheets";
import { FontFamilyPicker } from "@/components/text-formatting/font-family-picker";
import { FontSizePicker } from "@/components/text-formatting/font-size-picker";
import { ensureFontLink } from "@/components/text-formatting/font-catalog";

/**
 * The font pickers of docs and slides for the cells of a sheet. In a chunk of
 * its own, since their catalog brings the docs engine along, which a sheet
 * does not load otherwise.
 */
export default function SheetFontControl({
  kind,
  spreadsheet,
  style,
}: {
  kind: "family" | "size";
  spreadsheet: Spreadsheet | undefined;
  style: CellStyle | undefined;
}) {
  const sizeSent = useRef<number | undefined>(undefined);

  // A pick leaves focus on the page body, where the grid hears no keys.
  const returnFocus = (from?: Element) =>
    setTimeout(() => {
      const focused = document.activeElement;
      if (!focused || focused === document.body || focused === from) {
        spreadsheet?.returnFocusToGrid();
      }
    });

  if (kind === "family") {
    return (
      <FontFamilyPicker
        value={style?.ff ?? DefaultCellFontFamily}
        onPrefetch={(family) => void ensureFontLink(family)}
        onChange={(family) => {
          // Also for a font from the full library, which only a pick loads.
          void ensureFontLink(family).then(() =>
            document.fonts?.dispatchEvent(new Event("loadingdone")),
          );
          void spreadsheet?.applyStyle({ ff: family });
          returnFocus();
        }}
      />
    );
  }

  return (
    <div
      className="contents"
      onKeyDown={(e) => {
        // After the picker has applied what was typed.
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
          returnFocus(e.target);
        }
      }}
    >
      <FontSizePicker
        value={style?.fs ?? DefaultCellFontSize}
        onChange={(fs) => {
          // Leaving the field commits it again, before the new style is back.
          if (!spreadsheet || sizeSent.current === fs) return;
          sizeSent.current = fs;
          void spreadsheet.applyStyle({ fs }).finally(() => {
            setTimeout(() => (sizeSent.current = undefined));
          });
          returnFocus();
        }}
      />
    </div>
  );
}
