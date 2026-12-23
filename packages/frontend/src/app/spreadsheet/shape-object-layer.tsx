import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useReducer,
  useRef,
} from "react";
import { parseRef, type SheetShape, Spreadsheet } from "@wafflebase/sheets";
import {
  buildElementWorldLookup,
  DEFAULT_MASTER,
  defaultLight,
  drawElement,
  type SlidesDocument,
} from "@wafflebase/slides";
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
  fitShapeElement,
  shapeElementJson,
  parseShapeElement,
  shapeCanvasScale,
  shapePaintPadding,
} from "./shape-object-utils";
import type { SpreadsheetDocument } from "@/types/worksheet";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ShapeObjectLayerProps = {
  spreadsheet: Spreadsheet | undefined;
  root: SpreadsheetDocument;
  tabId: string;
  readOnly: boolean;
  selectedShapeId: string | null;
  onSelectShape: (shapeId: string | null) => void;
  onUpdateShape: (shapeId: string, patch: Partial<SheetShape>) => void;
  onDeleteShape: (shapeId: string) => void;
  renderVersion: number;
};

/**
 * The deck `drawElement` resolves against. Imported shape colors are already
 * concrete sRGB, so the theme only supplies defaults an element leaves unset
 * (e.g. text with no color). No `pxPerPt`: sheet shapes are in CSS px, which
 * is the slides text engine's native scale.
 */
const SHAPE_RENDER_DOC: SlidesDocument = {
  meta: {
    title: "",
    themeId: defaultLight.id,
    masterId: DEFAULT_MASTER.id,
  },
  themes: [defaultLight],
  masters: [DEFAULT_MASTER],
  layouts: [],
  slides: [],
  guides: [],
};

// ---------------------------------------------------------------------------
// ShapeObjectLayer
// ---------------------------------------------------------------------------

/**
 * Floating DrawingML shapes (imported from XLSX) over the grid. Positioned
 * like `ImageObjectLayer` — anchor cell + offset — and painted by the slides
 * canvas renderer, one DPR-aware canvas per shape.
 */
export function ShapeObjectLayer({
  spreadsheet,
  root,
  tabId,
  readOnly,
  selectedShapeId,
  onSelectShape,
  onUpdateShape,
  onDeleteShape,
  renderVersion,
}: ShapeObjectLayerProps) {
  const shapes = Object.values(root.sheets[tabId]?.shapes || {});

  useObjectKeyboardShortcuts({
    selectedId: selectedShapeId,
    readOnly,
    items: shapes,
    onDelete: onDeleteShape,
    onDeselect: () => onSelectShape(null),
    onUpdate: onUpdateShape,
  });

  const { setDragState, drafts } = useObjectDragResize({
    readOnly,
    spreadsheet,
    lockAspectRatio: false,
    items: shapes,
    onUpdate: onUpdateShape,
  });

  if (!spreadsheet || shapes.length === 0) {
    return null;
  }

  const zoom = spreadsheet.getZoom();

  return (
    <ObjectLayerViewport
      spreadsheet={spreadsheet}
      zIndex={3}
      renderVersion={renderVersion}
    >
      {shapes.map((shape) => {
        const layout = drafts[shape.id] || {
          offsetX: shape.offsetX,
          offsetY: shape.offsetY,
          width: shape.width,
          height: shape.height,
        };
        const startDrag = (
          event: ReactPointerEvent<HTMLDivElement>,
          mode: "move" | "resize",
          handle?: HandlePosition,
        ) => {
          onSelectShape(shape.id);
          setDragState({
            objectId: shape.id,
            mode,
            handle,
            startX: event.clientX,
            startY: event.clientY,
            startOffsetX: layout.offsetX,
            startOffsetY: layout.offsetY,
            startWidth: layout.width,
            startHeight: layout.height,
            aspectRatio: layout.height > 0 ? layout.width / layout.height : 1,
          });
        };
        return (
          <ShapeObject
            key={shape.id}
            shape={shape}
            spreadsheet={spreadsheet}
            zoom={zoom}
            selected={selectedShapeId === shape.id}
            readOnly={readOnly}
            layout={layout}
            onSelect={() => onSelectShape(shape.id)}
            onMoveStart={(event) => startDrag(event, "move")}
            onResizeStart={(event, handle) =>
              startDrag(event, "resize", handle)
            }
          />
        );
      })}
    </ObjectLayerViewport>
  );
}

// ---------------------------------------------------------------------------
// ShapeObject
// ---------------------------------------------------------------------------

