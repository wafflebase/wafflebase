import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  safeWorksheetRecordValues,
  type ChartPatch,
  parseRef,
  SHEET_KEYS,
  Spreadsheet,
} from "@wafflebase/sheets";
import { isImeKeyEvent, matchesAny } from "@wafflebase/core/keymap";
import {
  type DraftLayout,
  type HandlePosition,
  handleObjectTouchDown,
  objectTouchProps,
  SELECTION_COLOR,
} from "./object-layer-utils";
import { SelectionOverlay } from "./selection-overlay";
import { ObjectLayerViewport } from "./object-layer-viewport";
import {
  isObjectKeyEvent,
  useObjectDragResize,
  useObjectKeyboardShortcuts,
} from "./use-object-layer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SheetChart, SpreadsheetDocument } from "@/types/worksheet";
import {
  IconClipboard,
  IconCopy,
  IconDotsVertical,
  IconPaint,
  IconPencil,
  IconTrash,
} from "@tabler/icons-react";
import { ChartCanvas, type ChartCanvasHandle } from "./charts/chart-canvas";
import {
  buildChartScene,
  isSceneEmpty,
  sceneSeriesSource,
  type ChartScene,
} from "./charts/chart-scene";
import { mixColors, readableOn } from "./charts/chart-scene-options";
import {
  MOUSE_REACH,
  removeChartPart,
  stepOut,
  TOUCH_REACH,
} from "./charts/chart-selection";
import { chartFonts, loadChartFonts } from "./charts/chart-fonts";
import {
  chartStylePatch,
  copiedChartStyle,
  readChartStyle,
  setCopiedChartStyle,
} from "./charts/chart-style";
import { WHOLE_CHART, type ChartTarget } from "./charts/chart-target";
import { resolveChartColumns } from "./chart-utils";
import { chartObjectMessages } from "./chart-object.messages";
import { chartMessages } from "./chart.messages";

/** How far a press may slip and still be a click, in px. */
const MOUSE_SLOP = 3;
const TOUCH_SLOP = 10;
/** Two taps this close are a double-tap, as on the grid. */
const DOUBLE_TAP_MS = 280;
const DOUBLE_TAP_PX = 24;

/** A press on a chart, from its pointerdown to its click. */
type Press = {
  x: number;
  y: number;
  isTouch: boolean;
  /** The chart was selected before it, so its click picks a part. */
  picksPart: boolean;
  hasMoved: boolean;
};

