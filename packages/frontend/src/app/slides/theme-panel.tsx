import { useEffect, useState } from "react";
import { IconX } from "@tabler/icons-react";
import {
  BUILT_IN_THEMES,
  deckFontAliases,
  slideMaster,
  slideTheme,
  type SlidesStore,
} from "@wafflebase/slides";
import { applyBuiltInTheme, isThemeModified } from "./theme-panel-helpers";
import { ThemeThumbnail } from "./theme-thumbnail";
import { ThemeBuilderPanel } from "./theme-builder-panel";
import { slidesMessages } from "./slides.messages";

interface ThemePanelProps {
  store: SlidesStore;
  /** The current slide's master; the deck's own when absent. */
  currentMasterId: string | undefined;
  onClose: () => void;
  /**
   * `drawer` (default) docks as a fixed-width column on the right of the
   * desktop editor. `sheet` returns content-only — no width / border /
   * own header — so a mobile bottom `Sheet` owns the chrome.
   */
  variant?: "drawer" | "sheet";
  /**
   * Enter canvas layout-editing mode from the Customize tab. Omitted on
   * surfaces without a canvas drag target (mobile sheet).
   */
  onEditLayouts?: () => void;
}

type View = "themes" | "customize";

/**
 * Theme side panel with two tabs:
 *  - **Themes** — pick a built-in theme (batches addTheme + applyTheme as
 *    one undo step).
 *  - **Customize** — the in-editor theme builder (colors / fonts / master
 *    background), embedded so the deck's "what does it look like?" controls
 *    live behind a single toolbar button.
 *
 * On desktop it docks as a fixed-width column (`variant="drawer"`); on
 * mobile it renders inside a bottom sheet (`variant="sheet"`).
 */
export function ThemePanel({
  store,
  currentMasterId,
  onClose,
  variant = "drawer",
  onEditLayouts,
}: ThemePanelProps) {
  const msg = slidesMessages().theme;
  const [view, setView] = useState<View>("themes");

  // Re-render on any store change so the live "In this presentation"
  // thumbnail and modified state track customizations (which change theme
  // colors without changing any id, so the parent's currentMasterId
  // sync alone wouldn't refresh this panel).
  const [tick, setTick] = useState(0);
  useEffect(() => store.onChange?.(() => setTick((t) => t + 1)), [store]);
  void tick;

  const doc = store.read();
  // What the current slide is painted with; the Customize tab edits the same.
  const active = slideTheme({ masterId: currentMasterId }, doc);
  const master = slideMaster({ masterId: currentMasterId }, doc) ?? doc.masters[0];
  const activeIsBuiltin =
    !!active && BUILT_IN_THEMES.some((t) => t.id === active.id);
  // The active theme gets its own "In this presentation" entry when it is
  // not a pristine built-in: an edited built-in (theme or master
  // background changed), or a non-built-in (PPTX-imported) theme.
  // Otherwise it is just selected in the list.
  const showInPresentation =
    !!active && (!activeIsBuiltin || isThemeModified(active, master));

  const tabs = (
    <div
      role="tablist"
      aria-label={msg.views}
      className="flex gap-1 rounded-md bg-muted p-0.5"
    >
      {(["themes", "customize"] as const).map((v) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={view === v}
          onClick={() => setView(v)}
          className={`focus-ring flex-1 rounded px-2 py-1 text-xs font-medium transition-colors ${
            view === v
              ? "bg-background shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {v === "themes" ? msg.themes : msg.customize}
        </button>
      ))}
    </div>
  );

  const body =
    view === "themes" ? (
      <div className="flex flex-col gap-3 p-3">
        {showInPresentation && active && (
          <section className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold text-muted-foreground">
              {msg.inThisPresentation}
            </h3>
            {/* Already active — clicking jumps to the Customize tab to
                edit it (reset/switch happens via the built-ins below). */}
            <ThemeThumbnail
              theme={active}
              fonts={deckFontAliases(doc.meta.fonts)}
              selected
              onClick={() => setView("customize")}
            />
          </section>
        )}
        <section className="flex flex-col gap-2">
          {showInPresentation && (
            <h3 className="text-xs font-semibold text-muted-foreground">
              {msg.themes}
            </h3>
          )}
          {BUILT_IN_THEMES.map((t) => (
            <ThemeThumbnail
              key={t.id}
              theme={t}
              selected={!showInPresentation && t.id === active?.id}
              onClick={() => applyBuiltInTheme(store, t.id)}
            />
          ))}
        </section>
      </div>
    ) : (
      <ThemeBuilderPanel
        store={store}
        currentMasterId={currentMasterId}
        onEditLayouts={onEditLayouts}
      />
    );

  if (variant === "sheet") {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="px-4 pt-1">{tabs}</div>
        <div className="min-h-0 flex-1 overflow-y-auto pb-4">{body}</div>
      </div>
    );
  }

  return (
    <aside
      aria-label={msg.title}
      className="flex w-72 shrink-0 flex-col border-l bg-background"
    >
      <header className="flex items-center justify-between border-b p-2">
        <h2 className="text-sm font-semibold">{msg.title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={msg.close}
          className="focus-ring rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <IconX size={16} aria-hidden="true" />
        </button>
      </header>
      <div className="p-2">{tabs}</div>
      <div className="min-h-0 flex-1 overflow-y-auto">{body}</div>
    </aside>
  );
}
