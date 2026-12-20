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
 * Planning and strategy frameworks on a board: SWOT, a business model
 * board, an Eisenhower matrix, a stakeholder map, a RACI chart and a
 * customer journey map. The frameworks are generic; every layout and line
 * of prompt copy here was written for this repository (see README.md).
 *
 * They share `sections.ts`'s visual grammar so the board templates read as
 * one family: a title and brief above, titled sections on one spacing
 * rhythm, short prompt stickies in the section's colour, and blank
 * stickies to drag. The helpers are local copies of that file's private
 * ones (same constants, same `@wafflebase/board` factories), plus what
 * these frameworks need and the simpler boards do not: axis labels and
 * column headings beside a grid of sections.
 *
 * Sections come first in each element list, so they paint behind the
 * stickies on them.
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

/** Gutter between stickies inside a section. */
const GAP = 24;
/** Gutter between sections, across and down. */
const SECTION_GAP = 48;
/** Room above a section's first row for its title pill. */
const SECTION_HEAD = 72;
const SECTION_PAD = 40;
const STICKY_FONT_SIZE = 18;
/** One sticky plus its gutter: the grid every section is cut to. */
const STRIDE = STICKY_SIZE + GAP;

const TITLE_FONT_SIZE = 40;
const BRIEF_FONT_SIZE = 20;
const TITLE_H = 64;
const BRIEF_LINE_H = 30;
const BRIEF_EM_PER_CHAR = 0.6;
const TITLE_TO_BRIEF = 12;

/** Axis labels and column headings: a step below the title. */
const LABEL_FONT_SIZE = 22;
const LABEL_H = 34;
/** Column headings to the sections under them. */
const LABEL_GAP = 16;
/** Width of the gutter that holds row labels, left of x = 0. */
const ROW_LABEL_W = 240;

const TEXT_COLOR = { kind: 'role', role: 'text' } as const;
const SECONDARY_COLOR = { kind: 'role', role: 'textSecondary' } as const;

function paragraph(
  id: string,
  text: string,
  style: Record<string, unknown>,
  alignment: 'left' | 'center' | 'right' = 'left',
) {
  return {
    id,
    type: 'paragraph',
    style: { ...DEFAULT_BLOCK_STYLE, alignment },
    inlines: [{ text, style: { color: TEXT_COLOR, ...style } }],
  };
}

/** A one-line text element. */
function label(
  id: string,
  x: number,
  y: number,
  w: number,
  text: string,
  alignment: 'left' | 'center' | 'right',
  color: typeof TEXT_COLOR | typeof SECONDARY_COLOR = SECONDARY_COLOR,
): SlidesElement {
  return {
    id,
    type: 'text',
    frame: { x, y, w, h: LABEL_H, rotation: 0 },
    data: {
      blocks: [
        paragraph(
          `${id}-p`,
          text,
          { bold: true, fontSize: LABEL_FONT_SIZE, color },
          alignment,
        ),
      ],
    },
  } as SlidesElement;
}

/**
 * The board's title and brief, left-aligned at x = 0 and ending one
 * section gap above `top` (the first thing under it: a section, or a row
 * of column headings).
 */
