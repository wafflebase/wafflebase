import {
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  paintChart,
  readChartData,
  type ChartHit,
  type ChartRegion,
  type Theme,
} from "@wafflebase/slides";
import { SELECTION_COLOR } from "../object-layer-utils";
import { shapeCanvasScale } from "../shape-object-utils";
import { findHover } from "./chart-hover";
import {
  MOUSE_REACH,
  outlineChartTarget,
  pickChartTarget,
  type PaintedChart,
  type Slice,
} from "./chart-selection";
import { WHOLE_CHART, type ChartTarget } from "./chart-target";
import { formatChartTick, formatChartValue } from "./chart-number";
import {
  chartSceneToElement,
  formatOf,
  seriesFormat,
  type ChartColors,
  type ChartScene,
} from "./chart-scene";

/** Canvas px per point of chart text. */
const PX_PER_PT = 4 / 3;
/** How far a finger may slip while it taps, in px. */
const TAP_SLOP = 10;
/** Between a selected part and its outline. */
const OUTLINE_GAP = 2;
/** Between the pointer and its tooltip. */
const TOOLTIP_GAP = 12;

type Size = { w: number; h: number };
/** What the pointer is on, in the scene it was painted from. */
type Hover = { x: number; y: number; hits: ChartHit[]; scene: ChartScene };

/** `scene` is the one painted; a newer one may name other rows and series. */
type Painted = PaintedChart & { scene: ChartScene };
const NOTHING_PAINTED: PaintedChart = { hits: [], regions: [] };

export type ChartCanvasHandle = {
  /** The part at a point of the window, given what is selected now. */
  pick: (
    at: { clientX: number; clientY: number },
    current: ChartTarget,
    reach?: number,
  ) => ChartTarget;
};

/** Paints a sheet chart with the slides chart engine, as large as its parent. */
export function ChartCanvas({
  scene: live,
  label,
  target = WHOLE_CHART,
  isQuiet = false,
  ref,
}: {
  scene: ChartScene;
  label: string;
  /** The part to outline. */
  target?: ChartTarget;
  /** Without tooltips, while something else on the chart is open. */
  isQuiet?: boolean;
  ref?: Ref<ChartCanvasHandle>;
}) {
  // The scene is rebuilt with every render of the sheet; repaint on what it
  // says rather than on its identity.
  const json = JSON.stringify(live);
  const scene = useMemo(() => JSON.parse(json) as ChartScene, [json]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [painted, setPainted] = useState<Painted | null>(null);
  const [size, setSize] = useState<Size>({ w: 0, h: 0 });
  const [hover, setHover] = useState<Hover | null>(null);
  const pageVersion = usePageLookVersion();

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const measure = () => {
      const [w, h] = [body.clientWidth, body.clientHeight];
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    setPainted(null);
    setHover(null);
    if (!canvas || !ctx || size.w <= 0 || size.h <= 0) return;
    const dpr = shapeCanvasScale(size.w, size.h, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(size.w * dpr));
    canvas.height = Math.max(1, Math.round(size.h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);

    const colors = readColors(canvas);
    const { data, format } = chartSceneToElement(scene, colors);
    const body = getComputedStyle(canvas).fontFamily || "sans-serif";
    const hits: ChartHit[] = [];
    const regions: ChartRegion[] = [];
    try {
      paintChart(ctx, size, readChartData(data), format, {
        theme: themeOf(colors, body),
        pxPerPt: PX_PER_PT,
        number: (value, code) => {
          const named = formatOf(scene, code);
          return named && formatChartTick(value, named.format);
        },
        sparseLabels: true,
        onPoint: (hit) => hits.push(hit),
        onRegion: (region) => regions.push(region),
      });
    } catch (error) {
      // One bad chart must not take the sheet down.
      console.warn("Failed to paint a sheet chart", error);
    }
    setPainted({ hits, regions, scene });
  }, [scene, size, pageVersion]);

  useImperativeHandle(
    ref,
    () => ({
      pick: ({ clientX, clientY }, current, reach = MOUSE_REACH) => {
        const rect = bodyRef.current?.getBoundingClientRect();
        if (!rect || !painted) return WHOLE_CHART;
        const at = { x: clientX - rect.left, y: clientY - rect.top };
        return pickChartTarget(painted, at, painted.scene, current, reach);
      },
    }),
    [painted],
  );

  // What a tap shows stays until the next one, here or elsewhere.
  const isShown = hover !== null;
  useEffect(() => {
    if (!isShown) return;
    const hide = (event: PointerEvent) => {
      if (!bodyRef.current?.contains(event.target as Node)) setHover(null);
    };
    window.addEventListener("pointerdown", hide, true);
    return () => window.removeEventListener("pointerdown", hide, true);
  }, [isShown]);

  const handlePointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    if (event.type === "pointermove") {
      if (event.pointerType === "touch") {
        // A finger that moves drags the chart or pans the sheet.
        if (hover && Math.hypot(at.x - hover.x, at.y - hover.y) > TAP_SLOP) {
          setHover(null);
        }
        return;
      }
      if (event.buttons !== 0) {
        setHover(null);
        return;
      }
    }
    const { hits: all } = painted ?? NOTHING_PAINTED;
    const hits = isQuiet ? [] : findHover(all, at, scene);
    setHover(hits.length > 0 ? { ...at, hits, scene } : null);
  };

  return (
    <div
      ref={bodyRef}
      className="relative h-full w-full"
      onPointerDown={handlePointer}
      onPointerMove={handlePointer}
      onPointerCancel={() => setHover(null)}
      onPointerLeave={(event) => {
        if (event.pointerType !== "touch") setHover(null);
      }}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={label}
        className="absolute inset-0 h-full w-full"
      />
      {painted?.scene === scene && target.part !== "chart" && (
        <TargetOutline painted={painted} target={target} />
      )}
      {/* Rows it points at may be gone from a newer scene. */}
      {!isQuiet && hover?.scene === scene && <ChartHover scene={scene} hover={hover} size={size} />}
    </div>
  );
}

