import { DEFAULT_BLOCK_STYLE } from '@wafflebase/docs';
import {
  SECTION_COLORS,
  STICKY_COLORS,
  STICKY_SIZE,
  buildSectionInit,
  buildStickyInit,
} from '@wafflebase/board';
import { computeConnectorFrame } from '@wafflebase/slides';
import type { ConnectorElement } from '@wafflebase/slides';
import type { SlidesElement } from '../../../../yorkie/yorkie.types';
import type { TemplateSeed } from '../../types';

/*
 * Diagram boards: a flowchart, a mind map, a kanban, an org chart, a
 * project timeline and a moodboard. Everything here is original to this
 * repository (see README.md).
 *
 * They share the visual grammar of `sections.ts` — board-factory sections
 * and stickies, the same title block, gutters and palettes — so the two
 * files read as one family.
 *
 * The diagram marks are the board's own objects, so they behave like the
 * ones a person draws: the flowchart's terminals and decision diamond, the
 * mind map's centre and the timeline's milestones are `shape` elements,
 * and every line is a `connector` attached to the two elements it joins,
 * so moving a sticky or a section drags its lines along. Connectors are
 * elbow-routed, in one ink and one width on every board, and end in an
 * arrowhead only where direction matters.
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
  inset?: number;
}

/**
 * A text box with an optional fill and border — a label, a colour swatch,
 * an image placeholder. Its autofit is off, so the frame stays the size it
 * is drawn at even with no text in it (a swatch).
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
    frame: { ...frame, rotation: 0 },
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

interface ShapeOptions {
  kind: 'roundRect' | 'diamond';
  fill: string;
  /** The `roundRect` corner, in OOXML thousandths of the short side. */
  corner?: number;
  lines?: Run[];
  inset?: number;
}

/**
 * A plain board shape — a terminal, a decision, the mind map's centre, a
 * milestone. It carries no `role` and no shadow, so a board client never
 * mistakes it for a sticky (`isStickyData`).
 */
function shape(
  id: string,
  frame: { x: number; y: number; w: number; h: number },
  o: ShapeOptions,
): SlidesElement {
  const pad = o.inset ?? 0;
  return {
    id,
    type: 'shape',
    frame: { ...frame, rotation: 0 },
    data: {
      kind: o.kind,
      ...(o.corner !== undefined ? { adjustments: [o.corner] } : {}),
      fill: { kind: 'srgb', value: o.fill },
      ...(o.lines?.length
        ? {
            text: {
              blocks: o.lines.map((run, i) =>
                paragraph(`${id}-p${i}`, run, 'center'),
              ),
              autofit: 'none',
              verticalAnchor: 'middle',
              inset: { left: pad, top: pad, right: pad, bottom: pad },
            },
          }
        : {}),
    },
  } as unknown as SlidesElement;
}

/**
 * Connection-site indices on a rect, round rect, section, sticky or
 * diamond: the four mid-edges (a diamond's vertices), N / E / S / W.
 */
const SITE = { n: 0, e: 1, s: 2, w: 3 } as const;
type Side = keyof typeof SITE;

interface LinkOptions {
  /** An arrowhead at the far end. */
  arrow?: boolean;
  /**
   * Where a Z-shaped elbow crosses, as a share of the way from start to
   * end (the router's default is halfway).
   */
  bend?: number;
}

/**
 * An elbow connector attached to `from`'s `fromSide` and `to`'s `toSide`.
 * Its frame is filled in by {@link withConnectorFrames} once every element
 * it can attach to exists.
 */
function link(
  id: string,
  [from, fromSide]: readonly [SlidesElement, Side],
  [to, toSide]: readonly [SlidesElement, Side],
  o: LinkOptions = {},
): SlidesElement {
  const c: ConnectorElement = {
    id,
    type: 'connector',
    frame: { x: 0, y: 0, w: 0, h: 0, rotation: 0 },
    routing: 'elbow',
    start: { kind: 'attached', elementId: from.id, siteIndex: SITE[fromSide] },
    end: { kind: 'attached', elementId: to.id, siteIndex: SITE[toSide] },
    arrowheads: o.arrow ? { end: { kind: 'triangle', size: 'lg' } } : {},
    stroke: { color: INK, width: LINE_W },
    ...(o.bend !== undefined ? { elbowBend: o.bend } : {}),
  };
  return c;
}

/**
 * Each connector's frame, the bounding box of its routed path — what
 * `YorkieBoardStore` stores when a person draws one, so the board's
 * content bounds (fit-to-screen, the thumbnail) include the lines.
 */