function title(
  id: string,
  w: number,
  text: string,
  brief: string,
  top = 0,
): SlidesElement[] {
  const briefW = brief.length * BRIEF_EM_PER_CHAR * BRIEF_FONT_SIZE;
  const briefH = Math.ceil(briefW / w) * BRIEF_LINE_H;
  const y = top - (TITLE_H + TITLE_TO_BRIEF + briefH + SECTION_GAP);
  return [
    {
      id,
      type: 'text',
      frame: { x: 0, y, w, h: TITLE_H, rotation: 0 },
      data: {
        blocks: [
          paragraph(`${id}-p`, text, {
            bold: true,
            fontSize: TITLE_FONT_SIZE,
          }),
        ],
      },
    } as SlidesElement,
    {
      id: `${id}-brief`,
      type: 'text',
      frame: {
        x: 0,
        y: y + TITLE_H + TITLE_TO_BRIEF,
        w,
        h: briefH,
        rotation: 0,
      },
      data: {
        blocks: [
          paragraph(`${id}-brief-p`, brief, {
            fontSize: BRIEF_FONT_SIZE,
            color: SECONDARY_COLOR,
          }),
        ],
      },
    } as SlidesElement,
  ];
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function section(
  id: string,
  box: Box,
  heading: string,
  color: SectionColorName,
): SlidesElement {
  const init = buildSectionInit(box, {
    title: heading,
    color: byName(SECTION_COLORS, color),
  });
  return { ...init, id } as unknown as SlidesElement;
}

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

/** Width of a section that holds `cols` stickies side by side. */
function sectionWidth(cols: number): number {
  return SECTION_PAD * 2 + cols * STICKY_SIZE + (cols - 1) * GAP;
}

/** Height of a section that holds `rows` rows of stickies. */
function sectionHeight(rows: number): number {
  return SECTION_HEAD + SECTION_PAD + rows * STICKY_SIZE + (rows - 1) * GAP;
}

/**
 * Stickies laid out row-major in `box`, `cols` per row, under its title.
 * They start at the section's padding, as on every other board, so a
 * section wider than its stickies keeps its slack on the right, as room
 * to add more.
 */
function stickiesIn(
  prefix: string,
  box: Box,
  cols: number,
  color: StickyColor,
  texts: readonly string[],
): SlidesElement[] {
  return texts.map((text, i) =>
    sticky(
      `${prefix}-${i}`,
      box.x + SECTION_PAD + (i % cols) * STRIDE,
      box.y + SECTION_HEAD + Math.floor(i / cols) * STRIDE,
      color,
      text,
    ),
  );
}

/** One quadrant of a two-by-two: its section and the stickies seeded in it. */
interface Quadrant {
  key: string;
  heading: string;
  section: SectionColorName;
  sticky: StickyColor;
  texts: readonly string[];
}

/**
 * A two-by-two grid of sections at (x, y), each `cols` × `rows` stickies,
 * with column headings above it and row labels in the gutter to its left.
 * Quadrants are given top-left, top-right, bottom-left, bottom-right.
 * Returns the sections, the labels and the stickies separately so the
 * caller can keep every section ahead of every sticky.
 */
function twoByTwo(
  prefix: string,
  x: number,
  y: number,
  cols: number,
  rows: number,
  quadrants: readonly [Quadrant, Quadrant, Quadrant, Quadrant],
  columnLabels: readonly [string, string],
  rowLabels: readonly [string, string],
) {
  const w = sectionWidth(cols);
  const h = sectionHeight(rows);
  const boxAt = (i: number): Box => ({
    x: x + (i % 2) * (w + SECTION_GAP),
    y: y + Math.floor(i / 2) * (h + SECTION_GAP),
    w,
    h,
  });
  const sections = quadrants.map((q, i) =>
    section(`${prefix}-${q.key}`, boxAt(i), q.heading, q.section),
  );
  const labels = [
    ...columnLabels.map((text, i) =>
      label(
        `${prefix}-col-${i}`,
        x + i * (w + SECTION_GAP),
        y - LABEL_GAP - LABEL_H,
        w,
        text,
        'center',
      ),
    ),
    ...rowLabels.map((text, i) =>
      label(
        `${prefix}-row-${i}`,
        x - ROW_LABEL_W - GAP,
        y + i * (h + SECTION_GAP) + (h - LABEL_H) / 2,
        ROW_LABEL_W,
        text,
        'right',
      ),
    ),
  ];
  const stickies = quadrants.flatMap((q, i) =>
    stickiesIn(`${prefix}-${q.key}-sticky`, boxAt(i), cols, q.sticky, q.texts),
  );
  return {
    sections,
    labels,
    stickies,
    w: w * 2 + SECTION_GAP,
    h: h * 2 + SECTION_GAP,
  };
}

/** Where a two-by-two starts, leaving a row for its column headings. */
const GRID_TOP = LABEL_H + LABEL_GAP;

// --------------------------------------------------------------------------
// SWOT analysis
// --------------------------------------------------------------------------

function swotElements(): SlidesElement[] {
  const grid = twoByTwo(
    'swot',
    0,
    GRID_TOP,
    3,
    2,
    [
      {
        key: 'strengths',
        heading: 'Strengths',
        section: 'green',
        sticky: 'green',
        texts: [
          'What do we do better than anyone else?',
          'What do customers thank us for?',
          '',
        ],
      },
      {
        key: 'weaknesses',
        heading: 'Weaknesses',
        section: 'yellow',
        sticky: 'yellow',
        texts: [
          'Where do we fall short?',
          'What do we keep putting off fixing?',
          '',
        ],
      },
      {
        key: 'opportunities',
        heading: 'Opportunities',
        section: 'blue',
        sticky: 'blue',
        texts: [
          'Which trend could we ride?',
          'Which need is nobody meeting yet?',
          '',
        ],
      },
      {
        key: 'threats',
        heading: 'Threats',
        section: 'pink',
        sticky: 'pink',
        texts: [
          'What could a competitor do next?',
          'Which outside change would hurt us?',
          '',
        ],
      },
    ],
    ['Helps us', 'Holds us back'],
    ['Inside', 'Outside'],
  );
  const movesBox: Box = {
    x: 0,
    y: GRID_TOP + grid.h + SECTION_GAP,
    w: grid.w,
    h: sectionHeight(1),
  };
  return [
    ...grid.sections,
    section('swot-moves', movesBox, 'Next moves', 'purple'),
    ...title(
      'swot-title',
      grid.w,
      'SWOT analysis: <team or product>',
      'One point per sticky. Then pair them: which strength meets an opportunity, which weakness meets a threat?',
      0,
    ),
    ...grid.labels,
    ...grid.stickies,
    ...stickiesIn('swot-moves-sticky', movesBox, 6, 'purple', [
      'Move, owner, first step',
      '',
    ]),
  ];
}

const swotAnalysis: TemplateSeed = {
  slug: 'board-swot-analysis',
  title: 'SWOT analysis',
  description:
    'Strengths, weaknesses, opportunities and threats in four quadrants, split inside and outside, with prompt stickies and a row for the moves you take away.',
  category: 'work/diagram-framework',
  tags: ['swot', 'strategy', 'board', 'planning'],
  content: {
    kind: 'board',
    root: {
      meta: { title: 'SWOT analysis' },
      elements: swotElements(),
    },
  },
};

// --------------------------------------------------------------------------
// Business model board
// --------------------------------------------------------------------------

/*
 * Three bands read top to bottom as one story: who it is for and what
 * they get, how it is delivered, and how the money works. Each band is
 * as wide as the first, and its sections share the width.
 */

interface CanvasBlock {
  key: string;
  heading: string;
  section: SectionColorName;
  sticky: StickyColor;
  cols: number;
  texts: readonly string[];
}

const CANVAS_BANDS: readonly {
  rows: number;
  blocks: readonly CanvasBlock[];
}[] = [
  {
    rows: 2,
    blocks: [
      {
        key: 'value',
        heading: 'Value proposition',
        section: 'purple',
        sticky: 'purple',
        cols: 3,
        texts: [
          'What problem do we solve?',
          'Why pick us over the alternative?',
          'What does the customer gain?',
          '',
          '',
          '',
        ],
      },
      {
        key: 'segments',
        heading: 'Customer segments',
        section: 'blue',
        sticky: 'blue',
        cols: 2,
        texts: ['Who is it for?', 'Who pays, if not them?', '', ''],
      },
      {
        key: 'channels',
        heading: 'Channels',
        section: 'blue',
        sticky: 'blue',
        cols: 2,
        texts: ['How do they find us?', 'How do we deliver?', '', ''],
      },
      {
        key: 'relationships',
        heading: 'Customer relationships',
        section: 'blue',
        sticky: 'blue',
        cols: 2,
        texts: ['How do we keep them?', 'Self-serve or personal?', '', ''],
      },
    ],
  },
  {
    rows: 1,
    blocks: [
      {
        key: 'activities',
        heading: 'Key activities',
        section: 'green',
        sticky: 'green',
        cols: 3,
        texts: ['What must we do well every day?', '', ''],
      },
      {
        key: 'resources',
        heading: 'Key resources',
        section: 'green',
        sticky: 'green',
        cols: 3,
        texts: ['What can we not work without?', '', ''],
      },
      {
        key: 'partners',
        heading: 'Key partners',
        section: 'green',
        sticky: 'green',
        cols: 3,
        texts: ['Who do we rely on, and for what?', '', ''],
      },
    ],
  },
  {
    rows: 1,
    blocks: [
      {
        key: 'revenue',
        heading: 'Revenue streams',
        section: 'yellow',
        sticky: 'yellow',
        cols: 5,
        texts: ['What do customers pay for?', 'How and how often?', '', ''],
      },
      {
        key: 'costs',
        heading: 'Cost structure',
        section: 'pink',
        sticky: 'pink',
        cols: 5,
        texts: ['What costs the most?', 'Which costs grow with sales?', '', ''],
      },
    ],
  },
];

function canvasElements(): SlidesElement[] {
  const [first] = CANVAS_BANDS;
  const totalW =
    first.blocks.reduce((sum, b) => sum + sectionWidth(b.cols), 0) +
    (first.blocks.length - 1) * SECTION_GAP;
  const placed: { block: CanvasBlock; box: Box }[] = [];
  let y = 0;
  for (const band of CANVAS_BANDS) {
    const h = sectionHeight(band.rows);
    const natural = band.blocks.reduce((s, b) => s + sectionWidth(b.cols), 0);
    const slack = totalW - natural - (band.blocks.length - 1) * SECTION_GAP;
    // Spread the band's slack evenly; the last section takes the rounding.
    const extra = Math.floor(slack / band.blocks.length);
    let x = 0;
    band.blocks.forEach((block, i) => {
      const last = i === band.blocks.length - 1;
      const w = last ? totalW - x : sectionWidth(block.cols) + extra;
      placed.push({ block, box: { x, y, w, h } });
      x += w + SECTION_GAP;
    });
    y += h + SECTION_GAP;
  }
  return [
    ...placed.map(({ block, box }) =>
      section(`canvas-${block.key}`, box, block.heading, block.section),
    ),
    ...title(
      'canvas-title',
      totalW,
      'Business model board: <idea>',
      'Work top to bottom: who it is for and what they get, how you deliver it, then how the money works. Keep each sticky to one short claim you could test.',
    ),
    ...placed.flatMap(({ block, box }) =>
      stickiesIn(
        `canvas-${block.key}-sticky`,
        box,
        block.cols,
        block.sticky,
        block.texts,
      ),
    ),
  ];
}

const businessModelCanvas: TemplateSeed = {
  slug: 'board-business-model',
  title: 'Business model board',
  description:
    'Lay out a business on one board: value, customers, channels and relationships, then activities, resources and partners, then revenue and costs.',
  category: 'work/diagram-framework',
  tags: ['business model', 'strategy', 'board', 'startup'],
  content: {
    kind: 'board',
    root: {
      meta: { title: 'Business model board' },
      elements: canvasElements(),
    },
  },
};

// --------------------------------------------------------------------------
// Eisenhower matrix
// --------------------------------------------------------------------------

function eisenhowerElements(): SlidesElement[] {
  const inboxH = sectionHeight(1);
  const gridY = inboxH + SECTION_GAP + GRID_TOP;
  const grid = twoByTwo(
    'eisenhower',
    0,
    gridY,
    3,
    1,
    [
      {
        key: 'do',
        heading: 'Do now',
        section: 'pink',
        sticky: 'pink',
        texts: ['Due today or tomorrow, and it matters', ''],
      },
      {
        key: 'schedule',
        heading: 'Schedule',
        section: 'blue',
        sticky: 'blue',
        texts: ['Matters, but can wait: give it a date', ''],
      },
      {
        key: 'delegate',
        heading: 'Delegate',
        section: 'green',
        sticky: 'green',
        texts: ['Someone else can do it: name them', ''],
      },
      {
        key: 'drop',
        heading: 'Drop',
        section: 'purple',
        sticky: 'purple',
        texts: ['Neither urgent nor important: let it go', ''],
      },
    ],
    ['Urgent', 'Not urgent'],
    ['Important', 'Not important'],
  );
  const inboxBox: Box = { x: 0, y: 0, w: grid.w, h: inboxH };
  return [
    section('eisenhower-inbox', inboxBox, 'To sort', 'gray'),
    ...grid.sections,
    ...title(
      'eisenhower-title',
      grid.w,
      'Eisenhower matrix',
      'One task per sticky. Then drag each into a quadrant: is it urgent, and does it matter?',
    ),
    ...grid.labels,
    ...stickiesIn('eisenhower-inbox-sticky', inboxBox, 4, 'yellow', [
      'A task, and its deadline if it has one',
      '',
      '',
      '',
    ]),
    ...grid.stickies,
  ];
}

const eisenhowerMatrix: TemplateSeed = {
  slug: 'board-eisenhower-matrix',
  title: 'Eisenhower matrix',
  description:
    'Sort a to-do list by urgency and importance: a row to dump tasks into, then four quadrants to do now, schedule, delegate or drop.',
  category: 'work/diagram-framework',
  tags: ['prioritization', 'productivity', 'board', 'planning'],
  content: {
    kind: 'board',
    root: {
      meta: { title: 'Eisenhower matrix' },
      elements: eisenhowerElements(),
    },
  },
};

// --------------------------------------------------------------------------
// Stakeholder map
// --------------------------------------------------------------------------

function stakeholderElements(): SlidesElement[] {
  const grid = twoByTwo(
    'stakeholders',
    0,
    GRID_TOP,
    2,
    2,
    [
      {
        key: 'satisfy',
        heading: 'Keep satisfied',
        section: 'purple',
        sticky: 'purple',
        texts: ['Brief them before decisions that affect them', ''],
      },
      {
        key: 'manage',
        heading: 'Manage closely',
        section: 'blue',
        sticky: 'blue',
        texts: ['Involve them early and often', ''],
      },
      {
        key: 'monitor',
        heading: 'Monitor',
        section: 'yellow',
        sticky: 'yellow',
        texts: ['Check in now and then', ''],
      },
      {
        key: 'inform',
        heading: 'Keep informed',
        section: 'green',
        sticky: 'green',
        texts: ['Send regular updates', ''],
      },
    ],
    ['Low interest', 'High interest'],
    ['High influence', 'Low influence'],
  );
  const poolBox: Box = {
    x: grid.w + SECTION_GAP,
    y: GRID_TOP,
    w: sectionWidth(1),
    h: grid.h,
  };
  return [
    ...grid.sections,
    section('stakeholders-pool', poolBox, 'To place', 'gray'),
    ...title(
      'stakeholders-title',
      poolBox.x + poolBox.w,
      'Stakeholder map: <project>',
      'One person or group per sticky. Place each by how much they can sway the project, and how much they care about it.',
      0,
    ),
    ...grid.labels,
    ...grid.stickies,
    ...stickiesIn('stakeholders-pool-sticky', poolBox, 1, 'orange', [
      'Name, role, what they care about',
      '',
      '',
      '',
    ]),
  ];
}

const stakeholderMap: TemplateSeed = {
  slug: 'board-stakeholder-map',
  title: 'Stakeholder map',
  description:
    'Place the people around a project on an influence and interest grid, so you know who to involve closely and who just needs updates.',
  category: 'work/diagram-framework',
  tags: ['stakeholders', 'project', 'board', 'planning'],
  content: {
    kind: 'board',
    root: {
      meta: { title: 'Stakeholder map' },
      elements: stakeholderElements(),
    },
  },
};

// --------------------------------------------------------------------------
// RACI matrix
// --------------------------------------------------------------------------

/*
 * Columns, not cells: a work-item column, then one column per role, all
 * the same height so their sticky rows line up into the matrix. A key
 * along the bottom spells out the four letters in the colours the cells
 * use.
 */

const RACI = {
  R: { word: 'Responsible', color: 'blue', note: 'does the work' },
  A: {
    word: 'Accountable',
    color: 'pink',
    note: 'owns it, signs off',
  },
  C: { word: 'Consulted', color: 'green', note: 'asked before' },
  I: { word: 'Informed', color: 'purple', note: 'told after' },
} as const;
type RaciLetter = keyof typeof RACI;

const RACI_ITEMS = [
  'Write the launch plan',
  'Approve the budget',
  'Ship the release',
] as const;

/** Each role's letter for each work item above, in order. */
const RACI_ROLES: readonly {
  key: string;
  heading: string;
  cells: readonly RaciLetter[];
}[] = [
  { key: 'product', heading: 'Product', cells: ['A', 'R', 'A'] },
  { key: 'engineering', heading: 'Engineering', cells: ['C', 'C', 'R'] },
  { key: 'design', heading: 'Design', cells: ['R', 'I', 'C'] },
  { key: 'leadership', heading: 'Leadership', cells: ['I', 'A', 'I'] },
];

/** Rows in the matrix: the examples plus one blank to start from. */
const RACI_ROWS = RACI_ITEMS.length + 1;

function raciElements(): SlidesElement[] {
  const colW = sectionWidth(1);
  const itemsW = sectionWidth(1);
  const h = sectionHeight(RACI_ROWS);
  const itemsBox: Box = { x: 0, y: 0, w: itemsW, h };
  const roleBox = (i: number): Box => ({
    x: itemsW + SECTION_GAP + i * (colW + SECTION_GAP),
    y: 0,
    w: colW,
    h,
  });
  const totalW = itemsW + RACI_ROLES.length * (colW + SECTION_GAP);
  const keyBox: Box = {
    x: 0,
    y: h + SECTION_GAP,
    w: totalW,
    h: sectionHeight(1),
  };
  const letters = Object.keys(RACI) as RaciLetter[];
  return [
    section('raci-items', itemsBox, 'Work item', 'yellow'),
    ...RACI_ROLES.map((r, i) =>
      section(`raci-${r.key}`, roleBox(i), r.heading, 'gray'),
    ),
    section('raci-key', keyBox, 'Key', 'gray'),
    ...title(
      'raci-title',
      totalW,
      'RACI matrix: <project>',
      'One work item per row, one role per column. Give every row exactly one Accountable, and at least one Responsible.',
    ),
    ...stickiesIn('raci-items-sticky', itemsBox, 1, 'yellow', [
      ...RACI_ITEMS,
      '',
    ]),
    ...RACI_ROLES.flatMap((r, i) =>
      r.cells.map((letter, row) =>
        sticky(
          `raci-${r.key}-sticky-${row}`,
          roleBox(i).x + SECTION_PAD,
          SECTION_HEAD + row * STRIDE,
          RACI[letter].color,
          RACI[letter].word,
        ),
      ),
    ),
    ...letters.map((letter, i) =>
      sticky(
        `raci-key-sticky-${i}`,
        keyBox.x + SECTION_PAD + i * STRIDE,
        keyBox.y + SECTION_HEAD,
        RACI[letter].color,
        `${RACI[letter].word}: ${RACI[letter].note}`,
      ),
    ),
  ];
}

const raciMatrix: TemplateSeed = {
  slug: 'board-raci-matrix',
  title: 'RACI matrix',
  description:
    'Agree who does what: work items down the side, roles across the top, and colour-coded stickies for responsible, accountable, consulted and informed.',
  category: 'work/diagram-framework',
  tags: ['raci', 'roles', 'board', 'project'],
  content: {
    kind: 'board',
    root: {
      meta: { title: 'RACI matrix' },
      elements: raciElements(),
    },
  },
};

// --------------------------------------------------------------------------
// Customer journey map
// --------------------------------------------------------------------------

/*
 * Stages are columns: a neutral section each, renamed to fit the product.
 * Lanes are rows, named in the gutter to their left and told apart by
 * sticky colour, so reading down a column is one moment of the journey
 * and reading across a row is one thread through it.
 */

const JOURNEY_STAGES = [
  'Discover',
  'Compare',
  'Sign up',
  'First use',
  'Keep using',
] as const;

const JOURNEY_LANES: readonly {
  heading: string;
  sticky: StickyColor;
  prompt: string;
}[] = [
  { heading: 'Actions', sticky: 'blue', prompt: 'What do they do?' },
  {
    heading: 'Thoughts',
    sticky: 'purple',
    prompt: 'What are they asking themselves?',
  },
  {
    heading: 'Emotions',
    sticky: 'yellow',
    prompt: 'How do they feel: high, flat or low?',
  },
  { heading: 'Pain points', sticky: 'pink', prompt: 'What gets in their way?' },
  {
    heading: 'Opportunities',
    sticky: 'green',
    prompt: 'What could we do better here?',
  },
];

function journeyElements(): SlidesElement[] {
  const w = sectionWidth(1);
  const h = sectionHeight(JOURNEY_LANES.length);
  const stageBox = (i: number): Box => ({
    x: i * (w + SECTION_GAP),
    y: 0,
    w,
    h,
  });
  const totalW = JOURNEY_STAGES.length * (w + SECTION_GAP) - SECTION_GAP;
  return [
    ...JOURNEY_STAGES.map((stage, i) =>
      section(`journey-stage-${i}`, stageBox(i), stage, 'gray'),
    ),
    ...title(
      'journey-title',
      totalW,
      'Customer journey map: <persona>',
      'Rename the stages to fit your product, then walk one customer through them, lane by lane. The low points are where to start.',
    ),
    // Each lane's name sits level with its row of stickies.
    ...JOURNEY_LANES.map((lane, row) =>
      label(
        `journey-lane-${row}`,
        -ROW_LABEL_W - GAP,
        SECTION_HEAD + row * STRIDE + (STICKY_SIZE - LABEL_H) / 2,
        ROW_LABEL_W,
        lane.heading,
        'right',
      ),
    ),
    ...JOURNEY_STAGES.flatMap((_stage, i) =>
      JOURNEY_LANES.map((lane, row) =>
        sticky(
          `journey-stage-${i}-sticky-${row}`,
          stageBox(i).x + SECTION_PAD,
          SECTION_HEAD + row * STRIDE,
          lane.sticky,
          i === 0 ? lane.prompt : '',
        ),
      ),
    ),
  ];
}

const customerJourneyMap: TemplateSeed = {
  slug: 'board-customer-journey-map',
  title: 'Customer journey map',
  description:
    'Follow one customer from discovery to repeat use: stages across, and lanes for what they do, think and feel, where it hurts, and what to improve.',
  category: 'work/diagram-framework',
  tags: ['customer journey', 'ux', 'board', 'research'],
  content: {
    kind: 'board',
    root: {
      meta: { title: 'Customer journey map' },
      elements: journeyElements(),
    },
  },
};

/** This file's templates, in gallery order — `../index.ts` concatenates them. */
export const seeds: TemplateSeed[] = [
  swotAnalysis,
  businessModelCanvas,
  eisenhowerMatrix,
  stakeholderMap,
  raciMatrix,
  customerJourneyMap,
];
