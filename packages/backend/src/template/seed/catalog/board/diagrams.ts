import { DEFAULT_BLOCK_STYLE } from '@wafflebase/docs';
import {
  SECTION_COLORS,
  STICKY_COLORS,
  STICKY_SIZE,
  buildSectionInit,
  buildStickyInit,
} from '@wafflebase/board';
import type { SlidesElement } from '../../../../yorkie/yorkie.types';
import type { TemplateSeed } from '../../types';

/*
 * Diagram boards: a flowchart, a mind map, a kanban, an org chart, a
 * project timeline and a moodboard. Everything here is original to this
 * repository (see README.md).
 *
 * They share the visual grammar of `sections.ts` — board-factory sections
 * and stickies, the same title block, gutters and palettes — so the two
 * files read as one family, and `boards.spec.ts` holds them to the same
 * rule: every element is a section, a sticky or a text box.
 *
 * The diagram marks are therefore text boxes. A text box carries a fill
 * and a border (`TextElement.data.fill` / `stroke`), so it draws the
 * flowchart's terminals and decision diamond, the mind map's centre, the
 * colour swatches and image placeholders, and — one line-width thin — the
 * connectors. Connectors run orthogonally, in one ink and one width on
 * every board, and end in a two-stroke chevron where direction matters.
 */

type StickyColor = 'yellow' | 'green' | 'blue' | 'pink' | 'orange' | 'purple';
type SectionColorName =
  | 'gray'
  | 'yellow'
  | 'green'
  | 'blue'
  | 'pink'
  | 'purple';

function byName<T extends { name: string }>(
  list: readonly T[],
  name: string,
): T {
  const found = list.find((c) => c.name.toLowerCase() === name);
  if (!found) throw new Error(`board template: unknown colour ${name}`);
  return found;
}

// The rhythm of `sections.ts`, repeated so the families line up.
const GAP = 24;
const SECTION_GAP = 48;
const SECTION_HEAD = 72;
const SECTION_PAD = 40;
const STICKY_FONT_SIZE = 18;
const TITLE_FONT_SIZE = 40;
const BRIEF_FONT_SIZE = 20;
const TITLE_H = 64;
const BRIEF_LINE_H = 30;
const BRIEF_EM_PER_CHAR = 0.6;
const TITLE_TO_BRIEF = 12;

const TEXT_COLOR = { kind: 'role', role: 'text' } as const;
const BRIEF_COLOR = { kind: 'role', role: 'textSecondary' } as const;

/** Connector ink: the gray section's border, so lines sit with the frames. */
const INK = '#71717A';
/** Connector width, thick enough to survive a gallery thumbnail. */
const LINE_W = 3;
/** Length of each stroke of an arrowhead chevron. */
const HEAD_LEN = 14;
/** The one dark fill: terminals, the mind map's centre, milestones. */
const DARK = '#27272A';
const ON_DARK = { kind: 'srgb', value: '#FFFFFF' } as const;

type Color = { kind: 'role'; role: string } | { kind: 'srgb'; value: string };

interface Run {
  text: string;
  fontSize: number;
  bold?: boolean;
  color?: Color;
  fontFamily?: string;
}

function paragraph(
  id: string,
  run: Run,
  alignment: 'left' | 'center' | 'right' = 'left',
) {
  const { text, color, ...style } = run;
  return {
    id,
    type: 'paragraph',
    style: { ...DEFAULT_BLOCK_STYLE, alignment },
    inlines: [{ text, style: { color: color ?? TEXT_COLOR, ...style } }],
  };
}

/** The title block of `sections.ts`: ends one section gap above y = 0. */
function title(
  id: string,
  w: number,
  text: string,
  brief?: string,
): SlidesElement[] {
  const briefW = brief ? brief.length * BRIEF_EM_PER_CHAR * BRIEF_FONT_SIZE : 0;
  const briefLines = Math.ceil(briefW / w);
  const briefH = briefLines * BRIEF_LINE_H;
  const briefBoxW =
    briefLines > 1 ? Math.min(w, Math.ceil(briefW / briefLines)) : w;
  const y = -(TITLE_H + (brief ? TITLE_TO_BRIEF + briefH : 0) + SECTION_GAP);
  const out: SlidesElement[] = [
    {
      id,
      type: 'text',
      frame: { x: 0, y, w, h: TITLE_H, rotation: 0 },
      data: {
        blocks: [
          paragraph(`${id}-p`, {
            text,
            bold: true,
            fontSize: TITLE_FONT_SIZE,
          }),
        ],
      },
    } as SlidesElement,
  ];
  if (brief) {
    out.push({
      id: `${id}-brief`,
      type: 'text',
      frame: {
        x: 0,
        y: y + TITLE_H + TITLE_TO_BRIEF,
        w: briefBoxW,
        h: briefH,
        rotation: 0,
      },
      data: {
        blocks: [
          paragraph(`${id}-brief-p`, {
            text: brief,
            fontSize: BRIEF_FONT_SIZE,
            color: BRIEF_COLOR,
          }),
        ],
      },
    } as SlidesElement);
  }
  return out;
}