/** Marks the selected part, over the canvas so that the chart keeps its look. */
function TargetOutline({
  painted,
  target,
}: {
  painted: Painted;
  target: ChartTarget;
}) {
  const { boxes, dots, slices } = useMemo(
    () => outlineChartTarget(painted, painted.scene, target),
    [painted, target],
  );
  const shapes = (
    <>
      {boxes.map((box, i) => (
        <rect
          key={`box-${i}`}
          x={box.x - OUTLINE_GAP}
          y={box.y - OUTLINE_GAP}
          width={box.w + OUTLINE_GAP * 2}
          height={box.h + OUTLINE_GAP * 2}
          rx={2}
        />
      ))}
      {slices.map((slice, i) => (
        <path key={`slice-${i}`} d={slicePath(slice)} strokeLinejoin="round" />
      ))}
    </>
  );
  return (
    <svg
      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      aria-hidden="true"
      data-chart-outline={target.part}
      fill="none"
      stroke={SELECTION_COLOR}
      strokeWidth={1.5}
    >
      {/* A series can have the color of the selection, so its outline has an edge. */}
      <g stroke="var(--background)" strokeWidth={4}>
        {shapes}
      </g>
      {shapes}
      {dots.map((dot, i) => (
        <circle
          key={`dot-${i}`}
          cx={dot.x}
          cy={dot.y}
          r={4}
          fill="var(--background)"
        />
      ))}
    </svg>
  );
}

function slicePath({ cx, cy, inner, outer, start, sweep }: Slice): string {
  // An arc that ends where it starts is not drawn, so none spans a full turn.
  const end = start + Math.min(sweep, Math.PI * 2 - 0.001);
  const large = end - start > Math.PI ? 1 : 0;
  const at = (r: number, angle: number) =>
    `${cx + r * Math.cos(angle)} ${cy + r * Math.sin(angle)}`;
  const rim = `M ${at(outer, start)} A ${outer} ${outer} 0 ${large} 1 ${at(outer, end)}`;
  return inner > 0
    ? `${rim} L ${at(inner, end)} A ${inner} ${inner} 0 ${large} 0 ${at(inner, start)} Z`
    : `${rim} L ${cx} ${cy} Z`;
}

