import { randomUuid } from '@wafflebase/core/uuid';
import type { EmbeddedObject } from './embedded-object';
import type { ConnectionSite } from './connection-site';
import type { SlideMedia } from './media';
import type { Block, ReflectionCopy } from '@wafflebase/docs';
import type { ArrowheadPair, ConnectorElement } from './connector';
import type { ThreeD } from './three-d';
import type { StrokeDash } from './stroke-dash';
import type { BiLevel, ColorChange, Duotone, Picture, PictureTile } from './picture';
import type { PictureFilter } from './picture-filters';
import type { Fill, PaintedColor, ThemeColor } from './theme';

export type Frame = {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Rotation around the element center, in radians. */
  rotation: number;
  /**
   * Horizontal/vertical mirroring around the frame centre, applied
   * after `rotation`. Optional so older serialized state (and
   * elements that never need a flip) keeps its current JSON shape;
   * absent ⇒ no flip. Matches OOXML `<a:xfrm flipH/flipV>` semantics
   * — the path is mirrored at paint time only, the frame rect is
   * unchanged so hit-test and selection box stay the same.
   */
  flipH?: boolean;
  flipV?: boolean;
};

/** Crop rectangle in image-relative coordinates (0..1 on each axis). */
export type Crop = { x: number; y: number; w: number; h: number };

export type AnimCategory = 'entrance' | 'exit' | 'emphasis';
export type AnimStart = 'onClick' | 'withPrev' | 'afterPrev';
export type AnimEasing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';
export type AnimDirection = 'up' | 'down' | 'left' | 'right';

export type AnimEffect =
  | 'appear' | 'fadeIn' | 'flyIn' | 'zoomIn' | 'spin'   // entrance
  | 'disappear' | 'fadeOut' | 'flyOut' | 'zoomOut'      // exit
  | 'pulse' | 'grow';                                   // emphasis

/** One object-animation effect attached to an element on a slide. */
export type ObjectAnimation = {
  id: string;
  category: AnimCategory;
  effect: AnimEffect;
  start: AnimStart;
  direction?: AnimDirection;          // fly effects
  durationMs: number;
  delayMs?: number;
  easing?: AnimEasing;                // absent ⇒ easeInOut
  byParagraph?: boolean;              // text elements only
  /**
   * With `byParagraph`: the paragraphs that play, in order, and when each one
   * after the first starts (the first has the animation's own `start`). A
   * paragraph left out is simply there. Absent ⇒ all, one after the other.
   */
  paragraphs?: Array<{ index: number; start: AnimStart }>;
  /**
   * The PowerPoint preset this is, when `effect` alone does not say. It plays
   * as that preset where the engine can; `effect` is what older clients play.
   * Read it through `animationPreset`. `filter` is the `<p:animEffect>` one of
   * a preset the engine only approximates, kept for export.
   */
  pptxPreset?: { class: string; id: number; subtype?: number; filter?: string };
  /** `<p:animMotion>` path, in fractions of the slide. */
  motionPath?: string;
  /**
   * What PowerPoint plays, behavior by behavior, as the JSON of a `Timing`
   * (`anim/behaviors.ts`), where the fields above do not say it all. One
   * string, so that it costs one CRDT node. Read it through `animationTiming`.
   */
  timing?: string;
  /** Plays as the effect starts, or `stop`. Read through `readSound`. */
  sound?: string;
  /** 0–1. Absent ⇒ 0.5, the default of `<p:cMediaNode vol>`. */
  soundVolume?: number;
};