function section(
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  heading: string,
  color: SectionColorName,
): SlidesElement {
  const init = buildSectionInit(
    { x, y, w, h },
    { title: heading, color: byName(SECTION_COLORS, color) },
  );
  return { ...init, id } as unknown as SlidesElement;
}

/** A sticky note whose top-left corner is (x, y). */
function sticky(
  id: string,
  x: number,
  y: number,
  color: StickyColor,
  text = '',
): SlidesElement {
  const init = buildStickyInit(
    byName(STICKY_COLORS, color).value,
    { x: x + STICKY_SIZE / 2, y: y + STICKY_SIZE / 2 },
    { text, fontSize: STICKY_FONT_SIZE },
  );
  return { ...init, id } as unknown as SlidesElement;
}

function sectionWidth(cols: number): number {
  return SECTION_PAD * 2 + cols * STICKY_SIZE + (cols - 1) * GAP;
}

function sectionHeight(rows: number): number {
  return SECTION_HEAD + SECTION_PAD + rows * STICKY_SIZE + (rows - 1) * GAP;
}

/** Stickies row-major inside the section at (sx, sy), `cols` per row. */
function stickiesIn(
  prefix: string,
  sx: number,
  sy: number,
  cols: number,
  color: StickyColor | readonly StickyColor[],
  texts: readonly string[],
): SlidesElement[] {
  return texts.map((text, i) =>
    sticky(
      `${prefix}-${i}`,
      sx + SECTION_PAD + (i % cols) * (STICKY_SIZE + GAP),
      sy + SECTION_HEAD + Math.floor(i / cols) * (STICKY_SIZE + GAP),
      typeof color === 'string' ? color : color[i],
      text,
    ),
  );
}

interface BoxOptions {
  /** One paragraph per entry, top to bottom. */
  lines?: Run[];
  align?: 'left' | 'center' | 'right';
  anchor?: 'top' | 'middle' | 'bottom';
  fill?: string;
  stroke?: { color: string; width: number; dash?: 'dashed' };
  rotation?: number;
  inset?: number;
}

/**
 * A text box with an optional fill and border — the diagram mark. Its
 * autofit is off, so the frame stays the size it is drawn at even with
 * no text in it (a connector, a swatch).
 */
function box(
  id: string,
  frame: { x: number; y: number; w: number; h: number },
  o: BoxOptions = {},
): SlidesElement {
  const lines = o.lines?.length ? o.lines : [{ text: '', fontSize: 16 }];
  const pad = o.inset ?? 0;
  return {
    id,
    type: 'text',
    frame: { ...frame, rotation: o.rotation ?? 0 },
    data: {
      blocks: lines.map((run, i) =>
        paragraph(`${id}-p${i}`, run, o.align ?? 'center'),
      ),
      autofit: 'none',
      verticalAnchor: o.anchor ?? 'middle',
      inset: { left: pad, top: pad, right: pad, bottom: pad },
      ...(o.fill ? { fill: { kind: 'srgb', value: o.fill } } : {}),
      ...(o.stroke ? { stroke: o.stroke } : {}),
    },
  } as unknown as SlidesElement;
}

type Point = readonly [number, number];

/** One straight, axis-aligned connector segment, square-capped. */
function segment(id: string, [x1, y1]: Point, [x2, y2]: Point): SlidesElement {
  if (x1 !== x2 && y1 !== y2) {
    throw new Error(`board template: ${id} is not axis-aligned`);
  }
  const h = LINE_W / 2;
  return box(
    id,
    {
      x: Math.min(x1, x2) - h,
      y: Math.min(y1, y2) - h,
      w: Math.abs(x2 - x1) + LINE_W,
      h: Math.abs(y2 - y1) + LINE_W,
    },
    { fill: INK },
  );
}

/**
 * An open chevron whose point is `tip`, pointing along the unit vector
 * (dx, dy): two strokes of the connector ink, each swept back 45°.
 */
function arrowhead(
  id: string,
  [tx, ty]: Point,
  [dx, dy]: Point,
): SlidesElement[] {
  return [1, -1].map((side, i) => {
    // The stroke runs from the tip back along -d, turned 45° either way.
    const c = Math.SQRT1_2;
    const bx = -dx * c - side * -dy * c;
    const by = -dy * c - side * dx * c;
    // Pull the centre in by half the stroke so its square end does not
    // overshoot the line's end.
    const reach = HEAD_LEN / 2 - LINE_W / 2;
    return box(
      `${id}-${i}`,
      {
        x: tx + bx * reach - HEAD_LEN / 2,
        y: ty + by * reach - LINE_W / 2,
        w: HEAD_LEN,
        h: LINE_W,
      },
      { fill: INK, rotation: Math.atan2(by, bx) },
    );
  });
}

/**
 * An orthogonal connector through `points`, with an arrowhead at the last
 * one unless `arrow` is false.
 */
