/**
 * The metafile display list: what the WMF / EMF players produce and the
 * Canvas painter consumes. Every coordinate is in *page space* — the
 * metafile's device units after the window/viewport mapping and (EMF) the
 * world transform — so the painter only maps `viewBox` onto its canvas.
 */

/** One path segment, absolute page coordinates. */
export type PathOp =
  | readonly ['M', number, number]
  | readonly ['L', number, number]
  | readonly ['C', number, number, number, number, number, number]
  | readonly ['Z'];

export type Path = PathOp[];

/** Intersection of these paths (nonzero); empty or absent = no clip. */
export type Clip = readonly Path[];

export interface StrokeStyle {
  /** `#rrggbb`. */
  color: string;
  /** Page units; ignored when `cosmetic`. */
  width: number;
  /** Width-0 GDI pen: one device pixel whatever the scale. */
  cosmetic: boolean;
  /** Dash pattern in multiples of the rendered line width. */
  dash?: readonly number[];
  cap: 'butt' | 'round' | 'square';
  join: 'miter' | 'round' | 'bevel';
}

export interface FillStyle {
  color: string;
  rule: 'evenodd' | 'nonzero';
  /** GDI HS_* hatch style (lines drawn in `color`). */
  hatch?: number;
  /** Background behind a hatch when the DC's background mode is opaque. */
  hatchBackground?: string;
}

/** Raw RGBA pixels (top-down), decoded from a DIB. */
export interface RasterImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type Composite = 'source-over' | 'multiply' | 'lighten' | 'difference';

export interface PathCommand {
  kind: 'path';
  path: Path;
  fill?: FillStyle;
  stroke?: StrokeStyle;
  clip?: Clip;
}

export interface TextGlyph {
  text: string;
  x: number;
  y: number;
}

export interface TextCommand {
  kind: 'text';
  /** Reference point (page space). */
  x: number;
  y: number;
  text: string;
  /** Per-run placement from a dx array; drawn left-aligned at each point. */
  glyphs?: TextGlyph[];
  font: {
    family: string;
    /** Em size in page units. */
    size: number;
    weight: number;
    italic: boolean;
    underline: boolean;
    strikeout: boolean;
  };
  color: string;
  align: 'left' | 'center' | 'right';
  baseline: 'top' | 'alphabetic' | 'bottom';
  /** Clockwise rotation in radians, page space (y down). */
  angle: number;
  clip?: Clip;
}

export interface ImageCommand {
  kind: 'image';
  image: RasterImage;
  /** Source rectangle inside `image`. */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Destination parallelogram: `origin`, then the full-width / full-height edges. */
  origin: readonly [number, number];
  ex: readonly [number, number];
  ey: readonly [number, number];
  composite: Composite;
  clip?: Clip;
}

export type DisplayCommand = PathCommand | TextCommand | ImageCommand;

export interface ViewBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface DisplayList {
  format: 'wmf' | 'emf';
  /** The page-space rectangle that becomes the picture; may be flipped. */
  viewBox: ViewBox;
  /** Intended size in CSS pixels (96 dpi), when the file says. */
  naturalSize?: { width: number; height: number };
  commands: DisplayCommand[];
  stats: {
    records: number;
    /** Record type → count, for records the player does not draw. */
    unknown: Record<string, number>;
    /** Parsing stopped early (truncation, a limit, a bad record). */
    truncated: boolean;
  };
}
