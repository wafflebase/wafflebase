import { useCallback, useEffect, useRef, useState } from "react";
import { IconX } from "@tabler/icons-react";
import { SHEET_PANEL_CLASS } from "@/app/spreadsheet/sheet-panel-layout";
import { isImeKeyEvent } from "@wafflebase/core/keymap";
import type { ChartPatch } from "@wafflebase/sheets";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import type { SheetChart, SpreadsheetDocument } from "@/types/worksheet";
import { CustomizeTab } from "./chart-editor/customize-tab";
import {
  sectionOf,
  type EditorScope,
  type SectionName,
} from "./chart-editor/sections";
import { SetupTab } from "./chart-editor/setup-tab";
import { chartMessages } from "./chart.messages";
import { getChartEntry } from "./charts/chart-registry";
import type { ChartTarget } from "./charts/chart-target";

type ChartEditorPanelProps = {
  root: SpreadsheetDocument;
  chart: SheetChart | undefined;
  open: boolean;
  /** Above 0 when the keyboard opened it, and more each time it does. */
  focusRequest: number;
  onClose: () => void;
  /** Scrolls the sheet down by px, to bring the chart out from under the panel. */
  onPan?: (px: number) => void;
  /** `null` puts a field back to automatic, objects are merged. */
  onUpdateChart: (chartId: string, patch: ChartPatch) => void;
  getSelectionRange: () => string | null;
  /** The tab the selection is on. */
  currentTabId: string;
  /**
   * What is selected on the chart. Every new object shows its options, so it
   * has to keep its identity until something is picked again.
   */
  target: ChartTarget;
  onTargetChange: (target: ChartTarget) => void;
};

/** The column headers of the grid, and a little air. */
const COLUMN_HEADER_PX = 28;

const SCROLLER =
  "min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[calc(1.5rem+var(--safe-bottom,0px))] max-dock:pb-6";

/**
 * Renders the ChartEditorPanel component.
 */
export function ChartEditorPanel({
  root,
  chart,
  open,
  focusRequest,
  onClose,
  onPan,
  onUpdateChart,
  getSelectionRange,
  currentTabId,
  target,
  onTargetChange,
}: ChartEditorPanelProps) {
  const [tab, setTab] = useState("setup");
  const [section, setSection] = useState<SectionName | null>("chart");
  const [scope, setScope] = useState<EditorScope>({});
  const [revealed, setRevealed] = useState<ChartTarget | null>(null);
  /** The target this panel asked for, which needs no scrolling to. */
  const asked = useRef<ChartTarget | null>(null);

  useEffect(() => {
    const next = sectionOf(target);
    if (!next) return;
    setTab("customize");
    setSection(next);
    if (target.part === "series" || target.part === "point") {
      setScope((now) => ({ ...now, series: target.series }));
    } else if (target.part === "axis") {
      setScope((now) => ({ ...now, axis: target.axis }));
    }
    if (asked.current !== target) setRevealed(target);
  }, [target]);

  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focusRequest === 0) return;
    // After the menu it was opened from gives focus back to its button.
    const timer = setTimeout(() =>
      panelRef.current
        ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
        ?.focus(),
    );
    return () => clearTimeout(timer);
  }, [focusRequest]);

  const chartId = chart?.id;
  const pan = useRef(onPan);
  useEffect(() => {
    pan.current = onPan;
  });
  useEffect(() => {
    if (!open || !chartId) return;
    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current;
      // Not `offsetParent`: as a bottom sheet the panel is fixed and has none.
      const sheet = panel?.parentElement;
      const object = document.querySelector(
        `[data-chart-id="${CSS.escape(chartId)}"]`,
      );
      // Only as a bottom sheet is it below the grid rather than beside it.
      if (!panel || !sheet || !object) return;
      const top = panel.getBoundingClientRect().top;
      const sheetTop = sheet.getBoundingClientRect().top;
      if (top <= sheetTop) return;
      const box = object.getBoundingClientRect();
      const hidden = box.bottom - top;
      // Not so far that the title goes under the column headers.
      const room = box.top - sheetTop - COLUMN_HEADER_PX;
      const px = Math.min(hidden, room);
      if (px > 0) pan.current?.(px);
    });
    return () => cancelAnimationFrame(frame);
  }, [open, chartId]);

  const changeTarget = useCallback(
    (next: ChartTarget) => {
      asked.current = next;
      onTargetChange(next);
    },
    [onTargetChange],
  );

  if (!open || !chart) {
    return null;
  }

  const t = chartMessages().editor;
  const { icon: Icon } = getChartEntry(chart.type);
  const onUpdate = (patch: ChartPatch) => onUpdateChart(chart.id, patch);

  return (
    <aside
      ref={panelRef}
      aria-label={t.title}
      // On a phone it is the lower half, so that the chart stays in view.
      className={cn(SHEET_PANEL_CLASS, "w-80")}
      onKeyDown={(event) => {
        // What opens over the panel closes on its own Escape.
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          !isImeKeyEvent(event.nativeEvent) &&
          event.currentTarget.contains(event.target as Node)
        ) {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Icon size={16} />
            <h2 className="text-sm font-semibold">{t.title}</h2>
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {t.source(root.tabs[chart.sourceTabId]?.name ?? t.deletedTab)}
          </p>
        </div>
        <button
          type="button"
          className="focus-ring inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground pointer-coarse:size-11"
          onClick={onClose}
          aria-label={t.close}
        >
          <IconX size={16} />
        </button>
      </div>

      <Tabs value={tab} onValueChange={setTab} className="min-h-0 flex-1">
        <TabsList className="mx-4 mt-2 grid w-auto grid-cols-2">
          <TabsTrigger value="setup">{t.setup}</TabsTrigger>
          <TabsTrigger value="customize">{t.customize}</TabsTrigger>
        </TabsList>

        {/* Another chart is other fields: a draft must not move over to it. */}
        <TabsContent value="setup" className={`${SCROLLER} px-4 pt-4`}>
          <SetupTab
            key={chart.id}
            root={root}
            chart={chart}
            currentTabId={currentTabId}
            getSelectionRange={getSelectionRange}
            onUpdate={onUpdate}
          />
        </TabsContent>
        <TabsContent value="customize" data-chart-scroller className={SCROLLER}>
          <CustomizeTab
            key={chart.id}
            root={root}
            chart={chart}
            open={section}
            onOpenChange={(next) => {
              setSection(next);
              setRevealed(null);
            }}
            scope={scope}
            target={target}
            revealed={revealed}
            onTargetChange={changeTarget}
            onUpdate={onUpdate}
          />
        </TabsContent>
      </Tabs>
    </aside>
  );
}