function connector(
  id: string,
  points: readonly Point[],
  arrow = true,
): SlidesElement[] {
  const out: SlidesElement[] = [];
  for (let i = 1; i < points.length; i++) {
    out.push(segment(`${id}-s${i}`, points[i - 1], points[i]));
  }
  if (arrow) {
    const [ax, ay] = points[points.length - 2];
    const [bx, by] = points[points.length - 1];
    const len = Math.hypot(bx - ax, by - ay);
    out.push(
      ...arrowhead(`${id}-head`, [bx, by], [(bx - ax) / len, (by - ay) / len]),
    );
  }
  return out;
}

/** A small label set beside a connector. */
function label(
  id: string,
  x: number,
  y: number,
  w: number,
  text: string,
  align: 'left' | 'center' | 'right' = 'center',
): SlidesElement {
  return box(
    id,
    { x, y, w, h: 24 },
    {
      align,
      lines: [{ text, fontSize: 16, bold: true, color: BRIEF_COLOR }],
    },
  );
}

const seed = (
  slug: string,
  name: string,
  description: string,
  category: TemplateSeed['category'],
  tags: string[],
  boardTitle: string,
  elements: SlidesElement[],
): TemplateSeed => ({
  slug,
  title: name,
  description,
  category,
  tags,
  content: { kind: 'board', root: { meta: { title: boardTitle }, elements } },
});

// --------------------------------------------------------------------------
// Flowchart (swimlanes)
// --------------------------------------------------------------------------

/** Room between flowchart steps for an arrow. */
const FLOW_COL_GAP = 72;
const FLOW_STRIDE = STICKY_SIZE + FLOW_COL_GAP;
const FLOW_COLS = 5;
const FLOW_LANE_H = sectionHeight(1);
const FLOW_LANE_STRIDE = FLOW_LANE_H + SECTION_GAP;
/** The decision diamond's side; its diagonal spans one sticky. */
const DIAMOND = Math.round(STICKY_SIZE / Math.SQRT2);
const DIAMOND_R = STICKY_SIZE / 2;

function flowchartElements(): SlidesElement[] {
  const w =
    SECTION_PAD * 2 + FLOW_COLS * STICKY_SIZE + (FLOW_COLS - 1) * FLOW_COL_GAP;
  const cell = (c: number, lane: number) => ({
    x: SECTION_PAD + c * FLOW_STRIDE,
    y: lane * FLOW_LANE_STRIDE + SECTION_HEAD,
  });
  const centre = (c: number, lane: number): Point => [
    cell(c, lane).x + STICKY_SIZE / 2,
    cell(c, lane).y + STICKY_SIZE / 2,
  ];
  const right = (c: number, lane: number): number =>
    cell(c, lane).x + STICKY_SIZE;
  const left = (c: number, lane: number): number => cell(c, lane).x;
  const top = (c: number, lane: number): number => cell(c, lane).y;
  const bottom = (c: number, lane: number): number =>
    cell(c, lane).y + STICKY_SIZE;

  const TERM_W = 136;
  const TERM_H = 60;
  const terminal = (id: string, c: number, lane: number, text: string) => {
    const [cx, cy] = centre(c, lane);
    return box(
      id,
      { x: cx - TERM_W / 2, y: cy - TERM_H / 2, w: TERM_W, h: TERM_H },
      {
        fill: DARK,
        lines: [{ text, fontSize: 18, bold: true, color: ON_DARK }],
      },
    );
  };

  const [dx, dy] = centre(2, 1);
  const lanes = [
    { key: 'requester', heading: 'Requester', color: 'blue' },
    { key: 'team', heading: 'Team', color: 'green' },
    { key: 'approver', heading: 'Approver', color: 'purple' },
  ] as const;
  const mid = (a: number, b: number) => (a + b) / 2;

  return [
    ...lanes.map((l, i) =>
      section(
        `flow-${l.key}`,
        0,
        i * FLOW_LANE_STRIDE,
        w,
        FLOW_LANE_H,
        l.heading,
        l.color,
      ),
    ),
    ...title(
      'flow-title',
      w,
      'Process flowchart',
      'One lane per role: steps are stickies, the diamond is a decision. Follow the arrows from Start to Done.',
    ),
    // The decision: a square turned 45°, its text in an upright box on top.
    box(
      'flow-decision',
      { x: dx - DIAMOND / 2, y: dy - DIAMOND / 2, w: DIAMOND, h: DIAMOND },
      { fill: byName(STICKY_COLORS, 'orange').value, rotation: Math.PI / 4 },
    ),
    box(
      'flow-decision-text',
      { x: dx - 60, y: dy - 30, w: 120, h: 60 },
      { lines: [{ text: 'Needs sign-off?', fontSize: 16, bold: true }] },
    ),
    terminal('flow-start', 0, 0, 'Start'),
    terminal('flow-end', 4, 0, 'Done'),
    // Start → Submit.
    ...connector('flow-c1', [
      [centre(0, 0)[0] + TERM_W / 2, centre(0, 0)[1]],
      [left(1, 0), centre(1, 0)[1]],
    ]),
    // Submit ↓ Review.
    ...connector('flow-c2', [
      [centre(1, 0)[0], bottom(1, 0)],
      [centre(1, 1)[0], top(1, 1)],
    ]),
    // Review → decision.
    ...connector('flow-c3', [
      [right(1, 1), dy],
      [dx - DIAMOND_R, dy],
    ]),
    // No → Do the work.
    ...connector('flow-c4', [
      [dx + DIAMOND_R, dy],
      [left(3, 1), dy],
    ]),
    label('flow-no', dx + DIAMOND_R, dy - 32, FLOW_COL_GAP, 'No'),
    // Yes ↓ Sign off.
    ...connector('flow-c5', [
      [dx, dy + DIAMOND_R],
      [dx, top(2, 2)],
    ]),
    label(
      'flow-yes',
      dx + 12,
      mid(dy + DIAMOND_R, top(2, 2)) - 12,
      60,
      'Yes',
      'left',
    ),
    // Signed off → back up to Do the work.
    ...connector('flow-c6', [
      [right(2, 2), centre(2, 2)[1]],
      [centre(3, 1)[0], centre(2, 2)[1]],
      [centre(3, 1)[0], bottom(3, 1)],
    ]),
    // Do the work → Share.
    ...connector('flow-c7', [
      [right(3, 1), centre(3, 1)[1]],
      [left(4, 1), centre(4, 1)[1]],
    ]),
    // Share ↑ Done.
    ...connector('flow-c8', [
      [centre(4, 1)[0], top(4, 1)],
      [centre(4, 0)[0], centre(4, 0)[1] + TERM_H / 2],
    ]),
    sticky(
      'flow-submit',
      cell(1, 0).x,
      cell(1, 0).y,
      'blue',
      'Submit a request',
    ),
    sticky(
      'flow-review',
      cell(1, 1).x,
      cell(1, 1).y,
      'green',
      'Review the request',
    ),
    sticky('flow-work', cell(3, 1).x, cell(3, 1).y, 'green', 'Do the work'),
    sticky(
      'flow-share',
      cell(4, 1).x,
      cell(4, 1).y,
      'green',
      'Share the result',
    ),
    sticky(
      'flow-signoff',
      cell(2, 2).x,
      cell(2, 2).y,
      'purple',
      'Review and sign off',
    ),
  ];
}

