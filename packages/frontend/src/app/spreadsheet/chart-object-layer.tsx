import { type PointerEvent as ReactPointerEvent } from "react";
import { parseRef, Spreadsheet } from "@wafflebase/sheets";
import {
  type DraftLayout,
  type HandlePosition,
  handleObjectTouchDown,
  objectTouchProps,
} from "./object-layer-utils";
import { SelectionOverlay } from "./selection-overlay";
import { ObjectLayerViewport } from "./object-layer-viewport";
import { useObjectKeyboardShortcuts, useObjectDragResize } from "./use-object-layer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SheetChart, SpreadsheetDocument } from "@/types/worksheet";
import { IconDotsVertical, IconPencil, IconTrash } from "@tabler/icons-react";
import { ChartCanvas } from "./charts/chart-canvas";
import { buildChartScene, isSceneEmpty } from "./charts/chart-scene";
import { chartMessages } from "./chart.messages";

type ChartObjectLayerProps = {
  spreadsheet: Spreadsheet | undefined;
  root: SpreadsheetDocument;
  tabId: string;
  readOnly: boolean;
  selectedChartId: string | null;
  onSelectChart: (chartId: string | null) => void;
  onRequestEditChart: (chartId: string) => void;
  onDeleteChart: (chartId: string) => void;
  onUpdateChart: (chartId: string, patch: Partial<SheetChart>) => void;
  renderVersion: number;
};

/**
 * Renders the ChartObjectLayer component.
 */
export function ChartObjectLayer({
  spreadsheet,
  root,
  tabId,
  readOnly,
  selectedChartId,
  onSelectChart,
  onRequestEditChart,
  onDeleteChart,
  onUpdateChart,
  renderVersion,
}: ChartObjectLayerProps) {
  const charts = Object.values(root.sheets[tabId]?.charts || {});

  useObjectKeyboardShortcuts({
    selectedId: selectedChartId,
    readOnly,
    items: charts,
    onDelete: onDeleteChart,
    onDeselect: () => onSelectChart(null),
    onUpdate: onUpdateChart,
  });

  const { setDragState, drafts } = useObjectDragResize({
    readOnly,
    spreadsheet,
    lockAspectRatio: false,
    items: charts,
    onUpdate: onUpdateChart,
  });

  if (!spreadsheet || charts.length === 0) {
    return null;
  }

  const zoom = spreadsheet.getZoom();

  return (
    <ObjectLayerViewport
      spreadsheet={spreadsheet}
      zIndex={4}
      renderVersion={renderVersion}
    >
      {charts.map((chart) => {
        const layout = drafts[chart.id] || {
          offsetX: chart.offsetX,
          offsetY: chart.offsetY,
          width: chart.width,
          height: chart.height,
        };
        return (
          <ChartObject
            key={chart.id}
            chart={chart}
            root={root}
            spreadsheet={spreadsheet}
            zoom={zoom}
            selected={selectedChartId === chart.id}
            readOnly={readOnly}
            layout={layout}
            onSelect={() => onSelectChart(chart.id)}
            onRequestEdit={() => onRequestEditChart(chart.id)}
            onDelete={() => onDeleteChart(chart.id)}
            onMoveStart={(event) => {
              onSelectChart(chart.id);
              setDragState({
                objectId: chart.id,
                mode: "move",
                startX: event.clientX,
                startY: event.clientY,
                startOffsetX: layout.offsetX,
                startOffsetY: layout.offsetY,
                startWidth: layout.width,
                startHeight: layout.height,
                aspectRatio: 1,
              });
            }}
            onResizeStart={(event, handle) => {
              onSelectChart(chart.id);
              setDragState({
                objectId: chart.id,
                mode: "resize",
                handle,
                startX: event.clientX,
                startY: event.clientY,
                startOffsetX: layout.offsetX,
                startOffsetY: layout.offsetY,
                startWidth: layout.width,
                startHeight: layout.height,
                aspectRatio: 1,
              });
            }}
          />
        );
      })}
    </ObjectLayerViewport>
  );
}

function ChartObject({
  chart,
  root,
  spreadsheet,
  zoom,
  selected,
  readOnly,
  layout,
  onSelect,
  onRequestEdit,
  onDelete,
  onMoveStart,
  onResizeStart,
}: {
  chart: SheetChart;
  root: SpreadsheetDocument;
  spreadsheet: Spreadsheet;
  zoom: number;
  selected: boolean;
  readOnly: boolean;
  layout: DraftLayout;
  onSelect: () => void;
  onRequestEdit: () => void;
  onDelete: () => void;
  onMoveStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onResizeStart: (
    event: ReactPointerEvent<HTMLDivElement>,
    handle: HandlePosition,
  ) => void;
}) {
  let anchorRect;
  try {
    anchorRect = spreadsheet.getCellRectInScrollableViewport(parseRef(chart.anchor));
  } catch {
    return null;
  }
  const left = anchorRect.left + layout.offsetX * zoom;
  const top = anchorRect.top + layout.offsetY * zoom;

  const t = chartMessages();
  const scene = buildChartScene(root, chart);

  return (
    <div
      className="pointer-events-auto absolute flex flex-col rounded-md border bg-background shadow-md"
      style={{
        left,
        top,
        width: layout.width * zoom,
        height: layout.height * zoom,
        cursor: readOnly ? "default" : "move",
        touchAction: "none",
      }}
      {...objectTouchProps(selected, readOnly)}
      // A tap selects (touch); a mouse already did on pointerdown.
      onClick={onSelect}
      onPointerDown={(event) => {
        if (handleObjectTouchDown(event, { selected, readOnly, onMoveStart })) return;
        if (readOnly) {
          event.stopPropagation();
          onSelect();
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        onMoveStart(event);
      }}
    >
      <div className="flex shrink-0 items-center justify-between border-b px-2 py-1 text-xs font-medium">
        <div className="min-w-0 flex-1">
          <span className="truncate">{chart.title || t.untitled}</span>
        </div>
        {!readOnly && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="ml-1 inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                onPointerDown={(event) => {
                  event.stopPropagation();
                }}
                onClick={(event) => {
                  event.stopPropagation();
                }}
                aria-label={t.openMenu}
              >
                <IconDotsVertical size={14} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              onPointerDown={(event) => {
                event.stopPropagation();
              }}
            >
              <DropdownMenuItem
                onClick={(event) => {
                  event.stopPropagation();
                  onRequestEdit();
                }}
              >
                <IconPencil size={14} />
                {t.edit}
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                onClick={(event) => {
                  event.stopPropagation();
                  onDelete();
                }}
              >
                <IconTrash size={14} />
                {t.delete}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <div className="relative min-h-0 flex-1 p-2">
        {isSceneEmpty(scene) ? (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
            {t.notEnoughData(chart.sourceRange)}
          </div>
        ) : (
          <ChartCanvas scene={scene} label={t.describe(
              t.types[chart.type],
              chart.title || t.untitled,
              scene.dataset.series.map((s) => s.label),
            )} />
        )}
      </div>
      {selected && (
        <SelectionOverlay
          width={layout.width * zoom}
          height={layout.height * zoom}
          readOnly={readOnly}
          onResizeStart={onResizeStart}
        />
      )}
    </div>
  );
}