type ChartObjectLayerProps = {
  spreadsheet: Spreadsheet | undefined;
  root: SpreadsheetDocument;
  tabId: string;
  readOnly: boolean;
  selectedChartId: string | null;
  onSelectChart: (chartId: string | null) => void;
  onRequestEditChart: (chartId: string, byKeyboard?: boolean) => void;
  onDeleteChart: (chartId: string) => void;
  onDuplicateChart: (chartId: string) => void;
  onUpdateChart: (chartId: string, patch: ChartPatch) => void;
  /** The selected part of the selected chart. */
  target: ChartTarget;
  onTargetChange: (target: ChartTarget) => void;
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
  onDuplicateChart,
  onUpdateChart,
  target,
  onTargetChange,
  renderVersion,
}: ChartObjectLayerProps) {
  const charts = safeWorksheetRecordValues(root.sheets[tabId]?.charts);

  const fonts = JSON.stringify(charts.flatMap(chartFonts));
  useEffect(() => void loadChartFonts(JSON.parse(fonts)), [fonts]);

  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [editedTitleId, setEditedTitleId] = useState<string | null>(null);
  const pressRef = useRef<Press | null>(null);
  const isKeyRepeatedRef = useRef(false);
  // The hook deselects after each delete, which a deleted part must not do.
  const keepsSelectionRef = useRef(false);
  const isEditingTitle =
    editedTitleId !== null && editedTitleId === selectedChartId;
  // A menu and the title's field have keys of their own.
  const keyedChartId =
    openMenuId !== null || isEditingTitle ? null : selectedChartId;

  useEffect(() => {
    // Before the shortcuts, which listen on the document.
    const onKeyDown = (event: KeyboardEvent) => {
      isKeyRepeatedRef.current = event.repeat;
    };
    const onPointer = (event: PointerEvent) => {
      const press = pressRef.current;
      if (!press) return;
      const slop = press.isTouch ? TOUCH_SLOP : MOUSE_SLOP;
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > slop) {
        press.hasMoved = true;
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointermove", onPointer, true);
    window.addEventListener("pointerup", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointermove", onPointer, true);
      window.removeEventListener("pointerup", onPointer, true);
    };
  }, []);

  useEffect(() => {
    if (!keyedChartId || readOnly) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isObjectKeyEvent(event)) return;
      if (
        matchesAny(event, SHEET_KEYS.editChart) &&
        // On a button of the chart, Enter presses it.
        !(event.target instanceof Element && event.target.closest("button"))
      ) {
        event.preventDefault();
        event.stopPropagation();
        onRequestEditChart(keyedChartId, true);
        return;
      }
      if (!matchesAny(event, SHEET_KEYS.duplicateChart)) return;
      // Kept from the grid, which would fill cells down.
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) onDuplicateChart(keyedChartId);
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [keyedChartId, onDuplicateChart, onRequestEditChart, readOnly]);

  const handleDeleteKey = (chartId: string) => {
    keepsSelectionRef.current = true;
    // A key held to remove a part must not go on to remove the chart.
    if (isKeyRepeatedRef.current) return;
    if (target.part === "chart") {
      keepsSelectionRef.current = false;
      onDeleteChart(chartId);
      return;
    }
    const chart = root.sheets[tabId]?.charts?.[chartId];
    if (!chart) return;
    const plotted = resolveChartColumns(root, chart).seriesColumns;
    const patch = removeChartPart(chart, target, plotted);
    if (!patch) return;
    onUpdateChart(chartId, patch);
    // The other parts can be brought back where they were, in the editor.
    if (target.part === "series") onTargetChange(WHOLE_CHART);
  };

  useObjectKeyboardShortcuts({
    selectedId: keyedChartId,
    readOnly,
    items: charts,
    onDelete: handleDeleteKey,
    onDeselect: () => {
      if (keepsSelectionRef.current) {
        keepsSelectionRef.current = false;
        return;
      }
      const outer = stepOut(target);
      if (outer) onTargetChange(outer);
      else onSelectChart(null);
    },
    onGridEntry: () => onSelectChart(null),
    onUpdate: onUpdateChart,
  });

  const { setDragState, drafts } = useObjectDragResize({
    readOnly,
    spreadsheet,
    lockAspectRatio: false,
    items: charts,
    onUpdate: (chartId, patch) => {
      // A click leaves the chart, and its history, as they are.
      if (pressRef.current?.hasMoved) onUpdateChart(chartId, patch);
    },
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
            pressRef={pressRef}
            target={selectedChartId === chart.id ? target : WHOLE_CHART}
            onTargetChange={onTargetChange}
            isMenuOpen={openMenuId === chart.id}
            onMenuOpenChange={(isOpen) => setOpenMenuId(isOpen ? chart.id : null)}
            isEditingTitle={isEditingTitle && editedTitleId === chart.id}
            onEditTitle={(isEditing) =>
              setEditedTitleId(isEditing ? chart.id : null)
            }
            onUpdate={(patch) => onUpdateChart(chart.id, patch)}
            onDuplicate={() => onDuplicateChart(chart.id)}
            onSelect={() => onSelectChart(chart.id)}
            onRequestEdit={(byKeyboard) => onRequestEditChart(chart.id, byKeyboard)}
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
  pressRef,
  target,
  onTargetChange,
  isMenuOpen,
  onMenuOpenChange,
  isEditingTitle,
  onEditTitle,
  onUpdate,
  onDuplicate,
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
  pressRef: { current: Press | null };
  target: ChartTarget;
  onTargetChange: (target: ChartTarget) => void;
  isMenuOpen: boolean;
  onMenuOpenChange: (isOpen: boolean) => void;
  isEditingTitle: boolean;
  onEditTitle: (isEditing: boolean) => void;
  onUpdate: (patch: ChartPatch) => void;
  onDuplicate: () => void;
  onSelect: () => void;
  onRequestEdit: (byKeyboard?: boolean) => void;
  onDelete: () => void;
  onMoveStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onResizeStart: (
    event: ReactPointerEvent<HTMLDivElement>,
    handle: HandlePosition,
  ) => void;
}) {
  const canvasRef = useRef<ChartCanvasHandle>(null);
  const lastTapRef = useRef({ at: -Infinity, x: 0, y: 0 });
  // Whether the last click picked `target`, so a double-click opens that.
  const hasPickedRef = useRef(false);

  let anchorRect;
  try {
    anchorRect = spreadsheet.getCellRectInScrollableViewport(parseRef(chart.anchor));
  } catch {
    return null;
  }
  const left = anchorRect.left + layout.offsetX * zoom;
  const top = anchorRect.top + layout.offsetY * zoom;

  const t = chartMessages();
  const own = chartObjectMessages();
  const scene = buildChartScene(root, chart);
  const background = backgroundOf(chart);
  const muted = background && mutedOn(background);
  const { title: titleStyle, subtitle: subtitleStyle } = headerStyles(chart);

  const startPress = (
    event: ReactPointerEvent<HTMLElement>,
    picksPart: boolean,
  ) => {
    pressRef.current = {
      x: event.clientX,
      y: event.clientY,
      isTouch: event.pointerType !== "mouse",
      picksPart,
      hasMoved: false,
    };
  };

  const pick = (
    event: ReactMouseEvent<HTMLElement>,
    current: ChartTarget,
    isTouch: boolean,
  ): ChartTarget =>
    (event.target as Element).closest("[data-chart-title]")
      ? { part: "title" }
      : (canvasRef.current?.pick(
          event,
          current,
          isTouch ? TOUCH_REACH : MOUSE_REACH,
        ) ?? WHOLE_CHART);

  const openPart = (event: ReactMouseEvent<HTMLElement>, isTouch = false) => {
    if (readOnly) return;
    const part = hasPickedRef.current ? target : pick(event, WHOLE_CHART, isTouch);
    if (part.part === "title") {
      onSelect();
      onEditTitle(true);
    } else {
      onRequestEdit();
    }
    onTargetChange(part);
  };

  const handleClick = (event: ReactMouseEvent<HTMLElement>) => {
    const press = pressRef.current;
    pressRef.current = null;
    if (press?.hasMoved) return;
    if (press?.isTouch) {
      const [last, at] = [lastTapRef.current, performance.now()];
      const isDouble =
        at - last.at <= DOUBLE_TAP_MS &&
        Math.hypot(event.clientX - last.x, event.clientY - last.y) <=
          DOUBLE_TAP_PX;
      lastTapRef.current = {
        at: isDouble ? -Infinity : at,
        x: event.clientX,
        y: event.clientY,
      };
      if (isDouble && press.picksPart) {
        openPart(event, true);
        return;
      }
    }
    if (readOnly || !press?.picksPart) {
      // The second click of a double-click is about what the first one did.
      if (event.detail <= 1) hasPickedRef.current = false;
      // A tap selects (touch); a mouse already did on pointerdown.
      onSelect();
      return;
    }
    if (event.detail > 1) return;
    hasPickedRef.current = true;
    onTargetChange(pick(event, target, press.isTouch));
  };

  return (
    <div
      className="pointer-events-auto absolute flex flex-col rounded-md border bg-background shadow-md"
      data-chart-id={chart.id}
      style={{
        left,
        top,
        width: layout.width * zoom,
        height: layout.height * zoom,
        cursor: readOnly ? "default" : "move",
        touchAction: "none",
        backgroundColor: background,
      }}
      {...objectTouchProps(selected, readOnly)}
      onClick={handleClick}
      onDoubleClick={(event) => openPart(event)}
      onPointerDown={(event) => {
        // The default is prevented, so the panel would keep the keyboard.
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && focused.closest("aside")) {
          focused.blur();
        }
        startPress(event, selected && !readOnly);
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
      <div className="flex shrink-0 items-center justify-between border-b px-2 py-1 text-xs font-medium"
        style={{
          borderColor: background && mixColors(background, readableOn(background), 0.15),
        }}
      >
        <div
          className="min-w-0 flex-1"
          data-chart-title
          style={
            target.part === "title" && !isEditingTitle
              ? { outline: `1.5px solid ${SELECTION_COLOR}`, borderRadius: 2 }
              : undefined
          }
        >
          {isEditingTitle ? (
            <TitleInput
              title={chart.title ?? ""}
              style={titleStyle}
              placeholder={t.untitled}
              label={own.titleInput}
              onCommit={(title) => onUpdate({ title: title || null })}
              onClose={() => onEditTitle(false)}
            />
          ) : (
            <span className="block truncate" style={titleStyle}>
              {chart.title || t.untitled}
            </span>
          )}
          {chart.subtitle && (
            <span
              className="block truncate font-normal text-muted-foreground"
              style={subtitleStyle}
            >
              {chart.subtitle}
            </span>
          )}
        </div>
        {!readOnly && (
          <DropdownMenu open={isMenuOpen} onOpenChange={onMenuOpenChange}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="ml-1 inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-(--chart-hover,var(--muted)) hover:text-foreground"
                style={{
                  color: muted,
                  ...(background && {
                    "--chart-hover": mixColors(background, readableOn(background), 0.12),
                  }),
                }}
                onPointerDown={(event) => {
                  event.stopPropagation();
                }}
                onClick={(event) => {
                  event.stopPropagation();
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                }}
                aria-label={t.openMenu}
              >
                <IconDotsVertical size={14} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              // A portal still bubbles to the chart.
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              <DropdownMenuItem
                // Keys click without a `detail`.
                onClick={(event) => onRequestEdit(event.detail === 0)}
              >
                <IconPencil size={14} />
                {t.edit}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onDuplicate}>
                <IconCopy size={14} />
                {own.duplicate}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() =>
                  setCopiedChartStyle(readChartStyle(chart, plottedSources(scene)))
                }
              >
                <IconPaint size={14} />
                {own.copyStyle}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!copiedChartStyle()}
                onClick={() => {
                  const style = copiedChartStyle();
                  if (!style) return;
                  onUpdate(chartStylePatch(style, chart, plottedSources(scene)));
                }}
              >
                <IconClipboard size={14} />
                {own.pasteStyle}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={onDelete}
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
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground"
            style={{ color: muted }}
          >
            {t.notEnoughData(chart.sourceRange)}
          </div>
        ) : (
          <ChartCanvas
            ref={canvasRef}
            scene={scene}
            target={target}
            isQuiet={isMenuOpen || isEditingTitle}
            label={
              chart.altText ||
              t.describe(
                t.types[chart.type],
                chart.title || t.untitled,
                scene.dataset.series.map((s) => s.label),
              )
            }
          />
        )}
      </div>
      {selected && (
        <SelectionOverlay
          width={layout.width * zoom}
          height={layout.height * zoom}
          readOnly={readOnly}
          onResizeStart={(event, handle) => {
            startPress(event, false);
            onResizeStart(event, handle);
          }}
        />
      )}
    </div>
  );
}