const processFlowchart = seed(
  'board-process-flowchart',
  'Process flowchart',
  'Map a process across the people who run it: swimlanes per role, steps as stickies, a decision diamond and arrows from start to done.',
  'work/plan-roadmap',
  ['flowchart', 'process', 'board', 'diagram'],
  'Process flowchart',
  flowchartElements(),
);

// --------------------------------------------------------------------------
// Mind map
// --------------------------------------------------------------------------

const MIND_BRANCHES = [
  {
    key: 'why',
    heading: 'Why it matters',
    section: 'yellow',
    sticky: 'yellow',
    notes: ['The problem in one line', ''],
  },
  {
    key: 'who',
    heading: 'Who it is for',
    section: 'green',
    sticky: 'green',
    notes: ['The people it helps most', ''],
  },
  {
    key: 'ideas',
    heading: 'Ideas',
    section: 'blue',
    sticky: 'blue',
    notes: ['One idea per sticky', ''],
  },
  {
    key: 'questions',
    heading: 'Questions',
    section: 'purple',
    sticky: 'purple',
    notes: ['What do we not know yet?', ''],
  },
  {
    key: 'risks',
    heading: 'Risks',
    section: 'pink',
    sticky: 'pink',
    notes: ['What could go wrong?', ''],
  },
  {
    key: 'next',
    heading: 'Next steps',
    section: 'gray',
    sticky: 'orange',
    notes: ['First step, owner', ''],
  },
] as const;

