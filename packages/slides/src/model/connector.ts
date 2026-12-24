import type { Effects, ElementBase, ShapeStroke, TextBody } from './element';

export type Endpoint =
  | { kind: 'free'; x: number; y: number }
  | { kind: 'attached'; elementId: string; siteIndex: number };

export type ConnectorRouting = 'straight' | 'elbow' | 'curved';

export type ArrowheadKind =
  | 'triangle' | 'triangle-open'
  | 'diamond'  | 'diamond-open'
  | 'circle'   | 'circle-open'
  | 'square'   | 'square-open';

export type ArrowheadSize = 'sm' | 'md' | 'lg';

export type ArrowheadStyle = {
  kind: ArrowheadKind;
  /** Length along the line. */
  size: ArrowheadSize;
  /**
   * Breadth across the line ↔ `<a:tailEnd w>`. Set on imported heads only, and
   * makes both dimensions multiples of the line's width, as in PowerPoint.
   * Absent ⇒ the app's fixed px sizes.
   */
  width?: ArrowheadSize;
  /**
   * Notched at the back ↔ `type="stealth"`. On `kind: 'triangle'` only, rather
   * than a kind of its own: a client that does not know it draws a triangle.
   */
  stealth?: boolean;
};

/**
 * Line-end arrowhead pair — `start` decorates the first anchor, `end` the
 * last. Shared by {@link ConnectorElement} and freeform `ShapeElement`s so
 * the renderer and PPTX round-trip treat both identically.
 */
export type ArrowheadPair = { start?: ArrowheadStyle; end?: ArrowheadStyle };

/**
 * The OOXML preset an imported elbow or curve was drawn with
 * (`bentConnector2..5`, `curvedConnector2..5`; `routing` says which family).
 * It is laid out between the two current ends, so it needs no frame of its own.
 * See `model/connector-preset.ts`; read it through `readConnectorPreset`.
 */
export type ConnectorPreset = {
  bends: 2 | 3 | 4 | 5;
  /** `adj1..` as in the file: 100000 is the whole box. Absent ⇒ 50000 each. */
  adj?: number[];
  /** Turn of the frame (radians): the line leaves along this axis. */
  angle?: number;
  /**
   * End minus start when the adjustments were written. It turns the ones
   * outside the box into a distance, and tells an untouched connector from one
   * whose ends moved since.
   */
  span: { x: number; y: number };
};

export type ConnectorElement = ElementBase & {
  type: 'connector';
  routing: ConnectorRouting;
  start: Endpoint;
  end: Endpoint;
  arrowheads: ArrowheadPair;
  stroke?: ShapeStroke;
  /** As on shapes; angles count in the slide, as the ends do. Read through `readEffects`. */
  effects?: Effects;
  /** As the `data.link` of other elements. */
  link?: string;
  hoverLink?: string;
  /** Sounds that go with either, or play alone. Read through `readSound`. */
  linkSound?: string;
  hoverSound?: string;
  /** Present only when the user manually dragged the elbow handle. */
  elbowBend?: number;
  /**
   * Curve-bend multiplier on `routeCurved`'s control-point distance.
   * Default (when undefined) is 1, matching the auto-routed look.
   * Persists in [0.1, 3] only when the user manually dragged the
   * curved-connector yellow-diamond handle.
   */
  curveBend?: number;
  /**
   * Stored preset geometry. Absent ⇒ routed from the ends' exit directions,
   * as a client that does not know the field does. Never beside a bend.
   */
  preset?: ConnectorPreset;
  /**
   * Optional text label, centred on the path midpoint over a knockout of
   * the theme background (FigJam / Miro / Visio). The same `TextBody`
   * shape and text bodies use, so the in-place rich-text editor is
   * reused unchanged. Absent ⇒ no label; the editor never stores an
   * empty one (clearing the text removes the field). Only `blocks` is
   * read: the label box is sized to its content, so autofit / anchor /
   * inset do not apply. See `view/canvas/connector-label.ts`.
   */
  label?: TextBody;
};