export type ShapeKind =
  // Basic shapes (15 P1 + 3 regular polys + 4 sector/arc + 8 linear)
  | 'rect' | 'roundRect' | 'ellipse'
  | 'triangle' | 'rtTriangle'
  | 'diamond' | 'parallelogram' | 'trapezoid'
  | 'pentagon' | 'hexagon' | 'heptagon' | 'octagon'
  | 'decagon' | 'dodecagon'
  | 'plus' | 'donut' | 'can' | 'cloud'
  | 'pie' | 'chord' | 'arc' | 'blockArc'
  | 'frame' | 'halfFrame' | 'corner' | 'diagStripe'
  | 'plaque' | 'bevel' | 'foldedCorner' | 'cube'
  | 'teardrop' | 'smileyFace' | 'heart' | 'lightningBolt'
  | 'sun' | 'moon' | 'noSmoking'
  // Snip / round-corner rects (7)
  | 'snip1Rect' | 'snip2SameRect' | 'snip2DiagRect' | 'snipRoundRect'
  | 'round1Rect' | 'round2SameRect' | 'round2DiagRect'
  // Block arrows (8 P1 + 4 T4a)
  | 'rightArrow' | 'leftArrow' | 'upArrow' | 'downArrow'
  | 'leftRightArrow' | 'quadArrow' | 'chevron' | 'pentagonArrow'
  | 'upDownArrow' | 'leftRightUpArrow'
  | 'notchedRightArrow' | 'stripedRightArrow'
  | 'bentArrow' | 'bentUpArrow' | 'uturnArrow' | 'swooshArrow'
  | 'circularArrow'
  | 'curvedRightArrow' | 'curvedLeftArrow'
  | 'curvedUpArrow' | 'curvedDownArrow'
  // Banners (5 P3-B T5 + 2 waves + 2 curved ribbons P3.5)
  | 'ribbon' | 'ribbon2' | 'horizontalScroll' | 'verticalScroll'
  | 'leftRightRibbon'
  | 'wave' | 'doubleWave'
  | 'ellipseRibbon' | 'ellipseRibbon2'
  // Callouts (4 P1 + 3 line callouts + 7 arrow callouts)
  | 'wedgeRectCallout' | 'wedgeRoundRectCallout'
  | 'wedgeEllipseCallout' | 'cloudCallout'
  | 'borderCallout1' | 'borderCallout2' | 'borderCallout3'
  | 'rightArrowCallout' | 'leftArrowCallout'
  | 'upArrowCallout' | 'downArrowCallout'
  | 'leftRightArrowCallout' | 'upDownArrowCallout' | 'quadArrowCallout'
  // Brackets / braces (4 + 2 pairs P3.5) — open-path, stroke-oriented
  | 'leftBracket' | 'rightBracket' | 'leftBrace' | 'rightBrace'
  | 'bracketPair' | 'bracePair'
  // Equation (6)
  | 'mathPlus' | 'mathMinus' | 'mathMultiply'
  | 'mathDivide' | 'mathEqual' | 'mathNotEqual'
  // Stars (6 P2 + 4 high-point + 2 explosions P3.5)
  | 'star4' | 'star5' | 'star6' | 'star7' | 'star8' | 'star10'
  | 'star12' | 'star16' | 'star24' | 'star32'
  | 'irregularSeal1' | 'irregularSeal2'
  // Flowchart (14 P2 + 10 P3.5)
  | 'flowChartTerminator' | 'flowChartPredefinedProcess'
  | 'flowChartInternalStorage' | 'flowChartDocument'
  | 'flowChartMultidocument' | 'flowChartManualInput'
  | 'flowChartManualOperation' | 'flowChartOffpageConnector'
  | 'flowChartPunchedCard' | 'flowChartPunchedTape'
  | 'flowChartSummingJunction' | 'flowChartOr'
  | 'flowChartDelay' | 'flowChartDisplay'
  | 'flowChartPreparation' | 'flowChartConnector'
  | 'flowChartCollate' | 'flowChartSort'
  | 'flowChartExtract' | 'flowChartMerge'
  | 'flowChartOnlineStorage' | 'flowChartMagneticDisk'
  | 'flowChartMagneticDrum' | 'flowChartMagneticTape'
  // Action buttons (12 — P3-B T7)
  | 'actionButtonBlank' | 'actionButtonBackPrevious'
  | 'actionButtonForwardNext' | 'actionButtonBeginning'
  | 'actionButtonEnd' | 'actionButtonHome'
  | 'actionButtonInformation' | 'actionButtonReturn'
  | 'actionButtonMovie' | 'actionButtonSound'
  | 'actionButtonDocument' | 'actionButtonHelp'
  // The remaining presets, which arrive only by import: no picker lists them
  | 'callout1' | 'callout2' | 'callout3'
  | 'accentCallout1' | 'accentCallout2' | 'accentCallout3'
  | 'accentBorderCallout1' | 'accentBorderCallout2' | 'accentBorderCallout3'
  | 'funnel' | 'gear6' | 'gear9' | 'pieWedge' | 'nonIsoscelesTrapezoid'
  | 'leftUpArrow' | 'leftCircularArrow' | 'leftRightCircularArrow'
  | 'cornerTabs' | 'squareTabs' | 'plaqueTabs'
  | 'chartX' | 'chartStar' | 'chartPlus'
  | 'flowChartInputOutput' | 'flowChartOfflineStorage'
  // Drawn exactly like `rect`, `diamond` and `roundRect`
  | 'flowChartProcess' | 'flowChartDecision' | 'flowChartAlternateProcess'
  // Lines, as shapes only when they carry text; else they are connectors
  | 'line' | 'lineInv' | 'straightConnector1'
  | 'bentConnector2' | 'bentConnector3' | 'bentConnector4' | 'bentConnector5'
  | 'curvedConnector2' | 'curvedConnector3' | 'curvedConnector4' | 'curvedConnector5'
  // Freeform — arbitrary vector path imported from OOXML `<a:custGeom>`.
  // Unlike every other kind it has no parametric `PathBuilder`; its
  // geometry lives in `ShapeElement.data.path` (see {@link FreeformPath}).
  | 'freeform';

/**
 * One command of a {@link FreeformPath}, mirroring an OOXML
 * `<a:custGeom>/<a:path>` segment. All coordinates are **normalized to
 * `[0, 1]`** of the path's own viewBox (the `<a:path w h>` extents) so the
 * renderer can scale a single stored path to any frame size, exactly the
 * way parametric builders scale to `FrameSize`.
 *
 * - `M` moveTo · `L` lineTo · `Q` quadratic Bézier · `C` cubic Bézier
 * - `A` elliptical arc (`<a:arcTo>` reduced to a centre-parametrised arc:
 *   centre `cx,cy`, radii `rx,ry`, `start`/`sweep` in radians)
 * - `Z` closePath
 */