function mindMapElements(): SlidesElement[] {
  const bw = sectionWidth(2);
  const bh = sectionHeight(1);
  const rowStride = bh + SECTION_GAP;
  const centreColW = 440;
  const rightX = bw + centreColW;
  const totalW = rightX + bw;
  const totalH = 3 * bh + 2 * SECTION_GAP;
  const cx = bw + centreColW / 2;
  const cy = totalH / 2;
  const CORE_W = 280;
  const CORE_H = 120;
  // A bracket halfway between the centre and each column of branches.
  const leftBus = bw + (centreColW - CORE_W) / 4;
  const rightBus = rightX - (centreColW - CORE_W) / 4;
  const rowY = (r: number) => r * rowStride + bh / 2;
  const at = (i: number) => ({ x: i < 3 ? 0 : rightX, y: (i % 3) * rowStride });

  return [
    ...MIND_BRANCHES.map((b, i) =>
      section(`mind-${b.key}`, at(i).x, at(i).y, bw, bh, b.heading, b.section),
    ),
    ...title(
      'mind-title',
      totalW,
      'Mind map',
      'Put the topic in the middle, then grow each branch outward with one thought per sticky.',
    ),
    // Bus lines: centre out to each bracket, bracket to each branch.
    ...connector(
      'mind-left',
      [
        [cx - CORE_W / 2, cy],
        [bw, cy],
      ],
      false,
    ),
    ...connector(
      'mind-right',
      [
        [cx + CORE_W / 2, cy],
        [rightX, cy],
      ],
      false,
    ),
    ...connector(
      'mind-left-bus',
      [
        [leftBus, rowY(0)],
        [leftBus, rowY(2)],
      ],
      false,
    ),
    ...connector(
      'mind-right-bus',
      [
        [rightBus, rowY(0)],
        [rightBus, rowY(2)],
      ],
      false,
    ),
    ...[0, 2].flatMap((r) => [
      ...connector(
        `mind-left-${r}`,
        [
          [leftBus, rowY(r)],
          [bw, rowY(r)],
        ],
        false,
      ),
      ...connector(
        `mind-right-${r}`,
        [
          [rightBus, rowY(r)],
          [rightX, rowY(r)],
        ],
        false,
      ),
    ]),
    box(
      'mind-core',
      { x: cx - CORE_W / 2, y: cy - CORE_H / 2, w: CORE_W, h: CORE_H },
      {
        fill: DARK,
        inset: 16,
        lines: [
          { text: 'Central topic', fontSize: 28, bold: true, color: ON_DARK },
        ],
      },
    ),
    ...MIND_BRANCHES.flatMap((b, i) =>
      stickiesIn(
        `mind-${b.key}-sticky`,
        at(i).x,
        at(i).y,
        2,
        b.sticky,
        b.notes,
      ),
    ),
  ];
}

const mindMap = seed(
  'board-mind-map',
  'Mind map',
  'A central topic with six branches to grow outward: why it matters, who it is for, ideas, questions, risks and next steps.',
  'work/retro-workshop',
  ['mind map', 'brainstorm', 'board', 'workshop'],
  'Mind map',
  mindMapElements(),
);

// --------------------------------------------------------------------------
// Kanban
// --------------------------------------------------------------------------

/*
 * The columns stay gray so the cards carry the colour, and the colour
 * means one thing: the kind of work (the brief is the legend).
 */
const KANBAN_COLUMNS: readonly {
  key: string;
  heading: string;
  cards: readonly (readonly [StickyColor, string])[];
}[] = [
  {
    key: 'todo',
    heading: 'To do',
    cards: [
      ['yellow', 'Sketch the settings page'],
      ['pink', 'Fix: export drops the last row'],
      ['blue', 'Update the team handbook'],
      ['yellow', 'Write the onboarding checklist'],
    ],
  },
  {
    key: 'doing',
    heading: 'Doing (limit 3)',
    cards: [
      ['yellow', 'Draft the launch email'],
      ['pink', 'Fix: sign-in link expires early'],
    ],
  },
  {
    key: 'review',
    heading: 'Review',
    cards: [['yellow', 'Build the new pricing page']],
  },
  {
    key: 'done',
    heading: 'Done',
    cards: [
      ['blue', 'Set up the project board'],
      ['yellow', 'Interview five customers'],
    ],
  },
];

function kanbanElements(): SlidesElement[] {
  const w = sectionWidth(1);
  const h = sectionHeight(4);
  const stride = w + SECTION_GAP;
  const totalW = KANBAN_COLUMNS.length * stride - SECTION_GAP;
  return [
    ...KANBAN_COLUMNS.map((c, i) =>
      section(`kanban-${c.key}`, i * stride, 0, w, h, c.heading, 'gray'),
    ),
    ...title(
      'kanban-title',
      totalW,
      'Kanban board',
      'Move cards left to right as work moves. Yellow is a feature, pink a bug, blue a chore.',
    ),
    ...KANBAN_COLUMNS.flatMap((c, i) =>
      stickiesIn(
        `kanban-${c.key}-card`,
        i * stride,
        0,
        1,
        c.cards.map(([color]) => color),
        c.cards.map(([, text]) => text),
      ),
    ),
  ];
}

const kanban = seed(
  'board-kanban',
  'Kanban board',
  'To do, doing, review and done columns with sample cards colour-coded by kind of work. Drag a card along as it moves.',
  'work/project-tracker',
  ['kanban', 'agile', 'board', 'tasks'],
  'Kanban board',
  kanbanElements(),
);

// --------------------------------------------------------------------------
// Org chart
// --------------------------------------------------------------------------

const ORG_TEAMS = [
  {
    key: 'product',
    heading: 'Product',
    color: 'blue',
    lead: 'Head of product, <name>',
    reports: ['Product designer, <name>', 'Product manager, <name>'],
  },
  {
    key: 'engineering',
    heading: 'Engineering',
    color: 'green',
    lead: 'Head of engineering, <name>',
    reports: ['Engineer, <name>', 'Engineer, <name>'],
  },
  {
    key: 'operations',
    heading: 'Operations',
    color: 'purple',
    lead: 'Head of operations, <name>',
    reports: ['Finance, <name>', 'People, <name>'],
  },
] as const;