/** Edits the title where it stands. Leaving the field keeps what was typed. */
function TitleInput({
  title,
  style,
  placeholder,
  label,
  onCommit,
  onClose,
}: {
  title: string;
  style: CSSProperties | undefined;
  placeholder: string;
  label: string;
  onCommit: (title: string) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(title);
  const inputRef = useRef<HTMLInputElement>(null);
  const isDoneRef = useRef(false);
  const commit = () => {
    const next = draft.trim();
    if (isDoneRef.current || next === title.trim()) return;
    isDoneRef.current = true;
    onCommit(next);
  };
  const commitRef = useRef(commit);
  commitRef.current = commit;

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    // A press on the grid takes the field away without a blur.
    return () => commitRef.current();
  }, []);

  return (
    <input
      ref={inputRef}
      className="block w-full cursor-text rounded-xs bg-transparent outline-1 outline-primary"
      style={style}
      value={draft}
      maxLength={500}
      placeholder={placeholder}
      aria-label={label}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        commit();
        onClose();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        // Enter and Escape also end a composition, as of Hangul.
        if (isImeKeyEvent(event.nativeEvent)) return;
        if (event.key === "Enter") {
          commit();
          onClose();
        } else if (event.key === "Escape") {
          isDoneRef.current = true;
          onClose();
        }
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    />
  );
}

