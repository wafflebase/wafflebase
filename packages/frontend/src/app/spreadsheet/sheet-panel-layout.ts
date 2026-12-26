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
  "max-dock:fixed max-dock:inset-x-0 max-dock:top-auto max-dock:bottom-(--keyboard-inset) max-dock:z-40 " +
  "max-dock:h-[50dvh] max-dock:in-data-keyboard:h-[calc(100dvh-var(--safe-top)-var(--keyboard-inset)-3rem)] " +
  "max-dock:w-full max-dock:rounded-t-xl " +
  "max-dock:border-l-0 max-dock:border-t max-dock:pb-(--safe-bottom) " +
  "max-dock:shadow-[0_-8px_24px_rgb(0_0_0/0.12)] " +
  "pointer-coarse:[&_button:not([role=checkbox],[role=switch],[role=radio])]:min-h-11 " +
  "pointer-coarse:[&_button:not([role=checkbox],[role=switch],[role=radio])]:min-w-11";