/** Between a lead and their reports: room for the connector's elbow. */
const ORG_ROW_GAP = 72;
/** Between the leadership section and the teams: room for the bus. */
const ORG_TIER_GAP = 96;

function orgChartElements(): SlidesElement[] {
  const teamW = sectionWidth(2);
  const teamH = SECTION_HEAD + STICKY_SIZE * 2 + ORG_ROW_GAP + SECTION_PAD;
  const stride = teamW + SECTION_GAP;
  const totalW = ORG_TEAMS.length * stride - SECTION_GAP;
  const leadW = sectionWidth(1);
  const leadH = sectionHeight(1);
  const leadX = (totalW - leadW) / 2;
  const teamY = leadH + ORG_TIER_GAP;
  const half = STICKY_SIZE / 2;

  const ceoX = leadX + SECTION_PAD;
  const ceoBottom = SECTION_HEAD + STICKY_SIZE;
  const busY = leadH + ORG_TIER_GAP / 2;
  const headX = (i: number) => i * stride + (teamW - STICKY_SIZE) / 2;
  const headY = teamY + SECTION_HEAD;
  const reportY = headY + STICKY_SIZE + ORG_ROW_GAP;
  const reportX = (i: number, j: number) =>
    i * stride + SECTION_PAD + j * (STICKY_SIZE + GAP);

  return [
    section('org-leadership', leadX, 0, leadW, leadH, 'Leadership', 'yellow'),
    ...ORG_TEAMS.map((t, i) =>
      section(
        `org-${t.key}`,
        i * stride,
        teamY,
        teamW,
        teamH,
        t.heading,
        t.color,
      ),
    ),
    ...title(
      'org-title',
      totalW,
      'Org chart',
      'One sticky per person: role, then name. Copy a team to add another.',
    ),
    // Leader down to the bus, the bus across, and a drop to each lead.
    ...connector(
      'org-ceo',
      [
        [ceoX + half, ceoBottom],
        [ceoX + half, busY],
      ],
      false,
    ),
    ...connector(
      'org-bus',
      [
        [headX(0) + half, busY],
        [headX(2) + half, busY],
      ],
      false,
    ),
    ...ORG_TEAMS.flatMap((t, i) => {
      const x = headX(i) + half;
      const elbowY = headY + STICKY_SIZE + ORG_ROW_GAP / 2;
      return [
        ...connector(
          `org-${t.key}-drop`,
          [
            [x, busY],
            [x, headY],
          ],
          false,
        ),
        ...connector(
          `org-${t.key}-stem`,
          [
            [x, headY + STICKY_SIZE],
            [x, elbowY],
          ],
          false,
        ),
        ...connector(
          `org-${t.key}-bar`,
          [
            [reportX(i, 0) + half, elbowY],
            [reportX(i, 1) + half, elbowY],
          ],
          false,
        ),
        ...[0, 1].flatMap((j) =>
          connector(
            `org-${t.key}-to-${j}`,
            [
              [reportX(i, j) + half, elbowY],
              [reportX(i, j) + half, reportY],
            ],
            false,
          ),
        ),
      ];
    }),
    sticky(
      'org-ceo-sticky',
      ceoX,
      SECTION_HEAD,
      'yellow',
      'Chief executive, <name>',
    ),
    ...ORG_TEAMS.flatMap((t, i) => [
      sticky(`org-${t.key}-lead`, headX(i), headY, t.color, t.lead),
      ...t.reports.map((text, j) =>
        sticky(
          `org-${t.key}-report-${j}`,
          reportX(i, j),
          reportY,
          t.color,
          text,
        ),
      ),
    ]),
  ];
}

const orgChart = seed(
  'board-org-chart',
  'Org chart',
  'Who reports to whom, on a board: a leader, three teams with their leads and reports, and the lines between them.',
  'people/directory-org',
  ['org chart', 'team', 'board', 'people'],
  'Org chart',
  orgChartElements(),
);

// --------------------------------------------------------------------------
// Project timeline
// --------------------------------------------------------------------------

const TIMELINE_PHASES = [
  {
    key: 'discover',
    heading: 'Discover · weeks 1–2',
    color: 'blue',
    tasks: [
      'Interview users',
      'Review what exists',
      'Write the problem statement',
    ],
  },
  {
    key: 'define',
    heading: 'Define · weeks 3–4',
    color: 'purple',
    tasks: ['Agree on scope', 'Sketch the solution', 'Plan the milestones'],
  },
  {
    key: 'build',
    heading: 'Build · weeks 5–8',
    color: 'green',
    tasks: [
      'Build the first slice',
      'Test with five users',
      'Fix what they found',
      '',
    ],
  },
  {
    key: 'launch',
    heading: 'Launch · weeks 9–10',
    color: 'yellow',
    tasks: [
      'Beta with early customers',
      'Write the launch notes',
      'Launch and measure',
    ],
  },
] as const;