/** Canvas px per point, as of the text in the chart. */
const PX_PER_PT = 4 / 3;
const SUBTITLE_SCALE = 0.8;

/** What the options say of the header; without them it keeps its classes. */
function headerStyles(chart: SheetChart): {
  title: CSSProperties;
  subtitle: CSSProperties;
} {
  const { text, titleText } = chart;
  const background = backgroundOf(chart);
  const size = titleText?.size ?? text?.size;
  const bold = titleText?.bold ?? text?.bold;
  const italic = titleText?.italic ?? text?.italic;
  const font = titleText?.font ?? text?.font;
  const chosen = titleText?.color ?? text?.color;
  const color = (own: string | undefined) => {
    const value = chosen ?? own;
    return value ? { color: value } : {};
  };
  const shared: CSSProperties = {
    ...(italic !== undefined && { fontStyle: italic ? "italic" : "normal" }),
    // Quoted, since a name may have a word that starts with a digit.
    ...(font && { fontFamily: `"${font.replace(/["\\]/g, "")}", sans-serif` }),
  };
  return {
    title: {
      ...shared,
      ...color(background && readableOn(background)),
      ...(size && { fontSize: size * PX_PER_PT }),
      ...(bold !== undefined && { fontWeight: bold ? 700 : 400 }),
    },
    subtitle: {
      ...shared,
      ...color(background && mutedOn(background)),
      ...(size && { fontSize: size * PX_PER_PT * SUBTITLE_SCALE }),
    },
  };
}

/** The color behind the chart, unless the document holds something else there. */
function backgroundOf({ background }: SheetChart): string | undefined {
  return background && /^#[0-9a-f]{6}$/i.test(background) ? background : undefined;
}

/** As muted text in the chart (`chartColorsOn`). */
const mutedOn = (background: string) =>
  mixColors(background, readableOn(background), 0.7);

/** The keys in `seriesStyles` of what a scene plots, in order. */
function plottedSources(scene: ChartScene): string[] {
  const count = scene.type === "pie" ? 1 : scene.dataset.series.length;
  return Array.from({ length: count }, (_, i) => sceneSeriesSource(scene, i));
}
