/**
 * Theme builder — in-editor "Customize the theme" surface (PR3).
 *
 * Content-only: it renders the editing sections (colors / fonts / master
 * background) and is embedded inside the Theme panel's "Customize" tab,
 * which owns the panel chrome. Edits go through updateTheme / updateMaster
 * in place, on the master and theme of the current slide (an imported deck
 * can have several); role-bound colors and fonts resolve at render and slide
 * backgrounds inherit from the master, so every edit cascades to all
 * slides on them on the next repaint — no per-slide writes. Each change is one
 * undo step (wrapped in store.batch).
 *
 * v1 surface: theme color roles, theme heading/body fonts, master
 * background fill, and an entry point into canvas layout-editing mode
 * (drag a layout's placeholders), driven by `onEditLayouts`.
 */

import { useEffect, useState } from "react";
import {
  representativeColor,
  resolveColor,
  slideMaster,
  slideTheme,
  type ColorRole,
  type SlidesStore,
  type Theme,
  type Master,
} from "@wafflebase/slides";
import { FontFamilyPicker } from "@/components/text-formatting/font-family-picker";
import { ensureFontLink } from "@/components/text-formatting/font-catalog";
import {
  applyBuiltInTheme,
  isThemeModified,
  themeDisplayName,
} from "./theme-panel-helpers";
import { pickersMessages } from "./pickers.messages";
import { slidesMessages } from "./slides.messages";

interface ThemeBuilderPanelProps {
  store: SlidesStore;
  /** The current slide's master; the deck's own when absent. */
  currentMasterId: string | undefined;
  /**
   * Enter canvas layout-editing mode (drag layout placeholders). When
   * omitted the Layouts section is hidden — e.g. the mobile sheet, which
   * has no canvas drag surface.
   */
  onEditLayouts?: () => void;
}

/** The 12 theme color roles, in editing order, with human labels. */
const COLOR_ROLES: ReadonlyArray<ColorRole> = [
  "text",
  "background",
  "textSecondary",
  "backgroundAlt",
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
  "hyperlink",
  "visitedHyperlink",
];

/**
 * Normalize a hex color for `<input type="color">`, whose value must be a
 * "valid lowercase simple color" (`#rrggbb`). Theme palettes store
 * uppercase hex (e.g. `#1A1A1A`); without lowercasing the control rejects
 * the value and shows black. Non-6-digit inputs fall back to black, which
 * the native control would do anyway.
 */
function toColorInputValue(hex: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toLowerCase() : "#000000";
}

export function ThemeBuilderPanel({
  store,
  currentMasterId,
  onEditLayouts,
}: ThemeBuilderPanelProps) {
  // Re-render on any store change (local commit or remote peer edit) so
  // the controls reflect the current theme/master. The store reads below
  // are the source of truth; `tick` only forces re-derivation.
  const [tick, setTick] = useState(0);
  useEffect(() => store.onChange?.(() => setTick((t) => t + 1)), [store]);
  void tick;

  const msg = slidesMessages().theme;
  const roleLabels = pickersMessages().colorRoles;
  const doc = store.read();
  const on = { masterId: currentMasterId };
  const theme: Theme | undefined = slideTheme(on, doc) ?? doc.themes[0];
  const master: Master | undefined = slideMaster(on, doc) ?? doc.masters[0];

  if (!theme || !master) {
    return null;
  }

  const setColor = (role: ColorRole, value: string) => {
    store.batch(() => store.updateTheme(theme.id, { colors: { [role]: value } }));
  };

  const setFont = (which: "heading" | "body", family: string) => {
    ensureFontLink(family);
    store.batch(() => store.updateTheme(theme.id, { fonts: { [which]: family } }));
  };

  const masterFill = master.background.fill ?? { kind: "role", role: "background" };
  const masterFillHex = resolveColor(representativeColor(masterFill), theme);
  const masterFillIsRole = masterFill.kind === "role";

  const setMasterFill = (value: string) => {
    store.batch(() =>
      // Clear any background image so the chosen fill actually shows on
      // image-backed (e.g. imported) decks, where the image would
      // otherwise still paint over the fill.
      store.updateMaster(master.id, {
        background: { fill: { kind: "srgb", value }, image: null },
      }),
    );
  };

  const resetMasterFill = () => {
    store.batch(() =>
      store.updateMaster(master.id, {
        background: { fill: { kind: "role", role: "background" }, image: null },
      }),
    );
  };

  const modified = isThemeModified(theme, master);

  return (
    <div className="flex flex-col gap-5 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs text-muted-foreground">
          {msg.editing}{" "}
          <span className="font-medium text-foreground">
            {themeDisplayName(theme)}
          </span>
        </span>
        {modified && (
          <button
            type="button"
            onClick={() => applyBuiltInTheme(store, theme.id)}
            className="focus-ring shrink-0 rounded px-1.5 py-0.5 text-xs hover:bg-muted"
          >
            {msg.reset}
          </button>
        )}
      </div>

      <section className="flex flex-col gap-2">
        <h3 className="text-xs font-semibold text-muted-foreground">{msg.colors}</h3>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
          {COLOR_ROLES.map((role) => {
            const label = roleLabels[role];
            return (
              <label
                key={role}
                className="flex items-center gap-2 text-xs"
                title={`${label} (${role})`}
              >
                <input
                  type="color"
                  aria-label={label}
                  value={toColorInputValue(theme.colors[role])}
                  onChange={(e) => setColor(role, e.target.value)}
                  className="h-6 w-6 shrink-0 cursor-pointer rounded border bg-transparent p-0"
                />
                <span className="truncate">{label}</span>
              </label>
            );
          })}
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-xs font-semibold text-muted-foreground">{msg.fonts}</h3>
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="shrink-0">{msg.headings}</span>
          <FontFamilyPicker
            value={theme.fonts.heading}
            onChange={(f) => setFont("heading", f)}
          />
        </div>
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="shrink-0">{msg.body}</span>
          <FontFamilyPicker
            value={theme.fonts.body}
            onChange={(f) => setFont("body", f)}
          />
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-xs font-semibold text-muted-foreground">
          {msg.background}
        </h3>
        <div className="flex items-center gap-2 text-xs">
          <input
            type="color"
            aria-label={msg.masterFill}
            value={toColorInputValue(masterFillHex)}
            onChange={(e) => setMasterFill(e.target.value)}
            className="h-6 w-6 shrink-0 cursor-pointer rounded border bg-transparent p-0"
          />
          <span className="truncate">
            {masterFillIsRole ? msg.themeBackground : masterFillHex}
          </span>
          {!masterFillIsRole && (
            <button
              type="button"
              onClick={resetMasterFill}
              className="focus-ring ml-auto rounded px-1.5 py-0.5 text-xs hover:bg-muted"
            >
              {msg.matchTheme}
            </button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {msg.backgroundHint}
        </p>
      </section>

      {onEditLayouts && (
        <section className="flex flex-col gap-2">
          <h3 className="text-xs font-semibold text-muted-foreground">
            {msg.layouts}
          </h3>
          <button
            type="button"
            onClick={onEditLayouts}
            className="focus-ring rounded border px-2 py-1.5 text-xs font-medium hover:bg-muted"
          >
            {msg.editLayouts}
          </button>
          <p className="text-xs text-muted-foreground">
            {msg.layoutsHint}
          </p>
        </section>
      )}
    </div>
  );
}
