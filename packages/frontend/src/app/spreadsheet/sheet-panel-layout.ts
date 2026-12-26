import { BOTTOM_SHEET_CLASS } from "@/components/side-panel-layout";

/**
 * The box shared by the sheet's own editor panels: chart, conditional format,
 * data validation and pivot. Each adds its docked width.
 *
 * From `dock` up it is a column over the grid's right edge. Below, where that
 * column would cover most of the grid, it is the same bottom sheet as the
 * comments and chat panels (`SIDE_PANEL_CLASS` in
 * `components/side-panel-layout.ts`): half the screen, standing on the
 * software keyboard and taking what is left above it while that is up.
 *
 * On a coarse pointer every button inside gets the 44px target. Checkboxes
 * and switches keep their size; their label is the target.
 */
export const SHEET_PANEL_CLASS =
  "absolute inset-y-0 right-0 z-20 flex flex-col overflow-hidden border-l bg-background shadow-lg " +
  `max-dock:top-auto ${BOTTOM_SHEET_CLASS} ` +
  "pointer-coarse:[&_button:not([role=checkbox],[role=switch],[role=radio])]:min-h-11 " +
  "pointer-coarse:[&_button:not([role=checkbox],[role=switch],[role=radio])]:min-w-11";