function ChartHover({
  scene,
  hover: { x, y, hits },
  size,
}: {
  scene: ChartScene;
  hover: Hover;
  size: Size;
}) {
  const [first] = hits;
  const { dataset, pie } = scene;
  const isPie = scene.type === "pie";
  const total = pie.entries.reduce((sum, entry) => sum + entry.value, 0);
  const rows = hits.map(({ series, point }) => {
    if (isPie) {
      const { name, value, color } = pie.entries[point];
      const share = formatChartValue((value / total) * 100, undefined);
      const text = formatChartValue(value, pie.valueFormat);
      return { key: point, name, color, value: `${text} (${share}%)` };
    }
    const { key, label } = dataset.series[series];
    return {
      key: series,
      name: label,
      color: dataset.config[key].color,
      value: formatChartValue(
        Number(dataset.rows[point][key]),
        seriesFormat(scene, series),
      ),
    };
  });
  // Away from the nearer edges, so it stays on the chart.
  const toLeft = x > size.w / 2;
  const toTop = y > size.h / 2;
  const hasCursor = scene.type === "line" || scene.type === "area";

  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      {hasCursor && (
        <div
          className="absolute w-px bg-border"
          style={{ left: first.x, top: first.plot.y, height: first.plot.h }}
        />
      )}
      <div
        className="absolute z-10 grid w-max max-w-60 gap-1 rounded-md border bg-background px-2.5 py-1.5 text-xs shadow-md"
        style={{
          left: x + (toLeft ? -TOOLTIP_GAP : TOOLTIP_GAP),
          top: y + (toTop ? -TOOLTIP_GAP : TOOLTIP_GAP),
          transform: `translate(${toLeft ? "-100%" : "0"}, ${toTop ? "-100%" : "0"})`,
        }}
      >
        {!isPie && (
          <div className="truncate font-medium">
            {String(dataset.rows[first.point][dataset.xKey])}
          </div>
        )}
        {rows.map((row) => (
          <div key={row.key} className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-xs"
              style={{ backgroundColor: row.color }}
            />
            <span className="min-w-0 flex-1 truncate text-muted-foreground">
              {row.name}
            </span>
            <span className="font-medium tabular-nums">{row.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Counts up when the page's theme, fonts or pixel density change. */
function usePageLookVersion(): number {
  const [version, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const observer = new MutationObserver(bump);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    });
    // Also those of the charts, which are asked for later (`loadChartFonts`).
    document.fonts?.addEventListener("loadingdone", bump);
    // Browser zoom, or another display. The query names the present density, so
    // it is made anew after each change.
    let density: MediaQueryList | undefined;
    const onDensity = () => {
      bump();
      watchDensity();
    };
    const watchDensity = () => {
      density?.removeEventListener?.("change", onDensity);
      density = window.matchMedia?.(
        `(resolution: ${window.devicePixelRatio}dppx)`,
      );
      density?.addEventListener?.("change", onDensity);
    };
    watchDensity();
    return () => {
      document.fonts?.removeEventListener("loadingdone", bump);
      density?.removeEventListener?.("change", onDensity);
      observer.disconnect();
    };
  }, []);
  return version;
}

/**
 * What the engine falls back to. Written out here since a theme of the slides
 * package would load its editor with it (`manualChunks` in vite.config.ts).
 */
function themeOf(colors: ChartColors, font: string): Theme {
  const { text, muted, grid, background } = colors;
  return {
    id: "sheet",
    name: "Sheet",
    colors: {
      text,
      background,
      textSecondary: muted,
      backgroundAlt: grid,
      accent1: text,
      accent2: text,
      accent3: text,
      accent4: text,
      accent5: text,
      accent6: text,
      hyperlink: text,
      visitedHyperlink: text,
    },
    fonts: { heading: font, body: font },
  };
}

/**
 * The page's colors as the engine takes them. A CSS color can be a variable,
 * `oklch()` or translucent, so each is painted on one pixel over the
 * background and read back.
 */
function readColors(element: HTMLElement): ChartColors {
  const style = getComputedStyle(element);
  const probe = document.createElement("canvas");
  probe.width = probe.height = 1;
  const ctx = probe.getContext("2d", { willReadFrequently: true });
  const variable = (css: string) =>
    css.replace(/var\((--[\w-]+)\)/g, (_, name: string) =>
      style.getPropertyValue(name).trim(),
    );
  const paint = (css: string) => {
    if (!ctx) return;
    ctx.fillStyle = variable(css);
    ctx.fillRect(0, 0, 1, 1);
  };
  const cache = new Map<string, string>();
  const resolve = (css: string): string => {
    const known = cache.get(css);
    if (known) return known;
    paint("#ffffff");
    paint("var(--background)");
    // A canvas skips a color it cannot parse. One that lacks `color-mix()`
    // then keeps the color that was mixed, rather than the background.
    const mixed = /^color-mix\([^,]+,\s*(var\([^)]*\)|#\w+)/.exec(css);
    if (mixed) paint(mixed[1]);
    paint(css);
    const [r, g, b] = ctx?.getImageData(0, 0, 1, 1).data ?? [0, 0, 0];
    const hex = `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
    cache.set(css, hex);
    return hex;
  };
  return {
    text: resolve("var(--foreground)"),
    muted: resolve("var(--muted-foreground)"),
    grid: resolve("var(--border)"),
    background: resolve("var(--background)"),
    resolve,
  };
}