function ShapeObject({
  shape,
  spreadsheet,
  zoom,
  selected,
  readOnly,
  layout,
  onSelect,
  onMoveStart,
  onResizeStart,
}: {
  shape: SheetShape;
  spreadsheet: Spreadsheet;
  zoom: number;
  selected: boolean;
  readOnly: boolean;
  layout: DraftLayout;
  onSelect: () => void;
  onMoveStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onResizeStart: (
    event: ReactPointerEvent<HTMLDivElement>,
    handle: HandlePosition,
  ) => void;
}) {
  let anchorRect;
  try {
    anchorRect = spreadsheet.getCellRectInScrollableViewport(
      parseRef(shape.anchor),
    );
  } catch {
    return null;
  }
  const left = anchorRect.left + layout.offsetX * zoom;
  const top = anchorRect.top + layout.offsetY * zoom;
  const scaledWidth = layout.width * zoom;
  const scaledHeight = layout.height * zoom;

  return (
    <div
      // Read-only renders only: the pointer passes through to the cells.
      className={`absolute ${readOnly ? "pointer-events-none" : "pointer-events-auto"}`}
      data-sheet-shape={shape.id}
      title={shape.name}
      style={{
        left,
        top,
        width: scaledWidth,
        height: scaledHeight,
        cursor: readOnly ? "default" : "move",
        touchAction: "none",
      }}
      {...objectTouchProps(selected, readOnly)}
      // A tap selects (touch); a mouse already did on pointerdown.
      onClick={onSelect}
      // A touch hold selects nothing on press, so select before the cell
      // menu around the layer reads the selection (Android's hold menu).
      onContextMenu={onSelect}
      onPointerDown={(event) => {
        if (handleObjectTouchDown(event, { selected, readOnly, onMoveStart })) return;
        if (readOnly) return;
        event.preventDefault();
        event.stopPropagation();
        onMoveStart(event);
      }}
    >
      <ShapeCanvas
        elementJson={shapeElementJson(shape.element)}
        width={layout.width}
        height={layout.height}
        zoom={zoom}
      />

      {selected && (
        <SelectionOverlay
          width={scaledWidth}
          height={scaledHeight}
          readOnly={readOnly}
          onResizeStart={onResizeStart}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ShapeCanvas
// ---------------------------------------------------------------------------

/**
 * Paints one element into a canvas that overhangs its box by
 * {@link shapePaintPadding}, so rotation, strokes and arrowheads are not
 * clipped. The overhang ignores the pointer: only the box itself selects.
 */
function ShapeCanvas({
  elementJson,
  width,
  height,
  zoom,
}: {
  /**
   * The element as JSON, not the live CRDT proxy: the painter gets a plain
   * object, and the repaint keys on content rather than on a proxy identity
   * that changes every render.
   */
  elementJson: string;
  width: number;
  height: number;
  zoom: number;
}) {
  const element = useMemo(() => parseShapeElement(elementJson), [elementJson]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Bumped when an image fill finishes loading, to repaint with it.
  const [assetVersion, onAssetLoad] = useReducer((x: number) => x + 1, 0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const pad = shapePaintPadding(width, height, element?.frame?.rotation ?? 0);
  const cssWidth = (width + pad.x * 2) * zoom;
  const cssHeight = (height + pad.y * 2) * zoom;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!element || !canvas || !ctx) return;
    const dpr = shapeCanvasScale(
      cssWidth,
      cssHeight,
      window.devicePixelRatio || 1,
    );
    canvas.width = Math.max(1, Math.round(cssWidth * dpr));
    canvas.height = Math.max(1, Math.round(cssHeight * dpr));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, pad.x * dpr * zoom, pad.y * dpr * zoom);
    const fitted = fitShapeElement(element, width, height);
    try {
      drawElement(
        ctx,
        fitted,
        SHAPE_RENDER_DOC,
        defaultLight,
        () => {
          if (mountedRef.current) onAssetLoad();
        },
        buildElementWorldLookup([fitted]),
      );
    } catch (error) {
      // One malformed imported element must not take the sheet down.
      console.warn("Failed to paint a sheet shape", error);
    }
  }, [element, width, height, zoom, cssWidth, cssHeight, pad.x, pad.y, assetVersion]);

  if (!element) return null;

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute"
      style={{
        left: -pad.x * zoom,
        top: -pad.y * zoom,
        width: cssWidth,
        height: cssHeight,
      }}
    />
  );
}