const TIMELINE_MILESTONES = [
  'Kickoff',
  'Scope agreed',
  'Build starts',
  'Beta',
  'Launch',
] as const;

/** Height of the band above the phases that carries the axis. */
const AXIS_BAND = 128;
const AXIS_Y = 60;
const MILESTONE = 22;

function timelineElements(): SlidesElement[] {
  const w = sectionWidth(2);
  const h = sectionHeight(2);
  const stride = w + SECTION_GAP;
  const totalW = TIMELINE_PHASES.length * stride - SECTION_GAP;
  const risksY = AXIS_BAND + h + SECTION_GAP;
  // A milestone at the start of each phase and one at the end.
  const markX = (i: number) =>
    i < TIMELINE_PHASES.length ? i * stride : totalW;
  const labelW = 200;
  /** Half a turned milestone's diagonal: how far its corner reaches. */
  const inset = (MILESTONE * Math.SQRT2) / 2;

  return [
    ...TIMELINE_PHASES.map((p, i) =>
      section(
        `timeline-${p.key}`,
        i * stride,
        AXIS_BAND,
        w,
        h,
        p.heading,
        p.color,
      ),
    ),
    section(
      'timeline-risks',
      0,
      risksY,
      totalW,
      sectionHeight(1),
      'Risks and dependencies',
      'pink',
    ),
    ...title(
      'timeline-title',
      totalW,
      'Project timeline',
      'Set the dates on each milestone, then list the work in its phase. Move a sticky to reschedule it.',
    ),
    ...connector(
      'timeline-axis',
      [
        [0, AXIS_Y],
        [totalW, AXIS_Y],
      ],
      false,
    ),
    ...TIMELINE_MILESTONES.flatMap((name, i) => {
      const x = markX(i);
      const first = i === 0;
      const last = i === TIMELINE_MILESTONES.length - 1;
      const align = first ? 'left' : last ? 'right' : 'center';
      const lx = first ? 0 : last ? x - labelW : x - labelW / 2;
      return [
        box(
          `timeline-mark-${i}`,
          {
            // The end marks sit inside the axis, their corners flush with it.
            x: x - MILESTONE / 2 + (first ? inset : last ? -inset : 0),
            y: AXIS_Y - MILESTONE / 2,
            w: MILESTONE,
            h: MILESTONE,
          },
          { fill: DARK, rotation: Math.PI / 4 },
        ),
        box(
          `timeline-mark-${i}-name`,
          { x: lx, y: 0, w: labelW, h: 28 },
          { align, lines: [{ text: name, fontSize: 18, bold: true }] },
        ),
        box(
          `timeline-mark-${i}-date`,
          { x: lx, y: AXIS_Y + 20, w: labelW, h: 24 },
          {
            align,
            lines: [{ text: '<date>', fontSize: 16, color: BRIEF_COLOR }],
          },
        ),
      ];
    }),
    ...TIMELINE_PHASES.flatMap((p, i) =>
      stickiesIn(
        `timeline-${p.key}-sticky`,
        i * stride,
        AXIS_BAND,
        2,
        p.color,
        p.tasks,
      ),
    ),
    ...stickiesIn('timeline-risks-sticky', 0, risksY, 8, 'pink', [
      'What could push a date?',
      'What do we need from other teams?',
      '',
    ]),
  ];
}

const projectTimeline = seed(
  'board-project-timeline',
  'Project timeline',
  'A project laid out left to right: milestones on a timeline, four phases of work beneath it, and a row for risks and dependencies.',
  'work/plan-roadmap',
  ['timeline', 'project', 'board', 'planning'],
  'Project timeline',
  timelineElements(),
);

// --------------------------------------------------------------------------
// Moodboard
// --------------------------------------------------------------------------

/** An original sample palette; each swatch is relabelled by its owner. */
const MOOD_SWATCHES = [
  { hex: '#2F3E46', name: 'Slate' },
  { hex: '#C8553D', name: 'Clay' },
  { hex: '#E9C46A', name: 'Ochre' },
  { hex: '#F4EFE6', name: 'Paper' },
] as const;

const MOOD_IMAGES = [
  { text: 'Texture close-up', hint: 'Drop an image here' },
  { text: 'Morning light', hint: 'Drop an image here' },
  { text: 'Hands at work', hint: 'Drop an image here' },
] as const;

const SERIF = 'Noto Serif KR';
const SANS = 'Inter';
const PLACEHOLDER_BORDER = '#A1A1AA';

