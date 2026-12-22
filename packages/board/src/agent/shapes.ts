import {
  SLIDES_DEFAULT_TEXT_SIZE,
  generateId,
  makeDefaultSlidesTextBlock,
  type ElementInit,
  type Frame,
  type ShapeKind,
} from '@wafflebase/slides';

/**
 * Diagram shapes an agent can place on a board (`POST .../board/shapes`):
 * the flowchart vocabulary — process boxes, decisions, terminators, data
 * stores — out of the slides shape catalog the canvas's shape tool offers.
 */
export const AGENT_SHAPE_KINDS = [
  'rect',
  'roundRect',
  'ellipse',
  'diamond',
  'triangle',
  'hexagon',
  'parallelogram',
  'can',
  'cloud',
  'chevron',
  'rightArrow',
] as const satisfies readonly ShapeKind[];

export type AgentShapeKind = (typeof AGENT_SHAPE_KINDS)[number];

/** A new shape's footprint when the caller gives none, in board world px. */
export const DEFAULT_SHAPE_SIZE = { w: 240, h: 120 } as const;

/** A new shape's fill and border when the caller gives none. */
export const DEFAULT_SHAPE_FILL = '#FFFFFF';
export const DEFAULT_SHAPE_STROKE = '#1F2937';

type Block = ReturnType<typeof makeDefaultSlidesTextBlock>;
type InlineStyle = Block['inlines'][number]['style'];

/** Run-style overrides applied to every line {@link textBlocks} writes. */
export interface TextRunOptions {
  fontSize?: number;
  bold?: boolean;
  /** Text colour as `#RRGGBB`. */
  color?: string;
  /** Paragraph alignment. */
  alignment?: 'left' | 'center' | 'right';
}

/**
 * Paragraphs holding `text`, one per line, styled like `template` (the
 * element's current first paragraph and run, so a retext keeps the size,
 * colour and alignment someone chose) or, with none, like a fresh slides
 * text run. `opts` overrides the run / paragraph style on every line.
 */
export function textBlocks(
  text: string,
  template?: readonly Block[],
  opts: TextRunOptions = {},
): Block[] {
  const base = template?.[0] ?? makeDefaultSlidesTextBlock();
  const baseStyle: InlineStyle = base.inlines?.[0]?.style ?? {
    ...makeDefaultSlidesTextBlock().inlines[0].style,
  };
  return text.split('\n').map((line) => {
    const style: InlineStyle = { ...baseStyle };
    if (opts.fontSize !== undefined) style.fontSize = opts.fontSize;
    if (opts.bold !== undefined) style.bold = opts.bold;
    if (opts.color !== undefined) (style as { color?: unknown }).color = opts.color;
    return {
      ...base,
      id: generateId(),
      inlines: [{ text: line, style }],
      style: {
        ...base.style,
        ...(opts.alignment ? { alignment: opts.alignment } : {}),
      },
    } as Block;
  });
}

/** `blocks` with every run recoloured to `color` (`#RRGGBB`). */
export function recolorBlocks(blocks: readonly Block[], color: string): Block[] {
  return blocks.map(
    (b) =>
      ({
        ...b,
        inlines: (b.inlines ?? []).map((i) => ({ ...i, style: { ...i.style, color } })),
      }) as Block,
  );
}

export interface ShapeOptions {
  text?: string;
  /** Fill as `#RRGGBB`. */
  fill?: string;
  /** Border colour as `#RRGGBB`. */
  stroke?: string;
  textColor?: string;
  fontSize?: number;
  bold?: boolean;
}

/**
 * The `ElementInit` for a diagram shape filling `frame`: a solid fill, a
 * 2px border, and a centred, middle-anchored text body that shrinks to fit,
 * the way a flowchart box reads.
 */
export function buildShapeInit(
  kind: AgentShapeKind,
  frame: Omit<Frame, 'rotation'>,
  opts: ShapeOptions = {},
): ElementInit {
  return {
    type: 'shape',
    frame: { x: frame.x, y: frame.y, w: frame.w, h: frame.h, rotation: 0 },
    data: {
      kind,
      fill: { kind: 'srgb', value: opts.fill ?? DEFAULT_SHAPE_FILL },
      stroke: { color: opts.stroke ?? DEFAULT_SHAPE_STROKE, width: 2 },
      text: {
        blocks: textBlocks(opts.text ?? '', undefined, {
          fontSize: opts.fontSize ?? SLIDES_DEFAULT_TEXT_SIZE,
          bold: opts.bold,
          color: opts.textColor,
          alignment: 'center',
        }),
        verticalAnchor: 'middle',
        autofit: 'shrink',
      },
    },
  } as ElementInit;
}