function withConnectorFrames(els: SlidesElement[]): SlidesElement[] {
  const byId = new Map(els.map((e) => [e.id, e]));
  return els.map((e) =>
    e.type === 'connector'
      ? { ...e, frame: computeConnectorFrame(e, byId) }
      : e,
  );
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
/** The terminals: a pill narrower and shorter than a sticky. */
const TERM_W = 136;
const TERM_H = 60;
/** A pill: the corner radius is half the short side. */
const PILL = 50000;

function flowchartElements(): SlidesElement[] {
  const w =
    SECTION_PAD * 2 + FLOW_COLS * STICKY_SIZE + (FLOW_COLS - 1) * FLOW_COL_GAP;
  const cell = (c: number, lane: number) => ({
    x: SECTION_PAD + c * FLOW_STRIDE,
    y: lane * FLOW_LANE_STRIDE + SECTION_HEAD,
  });
  const terminal = (id: string, c: number, lane: number, text: string) => {
    const { x, y } = cell(c, lane);
    return shape(
      id,
      {
        x: x + (STICKY_SIZE - TERM_W) / 2,
        y: y + (STICKY_SIZE - TERM_H) / 2,
        w: TERM_W,
        h: TERM_H,
      },
      {
        kind: 'roundRect',
        corner: PILL,
        fill: DARK,
        lines: [{ text, fontSize: 18, bold: true, color: ON_DARK }],
      },
    );
  };
  const step = (
    id: string,
    c: number,
    lane: number,
    color: StickyColor,
    text: string,
  ) => sticky(id, cell(c, lane).x, cell(c, lane).y, color, text);

  const lanes = [
    { key: 'requester', heading: 'Requester', color: 'blue' },
    { key: 'team', heading: 'Team', color: 'green' },
    { key: 'approver', heading: 'Approver', color: 'purple' },
  ] as const;

  const start = terminal('flow-start', 0, 0, 'Start');
  const done = terminal('flow-end', 4, 0, 'Done');
  // The decision: a diamond whose diagonals span one sticky, so its
  // vertices line up with the steps either side of it.
  const decision = shape(
    'flow-decision',
    { ...cell(2, 1), w: STICKY_SIZE, h: STICKY_SIZE },
    {
      kind: 'diamond',
      fill: byName(STICKY_COLORS, 'orange').value,
      lines: [{ text: 'Needs sign-off?', fontSize: 14, bold: true }],
    },
  );
  const submit = step('flow-submit', 1, 0, 'blue', 'Submit a request');
  const review = step('flow-review', 1, 1, 'green', 'Review the request');
  const work = step('flow-work', 3, 1, 'green', 'Do the work');
  const share = step('flow-share', 4, 1, 'green', 'Share the result');
  const signoff = step('flow-signoff', 2, 2, 'purple', 'Review and sign off');

  // The branch labels sit just past the diamond's vertex, off the line.
  const { x: dx, y: dy } = cell(2, 1);
  const half = STICKY_SIZE / 2;
  const arrow = { arrow: true };

  return withConnectorFrames([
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
    link('flow-c1', [start, 'e'], [submit, 'w'], arrow),
    link('flow-c2', [submit, 's'], [review, 'n'], arrow),
    link('flow-c3', [review, 'e'], [decision, 'w'], arrow),
    link('flow-c4', [decision, 'e'], [work, 'w'], arrow),
    link('flow-c5', [decision, 's'], [signoff, 'n'], arrow),
    // Signed off: right, then up into the work.
    link('flow-c6', [signoff, 'e'], [work, 's'], arrow),
    link('flow-c7', [work, 'e'], [share, 'w'], arrow),
    link('flow-c8', [share, 'n'], [done, 's'], arrow),
    label('flow-no', dx + STICKY_SIZE + 8, dy + half - 32, 40, 'No', 'left'),
    label(
      'flow-yes',
      dx + half + 12,
      dy + STICKY_SIZE + (FLOW_LANE_STRIDE - STICKY_SIZE) / 2 - 12,
      60,
      'Yes',
      'left',
    ),
    start,
    done,
    decision,
    submit,
    review,
    work,
    share,
    signoff,
  ]);
}

const processFlowchart = seed(
  'board-process-flowchart',
  'Process flowchart',
  'Map a process across the people who run it: swimlanes per role, steps as stickies, a decision diamond and arrows from start to done.',
  'work/diagram-framework',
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
  const at = (i: number) => ({ x: i < 3 ? 0 : rightX, y: (i % 3) * rowStride });

  const branches = MIND_BRANCHES.map((b, i) =>
    section(`mind-${b.key}`, at(i).x, at(i).y, bw, bh, b.heading, b.section),
  );
  const core = shape(
    'mind-core',
    { x: cx - CORE_W / 2, y: cy - CORE_H / 2, w: CORE_W, h: CORE_H },
    {
      kind: 'roundRect',
      corner: 20000,
      fill: DARK,
      inset: 8,
      lines: [
        { text: 'Central topic', fontSize: 28, bold: true, color: ON_DARK },
      ],
    },
  );

  return withConnectorFrames([
    ...branches,
    ...title(
      'mind-title',
      totalW,
      'Mind map',
      'Put the topic in the middle, then grow each branch outward with one thought per sticky.',
    ),
    // One line from the centre to each branch's facing edge; the elbows on
    // a side share one crossing, so the three read as a bracket.
    ...MIND_BRANCHES.map((b, i) =>
      i < 3
        ? link(`mind-to-${b.key}`, [core, 'w'], [branches[i], 'e'])
        : link(`mind-to-${b.key}`, [core, 'e'], [branches[i], 'w']),
    ),
    core,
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
  ]);
}

const mindMap = seed(
  'board-mind-map',
  'Mind map',
  'A central topic with six branches to grow outward: why it matters, who it is for, ideas, questions, risks and next steps.',
  'work/diagram-framework',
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

  const ceoBottom = SECTION_HEAD + STICKY_SIZE;
  const headX = (i: number) => i * stride + (teamW - STICKY_SIZE) / 2;
  const headY = teamY + SECTION_HEAD;
  const reportY = headY + STICKY_SIZE + ORG_ROW_GAP;
  const reportX = (i: number, j: number) =>
    i * stride + SECTION_PAD + j * (STICKY_SIZE + GAP);
  // The leader's lines cross in the middle of the gap between the tiers,
  // not halfway down to the leads, so the bus never touches a frame.
  const busY = leadH + ORG_TIER_GAP / 2;
  const busBend = (busY - ceoBottom) / (headY - ceoBottom);

  const ceo = sticky(
    'org-ceo-sticky',
    leadX + SECTION_PAD,
    SECTION_HEAD,
    'yellow',
    'Chief executive, <name>',
  );
  const teams = ORG_TEAMS.map((t, i) => ({
    t,
    lead: sticky(`org-${t.key}-lead`, headX(i), headY, t.color, t.lead),
    reports: t.reports.map((text, j) =>
      sticky(`org-${t.key}-report-${j}`, reportX(i, j), reportY, t.color, text),
    ),
  }));

  return withConnectorFrames([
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
    // Leader down to each lead, each lead down to their reports. Lines
    // from one sticky share a stem and a crossing, so they read as a tree.
    ...teams.flatMap(({ t, lead, reports }) => [
      link(`org-${t.key}-line`, [ceo, 's'], [lead, 'n'], { bend: busBend }),
      ...reports.map((r, j) =>
        link(`org-${t.key}-to-${j}`, [lead, 's'], [r, 'n']),
      ),
    ]),
    ceo,
    ...teams.flatMap(({ lead, reports }) => [lead, ...reports]),
  ]);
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
/** A milestone diamond's diagonal. */
const MILESTONE = 32;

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
  const last = TIMELINE_MILESTONES.length - 1;

  // The end marks sit inside the axis, their outer vertices flush with it.
  const marks = TIMELINE_MILESTONES.map((_, i) => {
    const x = markX(i);
    const left = i === 0 ? x : i === last ? x - MILESTONE : x - MILESTONE / 2;
    return shape(
      `timeline-mark-${i}`,
      { x: left, y: AXIS_Y - MILESTONE / 2, w: MILESTONE, h: MILESTONE },
      { kind: 'diamond', fill: DARK },
    );
  });

  return withConnectorFrames([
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
    // The axis: one line from each milestone to the next.
    ...marks
      .slice(1)
      .map((m, i) => link(`timeline-axis-${i}`, [marks[i], 'e'], [m, 'w'])),
    ...marks,
    ...TIMELINE_MILESTONES.flatMap((name, i) => {
      const x = markX(i);
      const align = i === 0 ? 'left' : i === last ? 'right' : 'center';
      const lx = i === 0 ? 0 : i === last ? x - labelW : x - labelW / 2;
      return [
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
  ]);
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