function moodboardElements(): SlidesElement[] {
  const imgW = sectionWidth(3);
  const innerW = imgW - SECTION_PAD * 2;
  const heroH = 300;
  const smallH = 220;
  const smallW = (innerW - GAP) / 2;
  const imgH = SECTION_HEAD + heroH + GAP + smallH + SECTION_PAD;
  const sideX = imgW + SECTION_GAP;
  const sideW = sectionWidth(2);
  const sideInnerW = sideW - SECTION_PAD * 2;
  const swatchGap = 16;
  const swatchW = (sideInnerW - swatchGap * 3) / 4;
  const swatchH = 112;
  const paletteH = SECTION_HEAD + swatchH + 8 + 48 + SECTION_PAD;
  const typeY = paletteH + SECTION_GAP;
  const typeH = imgH - typeY;
  const totalW = sideX + sideW;
  const wordsY = imgH + SECTION_GAP;

  const placeholder = (
    i: number,
    frame: { x: number; y: number; w: number; h: number },
  ) =>
    box(`mood-image-${i}`, frame, {
      fill: '#FFFFFF',
      stroke: { color: PLACEHOLDER_BORDER, width: 2, dash: 'dashed' },
      lines: [
        { text: MOOD_IMAGES[i].text, fontSize: 18, bold: true },
        { text: MOOD_IMAGES[i].hint, fontSize: 16, color: BRIEF_COLOR },
      ],
    });
  const imgTop = SECTION_HEAD;
  const sx = sideX + SECTION_PAD;

  return [
    section('mood-imagery', 0, 0, imgW, imgH, 'Imagery', 'gray'),
    section('mood-palette', sideX, 0, sideW, paletteH, 'Palette', 'gray'),
    section('mood-type', sideX, typeY, sideW, typeH, 'Type', 'gray'),
    section(
      'mood-words',
      0,
      wordsY,
      totalW,
      sectionHeight(1),
      'Words',
      'yellow',
    ),
    ...title(
      'mood-title',
      totalW,
      'Moodboard',
      'Collect the look before you design it: images, colours, type and the words for the feeling.',
    ),
    placeholder(0, { x: SECTION_PAD, y: imgTop, w: innerW, h: heroH }),
    placeholder(1, {
      x: SECTION_PAD,
      y: imgTop + heroH + GAP,
      w: smallW,
      h: smallH,
    }),
    placeholder(2, {
      x: SECTION_PAD + smallW + GAP,
      y: imgTop + heroH + GAP,
      w: smallW,
      h: smallH,
    }),
    ...MOOD_SWATCHES.flatMap((s, i) => {
      const x = sx + i * (swatchW + swatchGap);
      return [
        box(
          `mood-swatch-${i}`,
          { x, y: SECTION_HEAD, w: swatchW, h: swatchH },
          // A hairline keeps the palest swatch from melting into the frame.
          { fill: s.hex, stroke: { color: '#D4D4D8', width: 1 } },
        ),
        box(
          `mood-swatch-${i}-label`,
          { x, y: SECTION_HEAD + swatchH + 8, w: swatchW, h: 48 },
          {
            align: 'left',
            anchor: 'top',
            lines: [
              { text: s.name, fontSize: 16, bold: true },
              { text: s.hex, fontSize: 14, color: BRIEF_COLOR },
            ],
          },
        ),
      ];
    }),
    box(
      'mood-type-display',
      { x: sx, y: typeY + SECTION_HEAD, w: 120, h: 96 },
      {
        align: 'left',
        lines: [{ text: 'Aa', fontSize: 72, bold: true, fontFamily: SERIF }],
      },
    ),
    box(
      'mood-type-display-label',
      { x: sx + 136, y: typeY + SECTION_HEAD, w: sideInnerW - 136, h: 96 },
      {
        align: 'left',
        lines: [
          { text: 'Headings', fontSize: 18, bold: true },
          { text: `${SERIF}, bold`, fontSize: 16, color: BRIEF_COLOR },
        ],
      },
    ),
    box(
      'mood-type-body',
      {
        x: sx,
        y: typeY + SECTION_HEAD + 96 + GAP,
        w: sideInnerW,
        h: typeH - SECTION_HEAD - 96 - GAP - SECTION_PAD,
      },
      {
        align: 'left',
        anchor: 'top',
        lines: [
          {
            text: 'Quiet, warm and plain-spoken. Body text sits at 18 px.',
            fontSize: 18,
            fontFamily: SANS,
          },
          { text: `Body: ${SANS}, regular`, fontSize: 16, color: BRIEF_COLOR },
        ],
      },
    ),
    ...stickiesIn('mood-word', 0, wordsY, 6, 'yellow', [
      'Calm',
      'Warm',
      'Tactile',
      'Unhurried',
      'One word per sticky',
    ]),
  ];
}

const moodboard = seed(
  'board-moodboard',
  'Moodboard',
  'Gather the look and feel of a project in one place: image placeholders, a colour palette, type specimens and the words that set the tone.',
  'design/moodboard',
  ['moodboard', 'design', 'board', 'brand'],
  'Moodboard',
  moodboardElements(),
);

/** This file's templates, in gallery order — `../index.ts` concatenates them. */
export const seeds: TemplateSeed[] = [
  processFlowchart,
  mindMap,
  kanban,
  orgChart,
  projectTimeline,
  moodboard,
];