export type FreeformCommand =
  | { c: 'M'; x: number; y: number }
  | { c: 'L'; x: number; y: number }
  | { c: 'Q'; x1: number; y1: number; x: number; y: number }
  | { c: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { c: 'A'; cx: number; cy: number; rx: number; ry: number; start: number; sweep: number }
  | { c: 'Z' };

/** Normalized vector geometry backing a `'freeform'` ShapeElement. */
export type FreeformPath = {
  commands: FreeformCommand[];
  /**
   * How a path that crosses or contains itself fills. PPTX import sets
   * `'evenodd'`, which is what PowerPoint does. Absent ⇒ nonzero, as every
   * freeform was painted before the field existed.
   */
  rule?: 'evenodd';
  /**
   * The `<a:path>`s `commands` were joined from, in order, when they do not
   * all just fill and stroke. Read through `freeformParts`.
   */
  parts?: FreeformPart[];
  /** Box of the shape's text in fractions of the frame ↔ `<a:rect>`. Absent ⇒ all of it. */
  textRect?: { l: number; t: number; r: number; b: number };
  /**
   * Connection sites ↔ `<a:cxnLst>`, which follow the frame's four. PPTX import
   * keeps only those a connector is attached to: PowerPoint writes one per
   * vertex. Read through `freeformSites`.
   */
  sites?: ConnectionSite[];
};

/** One `<a:path>` of a freeform: its next `count` commands. */
export type FreeformPart = {
  count: number;
  /** Absent ⇒ the shape's own fill. */
  fill?: 'none' | 'darken' | 'darkenLess' | 'lighten' | 'lightenLess';
  /** `false` ⇒ not outlined. */
  stroke?: false;
};

/**
 * Stroke descriptor shared by ShapeElement, TextElement, and ConnectorElement.
 *
 * `color` accepts either a resolved hex/CSS string (used by the toolbar
 * redesign and all new editing paths) or a legacy ThemeColor discriminated
 * union (stored in older Yorkie documents before the toolbar redesign).
 * A {@link PaintedColor} also carries the gradient or pattern the line is
 * painted with. Renderers handle all of them via `applyStroke()` in
 * render-context.ts.
 */
export type Stroke = {
  color: PaintedColor | string;
  width: number;
  dash?: StrokeDash;
  /**
   * Line cap. Absent ⇒ butt. `'round'` rounds both ends, which is what makes
   * marker ink look drawn rather than cut ↔ OOXML `<a:ln cap="rnd">`;
   * `'square'` ↔ `cap="sq"`.
   */
  cap?: 'round' | 'square';
  /**
   * Corner style ↔ `<a:miter>` / `<a:bevel>`. Absent ⇒ the painter's default
   * (round for shapes), which is also PowerPoint's.
   */
  join?: 'miter' | 'bevel';
  /** Dash and gap lengths in line widths ↔ `<a:custDash>`. Read only when `dash` is `'custom'`. */
  dashes?: number[];
  /** Parallel lines sharing `width` ↔ `<a:ln cmpd>`. Absent ⇒ one line. */
  compound?: 'double' | 'thickThin' | 'thinThick' | 'triple';
  /**
   * Drawn within a closed outline instead of centered on it ↔ `<a:ln algn="in">`,
   * or around it, as PowerPoint draws the line of a `<p:pic>`.
   */
  align?: 'inside' | 'outside';
};

/** @deprecated Use {@link Stroke} instead. Kept for type-level compatibility with ConnectorElement. */
export type ShapeStroke = Stroke;

/**
 * Outer drop shadow. Mirrors OOXML `<a:effectLst><a:outerShdw>`. Absent
 * ⇒ no shadow.
 */
export type DropShadow = {
  /** Shadow color; resolved against the theme like fills/strokes. */
  color: ThemeColor | string;
  /** Opacity `[0, 1]` ↔ `<a:outerShdw><a:srgbClr><a:alpha>`. */
  opacity: number;
  /** Direction in radians ↔ `<a:outerShdw dir>` (OOXML 60000ths/deg). */
  angle: number;
  /** Offset distance in slide-logical px ↔ `<a:outerShdw dist>` (EMU). */
  distance: number;
  /** Gaussian blur radius in px ↔ `<a:outerShdw blurRad>` (EMU). */
  blur: number;
  /**
   * Whether the shadow turns with the shape ↔ `rotWithShape`. PPTX import
   * always sets it. Absent (a shadow made in the app) ⇒ the canvas's own
   * shadow, whose size is in device px and does not follow the zoom.
   */
  rotWithShape?: boolean;
  /** Size of the shadow relative to its shape, negative to mirror it ↔ `sx` / `sy`. */
  scaleX?: number;
  scaleY?: number;
  /** Slant in radians ↔ `kx` / `ky`. */
  skewX?: number;
  skewY?: number;
  /** Point of the shape scale and slant leave in place ↔ `algn`. Absent ⇒ `b`. */
  align?: BoxAnchor;
};

/** A corner, side middle or the center of a box ↔ `ST_RectAlignment`. */
export type BoxAnchor = 'tl' | 't' | 'tr' | 'l' | 'ctr' | 'r' | 'bl' | 'b' | 'br';

/** Shade the outline casts into the shape ↔ `<a:innerShdw>`. Units as in {@link DropShadow}. */
export type InnerShadow = Pick<DropShadow, 'color' | 'opacity' | 'angle' | 'distance' | 'blur'>;

/** A colored halo that fades out `radius` px from the outline ↔ `<a:glow>`. */
export type Glow = { color: ThemeColor | string; opacity: number; radius: number };

/**
 * Mirror reflection below the element. Mirrors OOXML `<a:reflection>`.
 * Absent ⇒ no reflection. Painted as a vertically-flipped copy with a
 * top-down alpha gradient.
 */
export type Reflection = {
  /** Start alpha `[0, 1]` at the top of the reflection ↔ `stA`. */
  opacity: number;
  /** Gap between element bottom and reflection top, in px ↔ `dist`. */
  distance: number;
  /** Reflection length as a fraction `[0, 1]` of frame height ↔ `endPos`. */
  size: number;
} & ReflectionCopy;

/**
 * Paint-time effects shared by shape / image / text / table / group
 * elements. Each field optional; absent ⇒ that effect is off. Grouping
 * them in one bag lets the renderer apply every effect from a single
 * `element.data.effects` read and keeps the per-element `data` schema
 * additive (no migration — older documents simply lack the key).
 */
export type Effects = {
  shadow?: DropShadow;
  reflection?: Reflection;
  innerShadow?: InnerShadow;
  glow?: Glow;
  /** The outline fades to nothing over `radius` px ↔ `<a:softEdge>`. */
  softEdge?: { radius: number };
  /** Bevels, depth and the camera ↔ `<a:sp3d>`, `<a:scene3d>`. Read through `readThreeD`. */
  threeD?: ThreeD;
};

export type PlaceholderType =
  | 'title'
  | 'subtitle'
  | 'body'
  | 'caption'
  | 'big-number';

export type PlaceholderRef = {
  type: PlaceholderType;
  /** 0-based among same-type slots in the source layout. */
  index: number;
};

/**
 * Vertical position of laid-out content inside a text frame. Mirrors
 * OOXML `<a:bodyPr anchor>` (`t` / `ctr` / `b`).
 */
export type VerticalAnchorMode = 'top' | 'middle' | 'bottom';

/** Per-side text insets, in deck-canvas px (left/top/right/bottom). */
export type TextInset = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

/**
 * Text-box autofit behavior, mirroring OOXML `<a:bodyPr>` children:
 * - 'none'   ↔ <a:noAutofit/>   — box fixed, text overflows
 * - 'shrink' ↔ <a:normAutofit/> — box fixed, font auto-scales down to fit
 * - 'grow'   ↔ <a:spAutoFit/>   — font fixed, box height tracks content
 *
 * The shrink scale is derived live at render/edit time and never stored.
 * The grow height is written to `frame.h` on edit commit.
 */
export type AutofitMode = 'none' | 'shrink' | 'grow';

/** See `autofitLimit`. */
export type SavedAutofit = {
  /** Hash of the text and its sizes. */
  key: string;
  /** The element's size. */
  w: number;
  h: number;
  /** Least scale PowerPoint would still apply to the stored sizes, 0..1. */
  min: number;
};

/**
 * Direction of a text body, in OOXML's `<a:bodyPr vert>` names. `'vert'` turns
 * the text 90° clockwise, `'vert270'` 90° counter-clockwise. The others turn
 * it like `'vert'` and stand glyphs back up: the East-Asian ones for
 * `'eaVert'` / `'mongolianVert'`, all of them, one per row, for
 * `'wordArtVert'` / `'wordArtVertRtl'`.
 *
 * `'mongolianVert'` and `'wordArtVert'` stack their columns left to right, the
 * others right to left (`'vert270'` left to right, as it turns the other way).
 */
export type TextDirection =
  | 'vert' | 'vert270'
  | 'eaVert' | 'mongolianVert'
  | 'wordArtVert' | 'wordArtVertRtl';

export type ElementBase = {
  id: string;
  frame: Frame;
  placeholderRef?: PlaceholderRef;
  /**
   * Makes it the same object as one with this key on the slide before, for a
   * Morph transition. Kept only on slides that have one, or lead to one.
   */
  morphKey?: string;
};

/**
 * Shared shape of a text body — the inline content plus the OOXML
 * `<a:bodyPr>`-equivalent props that govern its layout. Used as
 * `TextElement.data` (via intersection) and as `ShapeElement.data.text`
 * for shapes that carry inline text. Mirrors OOXML `<a:txBody>`.
 */
export type TextBody = {
  /** Domain-level read view; the Yorkie store backs this with a Tree. */
  blocks: Block[];
  /**
   * Autofit behavior. **Absent ⇒ `'grow'`** (the pre-autofit auto-grow
   * default established by the `slides-textbox-autogrow` feature) so
   * existing decks keep growing. Set `'none'` explicitly to disable
   * auto-grow; `'shrink'` to scale fonts to a fixed box. See
   * `docs/design/slides/slides-text-autofit.md`.
   */
  autofit?: AutofitMode;
  /**
   * What PowerPoint's autofit left an imported `'shrink'` body at; its scale is
   * in the font sizes already. **Absent ⇒ fitted by our own rules alone.**
   */
  autofitSaved?: SavedAutofit;
  /**
   * Vertical position of the laid-out content inside the text frame.
   * Mirrors OOXML `<a:bodyPr anchor>`:
   * - `'top'` ↔ `anchor="t"` (and absent — preserves pre-feature behavior)
   * - `'middle'` ↔ `anchor="ctr"`
   * - `'bottom'` ↔ `anchor="b"`
   *
   * Imported from PPTX; the renderer translates the paint origin by
   * `(frame.h − layout.totalHeight) * factor` so content sits at the
   * top / middle / bottom of the frame.
   */
  verticalAnchor?: VerticalAnchorMode;
  /**
   * Per-side text insets in deck-canvas px, mirroring OOXML
   * `<a:bodyPr lIns/tIns/rIns/bIns>`. When present the renderer uses these
   * instead of its per-kind default padding — decks that set large symmetric
   * insets (e.g. Google-Slides number-in-circle labels) rely on them to
   * center a single glyph. **Absent ⇒ renderer default** (0 for text
   * elements, `SHAPE_TEXT_PADDING` for shapes), preserving prior behavior.
   */
  inset?: TextInset;
  /**
   * Turned text (`<a:bodyPr vert>`, a cell's `<a:tcPr vert>`). Lines run along
   * the box's height, and `verticalAnchor` acts across its width: `'top'` is
   * the edge the first column starts at (`flowAnchor`). `inset` stays
   * tied to the box's own sides. **Absent ⇒ horizontal.** Turned text never
   * auto-grows its box.
   */
  direction?: TextDirection;
  /**
   * `'none'` ↔ `<a:bodyPr wrap="none">`: lines break only where the author
   * broke them and run past the box, away from the side they are aligned to.
   * **Absent ⇒ wrap at the box.**
   */
  wrap?: 'none';
  /**
   * Text columns (`<a:bodyPr numCol spcCol rtlCol>`), filled one after the
   * other to the box's height; the last one overflows. `gap` is in deck px.
   * Read it with `readTextColumns`. Text in columns never auto-grows its box.
   * **Absent ⇒ one column.**
   */
  columns?: { count: number; gap: number; rtl?: boolean };
  /**
   * `<a:bodyPr anchorCtr>`: the text is centred across the box as one block,
   * its lines keeping their own alignment inside it. Ignored with `columns`.
   */
  anchorCenter?: boolean;
  /**
   * Set on imported text: baselines sit where PowerPoint has them
   * (`LayoutOptions.fontBaseline`). **Absent ⇒ glyphs centred in their line**,
   * as text of our own always was.
   */
  fontBaseline?: boolean;
  /** `<a:bodyPr rot>`: extra turn of the text about its box's centre, in radians. */
  rotation?: number;
  /** `<a:bodyPr upright>`: the text does not turn with its shape. */
  upright?: boolean;
  /** WordArt: the text fills its box, bent. Read it with `readTextWarp`. */
  warp?: TextWarp;
  /** Bevels, depth and the camera of the text alone ↔ `<a:bodyPr>`'s `sp3d` / `scene3d`. Read through `readThreeD`. */
  threeD?: ThreeD;
};

/**
 * `<a:prstTxWarp>`: an ECMA-376 `text…` preset and its adjustments in the
 * definition's order, each absent one at its default.
 */
export type TextWarp = { preset: string; adjustments?: number[] };

export type TextElement = ElementBase & {
  type: 'text';
  data: TextBody & {
    stroke?: Stroke;
    fill?: PaintedColor;
    /** Paint-time effects (drop shadow / reflection). See {@link Effects}. */
    effects?: Effects;
    /** Where a click leads; read through `readLink`. Absent ⇒ nowhere. */
    link?: string;
    /** The same, followed when the pointer comes over it ↔ `<a:hlinkHover>`. */
    hoverLink?: string;
    /** Sounds that go with either, or play alone. Read through `readSound`. */
    linkSound?: string;
    hoverSound?: string;
    /** Screen-reader description ↔ `<p:cNvPr descr>`. Absent ⇒ none. */
    alt?: string;
  };
};

/**
 * Preset recolor applied to an image via `ctx.filter`. Mirrors the
 * common Google Slides Recolor presets. A {@link Duotone} comes from PPTX
 * import; a client that does not know it draws the original colors.
 * Absent / `'none'` ⇒ original colors.
 */
export type ImageRecolor = 'none' | 'grayscale' | 'sepia' | Duotone | BiLevel;

/**
 * How an image bitmap is sized into its element frame. Named after the CSS
 * `object-fit` presets, with one difference: `'contain'` never upscales, so
 * it behaves like CSS `scale-down`. **Absent ⇒ `'fill'`** so existing decks
 * and the PPTX round-trip are unchanged (no migration):
 * - `'fill'`    — stretch the bitmap to the frame, ignoring aspect ratio
 *                 (the historical behavior).
 * - `'contain'` — preserve aspect ratio, letterbox-fit inside the frame,
 *                 centered. Never upscaled past the bitmap's natural
 *                 pixel size: when the frame is larger than the image,
 *                 it is drawn centered at natural size.
 * - `'cover'`   — preserve aspect ratio, fill the frame, center-cropping
 *                 the overflow via a source rect. The no-upscale rule
 *                 does NOT apply here (covering the frame requires it).
 *
 * `data.crop` takes precedence: when a crop rect is present it is drawn
 * exactly as before and `fit` is ignored. The editor's crop session starts
 * from the fitted geometry and clears `fit` when it commits.
 */
export type ImageFit = 'fill' | 'contain' | 'cover';

/**
 * Outline an image is cut to, in the frame's own space: a picture placed in a
 * circle, a rounded card or a freeform blob. Same geometry vocabulary as
 * `ShapeElement.data`; `path` is set exactly when `kind` is `'freeform'`.
 * Mirrors the `<a:prstGeom>` / `<a:custGeom>` of an OOXML picture. It is
 * independent of `crop`, which selects the part of the bitmap shown.
 */
export type ImageClip = {
  kind: ShapeKind;
  adjustments?: number[];
  path?: FreeformPath;
};

export type ImageElement = ElementBase & {
  type: 'image';
  data: {
    src: string;
    /**
     * Part of the bitmap stretched over the frame, normalized to the bitmap.
     * May reach outside `[0, 1]`: the uncovered part of the frame then stays
     * transparent (OOXML's positive `<a:fillRect>` insets).
     */
    crop?: Crop;
    /** Outline the picture is cut to. Absent ⇒ the frame rectangle. */
    clip?: ImageClip;
    /**
     * What shows through the transparent parts of the bitmap, within `clip`
     * or the frame ↔ the fill of `<p:spPr>`. `opacity` does not fade it.
     */
    fill?: Fill;
    /** Outline along `clip`, or along the frame ↔ `<a:ln>`. Absent ⇒ none. */
    stroke?: Stroke;
    alt?: string;
    /** The video or sound the picture stands for. Read it through `readMedia`. */
    media?: SlideMedia;
    /**
     * How the bitmap is sized into the frame. See {@link ImageFit}.
     * Absent ⇒ `'fill'` (stretch), preserving prior behavior. Ignored
     * when `crop` is set (crop wins).
     */
    fit?: ImageFit;
    /**
     * Pre-multiplied alpha applied at paint time. Range `[0, 1]`.
     * Imported from OOXML `<a:blip><a:alphaModFix amt="..."/>` (PPTX).
     * `undefined` / `1` paint at full opacity (no save/restore cost).
     */
    opacity?: number;
    /** Preset recolor filter ↔ `<a:duotone>` / `<a:grayscl>`. */
    recolor?: ImageRecolor;
    /** One color of the bitmap shown as another ↔ `<a:clrChange>`. */
    colorChange?: ColorChange;
    /** What the import has the bitmap go through after that. */
    filters?: PictureFilter[];
    /**
     * Brightness adjustment, range `[-1, 1]` (0 = unchanged). Applied as
     * `ctx.filter = brightness(1 + value)`. Mirrors OOXML `<a:lum bright>`.
     */
    brightness?: number;
    /**
     * Contrast adjustment, range `[-1, 1]` (0 = unchanged). Applied as
     * `ctx.filter = contrast(1 + value)`. Mirrors OOXML `<a:lum contrast>`.
     */
    contrast?: number;
    /** Repeat the bitmap instead of stretching it; `fit` is then ignored. */
    tile?: PictureTile;
    /** Paint-time effects (drop shadow / reflection). See {@link Effects}. */
    effects?: Effects;
    /** Where a click leads; read through `readLink`. Absent ⇒ nowhere. */
    link?: string;
    /** The same, followed when the pointer comes over it ↔ `<a:hlinkHover>`. */
    hoverLink?: string;
    /** Sounds that go with either, or play alone. Read through `readSound`. */
    linkSound?: string;
    hoverSound?: string;
    /**
     * The embedded document this is the picture of ↔ `<p:oleObj>`, for a PPTX
     * export only. Read through `readEmbeddedObject`.
     */
    object?: EmbeddedObject;
  };
};

export type ShapeElement = ElementBase & {
  type: 'shape';
  data: {
    kind: ShapeKind;
    /**
     * OOXML-aligned per-shape adjustments (mirrors `<a:avLst><a:gd>`).
     * Path builders read this with sensible defaults when missing or
     * shorter than expected. Phase 1 has no editing UI; defaults are
     * used in practice. Stored from day one so P2/P3/P4 add edit UX
     * without data migration. Units are per-shape (typically OOXML
     * thousandths of the relevant dimension).
     */
    adjustments?: number[];
    /**
     * Vector geometry for `kind === 'freeform'` shapes (OOXML
     * `<a:custGeom>`). Absent for every parametric kind, which derives
     * its path from `kind` + `adjustments` via a `PathBuilder`. Stored
     * normalized to `[0, 1]` so it scales with the frame. See
     * {@link FreeformPath}.
     */
    path?: FreeformPath;
    /**
     * Shape body fill — a {@link PaintedColor} (solid, or a pattern with its
     * average color) or a linear {@link GradientFill}.
     * Absent ⇒ the shape is not painted (no default). Gradient fills come
     * from PPTX `<a:gradFill>`; the color picker collapses them to a
     * representative solid via {@link representativeColor}.
     */
    fill?: Fill;
    stroke?: Stroke;
    /**
     * Line-end arrowheads for an open `kind === 'freeform'` path, mirroring
     * OOXML `<a:ln><a:headEnd>/<a:tailEnd>`. `start` decorates the path's
     * first anchor, `end` the last. Only meaningful on stroked open
     * freeforms (PowerPoint exports arrowed curves as `<p:sp>` custGeom, not
     * `<p:cxnSp>`); parametric kinds ignore it. Shares the connector
     * {@link ArrowheadPair} model and renderer.
     */
    arrowheads?: ArrowheadPair;
    /**
     * Inline text body painted on top of the shape's fill/stroke.
     * Absent on freshly-inserted shapes; lazily initialised when the
     * user enters text-edit (double-click, Enter, or type-to-edit) and
     * dropped again on commit when the body ends up empty. Mirrors
     * OOXML `<p:sp>/<p:txBody>` for PPTX round-trip.
     */
    text?: TextBody;
    /** Paint-time effects (drop shadow / reflection). See {@link Effects}. */
    effects?: Effects;
    /** Where a click leads; read through `readLink`. Absent ⇒ nowhere. */
    link?: string;
    /** The same, followed when the pointer comes over it ↔ `<a:hlinkHover>`. */
    hoverLink?: string;
    /** Sounds that go with either, or play alone. Read through `readSound`. */
    linkSound?: string;
    hoverSound?: string;
    /** Screen-reader description ↔ `<p:cNvPr descr>`. Absent ⇒ none. */
    alt?: string;
  };
};

export type GroupElement = ElementBase & {
  type: 'group';
  data: {
    children: Element[]; // frames are in group-local coords (0..refSize × 0..refSize)
    /**
     * Reference dimensions of the group's local coordinate space.
     * Children's frames are stored in (0..refSize.w × 0..refSize.h).
     * The renderer scales (refSize → frame.w/h) so resizing the
     * group's frame visibly scales children proportionally — same
     * semantics as OOXML <a:chExt> vs <a:ext>.
     *
     * Optional for backward compatibility with documents created before
     * this field existed. Readers that find it undefined treat it as
     * { w: frame.w, h: frame.h } (scale = 1, identical to prior behavior).
     */
    refSize?: { w: number; h: number };
    /**
     * Paint-time effects applied to the group as a whole (drop shadow).
     * See {@link Effects}.
     */
    effects?: Effects;
    /** Where a click leads; read through `readLink`. Absent ⇒ nowhere. */
    link?: string;
    /** The same, followed when the pointer comes over it ↔ `<a:hlinkHover>`. */
    hoverLink?: string;
    /** Sounds that go with either, or play alone. Read through `readSound`. */
    linkSound?: string;
    hoverSound?: string;
  };
  // Note: `placeholderRef` (inherited from ElementBase) is invalid on groups
  // and will be rejected at runtime by MemSlidesStore.group(). Placeholders
  // represent layout slots and are slide-direct only.
};

/**
 * Border descriptor for one side of a table cell. Mirrors OOXML
 * `<a:lnL/R/T/B>` — each side is independent, unlike the uniform stroke
 * on shapes / connectors. Absent ⇒ no rendered border on that side.
 */
export type CellBorder = {
  color: PaintedColor | string;
  /** Pixels. */
  width: number;
  dash?: Stroke['dash'];
  dashes?: Stroke['dashes'];
  /** A line of several; the first of them is the upper or left one. */
  compound?: Stroke['compound'];
};

/** Whether a stored border can be drawn; diagonals are read through this. */
export function isCellBorder(b: unknown): b is CellBorder {
  const { width, color } = (b ?? {}) as { width?: unknown; color?: unknown };
  return (
    typeof width === 'number' && Number.isFinite(width) && width > 0 &&
    (typeof color === 'string' || typeof (color as { kind?: unknown } | undefined)?.kind === 'string')
  );
}

export type CellStyle = {
  fill?: PaintedColor | string;
  border?: {
    top?: CellBorder;
    right?: CellBorder;
    bottom?: CellBorder;
    left?: CellBorder;
    /** Diagonal, top-left to bottom-right ↔ `<a:lnTlToBr>`. */
    tlToBr?: CellBorder;
    /** Diagonal, bottom-left to top-right ↔ `<a:lnBlToTr>`. */
    blToTr?: CellBorder;
  };
  /**
   * Cell padding in pixels. Mirrors OOXML `<a:tcPr marL/R/T/B>`.
   * Absent keys fall back to `DEFAULT_CELL_PADDING`.
   */
  padding?: {
    top?: number;
    right?: number;
    bottom?: number;
    left?: number;
  };
  /** Defaults to `'top'`. */
  verticalAlign?: VerticalAnchorMode;
  /** A bevel and its light ↔ `<a:cell3D>`. Read through `readThreeD`. */
  threeD?: ThreeD;
};

/**
 * Default cell padding in pixels — matches the OOXML default
 * (`tcPr marL/R = 91440 EMU = ~8 px`, `marT/B = 45720 EMU = ~4 px`)
 * after the standard EMU→px conversion at 96 DPI.
 */
export const DEFAULT_CELL_PADDING = {
  top: 4,
  right: 8,
  bottom: 4,
  left: 8,
} as const;

/**
 * Default cell border applied to every side of every cell when the
 * editor inserts a fresh table — without it the cells are invisible
 * until the user types or applies a fill, which makes a brand-new
 * table look like an empty rectangle. Tailwind `gray-300` at 1 px is
 * subtle enough to read as "table grid" without competing with the
 * authored content; users can override via the cell-border presets
 * ("All", "Outer", "Clear") or per-side picks once we ship the full
 * TableControls toolbar.
 *
 * Imported PPTX tables retain whatever borders they came with
 * (including the `<a:alpha val="0"/>` "invisible-by-design" idiom);
 * this constant only seeds the in-editor insert path.
 */
export const DEFAULT_CELL_BORDER: CellBorder = {
  color: '#D1D5DB',
  width: 1,
};

export type TableCell = {
  /**
   * Rich-text body. Reuses the same `TextBody` engine used by
   * `TextElement.data` and `ShapeElement.data.text` so cell editing
   * goes through the existing text-bridge / IME / autofit paths.
   */
  body: TextBody;
  style: CellStyle;
  /**
   * 1 = unmerged. `> 1` = anchor cell of a horizontal merge spanning
   * `gridSpan` columns. `0` = covered cell (rendered as no-op).
   * Absent ⇒ `1`. Mirrors OOXML `<a:tc gridSpan>` / `<a:tc hMerge>`.
   *
   * **Importer contract:** PPTX has two encodings for covered cells —
   * `<a:tc hMerge='1'>` (used inside `<a:tblGrid>` regions) and
   * `<a:tc>` with `gridSpan` only on the anchor. Importers MUST
   * translate `hMerge` into `gridSpan: 0` on the covered cell;
   * renderers / store ops rely on the `=== 0` marker to skip painting
   * and exclude the cell from edge / span resolution.
   */
  gridSpan?: number;
  /**
   * 1 = unmerged. `> 1` = anchor cell of a vertical merge spanning
   * `rowSpan` rows. `0` = covered cell. Absent ⇒ `1`. Mirrors OOXML
   * `<a:tc rowSpan>` / `<a:tc vMerge>`. The same importer contract
   * applies — `vMerge='1'` translates to `rowSpan: 0` on the covered
   * cell.
   */
  rowSpan?: number;
};

export type TableRow = {
  /**
   * Declared row height in slide-logical pixels. The rendered row
   * height is `max(height, max contentHeight across non-covered cells)`
   * — matching PPTX, where `<a:tr h>` is a *minimum* that content can
   * grow past.
   */
  height: number;
  cells: TableCell[];
};

export type TableElement = ElementBase & {
  type: 'table';
  data: {
    /**
     * Column widths in slide-logical pixels. Authoritative — the
     * rendered table width is `sum(columnWidths)`. Mirrors OOXML
     * `<a:tblGrid>/<a:gridCol w="...">`.
     *
     * **Frame-sync invariant:** `frame.w` always equals
     * `sum(columnWidths)` and `frame.h` equals `sum(row.height for
     * row in rows)` (after row auto-grow). The contract is enforced
     * write-side by `MemSlidesStore.updateElementFrame`, which scales
     * `columnWidths` / `rows[].height` proportionally on every w/h
     * change. Any other code path that mutates `frame.w` / `frame.h`
     * directly (PPTX import builder, future bake operations) MUST
     * preserve the same invariant.
     */
    columnWidths: number[];
    rows: TableRow[];
    /**
     * PPTX table style the importer had no definition for, kept verbatim
     * for export. A style it knows is baked into the cells instead, and
     * leaves no id behind. Nothing in the app resolves this field.
     */
    tableStyleId?: string;
    /** Paint-time effects (drop shadow). See {@link Effects}. */
    effects?: Effects;
    /** Where a click leads; read through `readLink`. Absent ⇒ nowhere. */
    link?: string;
    /** The same, followed when the pointer comes over it ↔ `<a:hlinkHover>`. */
    hoverLink?: string;
    /** Sounds that go with either, or play alone. Read through `readSound`. */
    linkSound?: string;
    hoverSound?: string;
    /** Screen-reader description ↔ `<p:cNvPr descr>`. Absent ⇒ none. */
    alt?: string;
  };
};

export type ChartKind = 'column' | 'bar' | 'line' | 'area' | 'pie';

export type ChartGrouping =
  | 'clustered'
  | 'stacked'
  | 'percentStacked'
  | 'standard';

export type ChartLegendPos = 'top' | 'bottom' | 'left' | 'right' | 'none';

/** One data series in a chart. `values` is a frozen snapshot from the
 * PPTX `<c:numCache>` (null = a blank point). `color` comes from the
 * series `<c:spPr>` solid fill; absent ⇒ painter uses the theme accent
 * cycle by series index. */
export type ChartSeries = {
  name?: string;
  values: (number | null)[];
  color?: ThemeColor;
};

/**
 * Data-driven chart imported from a PPTX `<p:graphicFrame>/<c:chart>`.
 * Self-contained (values live on the element) because a slide has no
 * backing workbook — the numbers are PowerPoint's last cached render.
 * Not editable in-app.
 */
export type ChartElement = ElementBase & {
  type: 'chart';
  data: {
    kind: ChartKind;
    /** Where a click leads in the slideshow. Read it through `readLink`. */
    link?: string;
    hoverLink?: string;
    /** Sounds that go with either, or play alone. Read through `readSound`. */
    linkSound?: string;
    hoverSound?: string;
    /** bar/area only; ignored for line/pie. Absent ⇒ 'clustered'. */
    grouping?: ChartGrouping;
    title?: string;
    /** Shared category-axis labels (x for column/line/area, y for bar). */
    categories: string[];
    series: ChartSeries[];
    /** Absent ⇒ painter default ('bottom' when >1 series, else 'none'). */
    legend?: ChartLegendPos;
    showGridlines?: boolean;
    /**
     * Everything else about how the chart looks, as the JSON of a
     * `ChartFormat` (`model/chart.ts`, which says why it is a string and how
     * to read it). When present it decides the plots, and `kind`, `grouping`
     * and `showGridlines` are the closest a client that does not know it can
     * draw. Absent ⇒ a chart imported before it existed, painted as then.
     */
    format?: string;
    /**
     * The pictures its fills name by their index. Beside `format` rather than
     * in it, for whatever copies, loads or swaps the images of a deck.
     */
    pictures?: Picture[];
    /** Screen-reader description ↔ `<p:cNvPr descr>`. */
    alt?: string;
    /** Paint-time effects (drop shadow / reflection). */
    effects?: Effects;
  };
};

export type Element =
  | TextElement
  | ImageElement
  | ShapeElement
  | ConnectorElement
  | GroupElement
  | TableElement
  | ChartElement;

export type ElementType = Element['type'];

/** Used by Layout placeholders and store.addElement. */
export type ElementInit =
  | Omit<TextElement, 'id'>
  | Omit<ImageElement, 'id'>
  | Omit<ShapeElement, 'id'>
  | Omit<ConnectorElement, 'id'>
  | Omit<GroupElement, 'id'>
  | Omit<TableElement, 'id'>
  | Omit<ChartElement, 'id'>;

/** Generate a short, URL-safe element/slide ID. */
export function generateId(): string {
  return randomUuid().slice(0, 8);
}

export function isElementEmpty(el: Element): boolean {
  if (el.type !== 'text') return false;
  // `data` is required by the model, but elements missing it have been
  // observed in stored decks and `applyLayoutToSlide` calls this on every
  // element of a slide whose layout is changing — a throw there aborts the
  // whole layout change. An element with no body is empty by definition.
  return isBlocksEmpty(el.data?.blocks ?? []);
}

/**
 * True iff a `Block[]` carries no visible characters — either zero
 * blocks or every inline is the empty string. Shared between the
 * text renderer (placeholder ghost-text branch), the shape renderer
 * (skip text paint when shape's body is empty), and the store
 * (`withShapeText` drops `data.text` again when an edit leaves the
 * body empty so OOXML round-trips don't carry empty `<p:txBody>`).
 */
export function isBlocksEmpty(blocks: Block[]): boolean {
  return (
    blocks.length === 0 ||
    blocks.every((b) => b.inlines.every((inline) => inline.text === ''))
  );
}
