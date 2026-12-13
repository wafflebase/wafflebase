import { DEFAULT_BLOCK_STYLE } from '@wafflebase/docs';
import type { Block, Inline, InlineStyle } from '@wafflebase/docs';
import type { Cell, RangeStylePatch, SheetChart } from '@wafflebase/sheets';
import { themedDeck } from '../../src/template/seed/builders';
import type {
  DocsDocument,
  SlidesDocument,
} from '../../src/yorkie/yorkie.types';

/**
 * The "Juniper Labs" demo workspace the App Store screenshots are taken in
 * (docs/design/app-store-screenshots.md). Data only; `seed-appstore-demo.ts`
 * writes it.
 *
 * Every time is an offset from the moment the seed runs, because the app
 * renders them relative to now ("12 minutes ago", "Today").
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const WORKSPACE = { name: 'Juniper Labs', slug: 'juniper-labs' };

/** The first user owns the workspace and is the one the screenshots sign in as. */
export const USERS = [
  { key: 'maya', username: 'Maya Chen', email: 'maya.chen@example.com' },
  {
    key: 'daniel',
    username: 'Daniel Okafor',
    email: 'daniel.okafor@example.com',
  },
  { key: 'priya', username: 'Priya Raman', email: 'priya.raman@example.com' },
  { key: 'lucas', username: 'Lucas Silva', email: 'lucas.silva@example.com' },
  { key: 'emma', username: 'Emma Novak', email: 'emma.novak@example.com' },
] as const;

export type UserKey = (typeof USERS)[number]['key'];

export const FOLDERS = [
  { name: 'Design', createdAgo: 24 * DAY },
  { name: 'Finance', createdAgo: 24 * DAY },
];

export type DemoDocumentKey = 'roadmap' | 'brief' | 'revenue' | 'other';

/**
 * The documents list, newest first. `updatedAgo` orders the list and reads as
 * "Modified"; `createdAgo` reads as "Created". Only the three documents the
 * screenshots open carry content; the rest are rows that fill the list.
 */
export const DOCUMENTS: Array<{
  key: DemoDocumentKey;
  title: string;
  type: 'sheet' | 'doc' | 'slides' | 'board' | 'note';
  author: UserKey;
  updatedAgo: number;
  createdAgo: number;
}> = [
  {
    key: 'roadmap',
    title: 'Q1 Product Roadmap',
    type: 'slides',
    author: 'maya',
    updatedAgo: 12 * MINUTE,
    createdAgo: 6 * DAY,
  },
  {
    key: 'brief',
    title: 'Mobile Editor Launch Brief',
    type: 'doc',
    author: 'priya',
    updatedAgo: 38 * MINUTE,
    createdAgo: 4 * DAY,
  },
  {
    key: 'revenue',
    title: 'Revenue by Region — H2',
    type: 'sheet',
    author: 'daniel',
    updatedAgo: 70 * MINUTE,
    createdAgo: 20 * DAY,
  },
  {
    key: 'other',
    title: 'Onboarding Flow Brainstorm',
    type: 'board',
    author: 'maya',
    updatedAgo: 3 * HOUR,
    createdAgo: 1 * DAY,
  },
  {
    key: 'other',
    title: 'Customer Interview Notes',
    type: 'note',
    author: 'emma',
    updatedAgo: 1 * DAY + 2 * HOUR,
    createdAgo: 6 * DAY,
  },
  {
    key: 'other',
    title: 'Brand Guidelines',
    type: 'doc',
    author: 'emma',
    updatedAgo: 2 * DAY + 4 * HOUR,
    createdAgo: 42 * DAY,
  },
  {
    key: 'other',
    title: 'Sprint 14 Retro',
    type: 'board',
    author: 'lucas',
    updatedAgo: 3 * DAY + 2 * HOUR,
    createdAgo: 5 * DAY,
  },
  {
    key: 'other',
    title: 'Hiring Plan 2027',
    type: 'sheet',
    author: 'lucas',
    updatedAgo: 8 * DAY,
    createdAgo: 23 * DAY,
  },
];

export const LAUNCH_CHANNEL = {
  name: 'launch',
  topic: 'Mobile editor GA · Feb 18',
  createdAgo: 10 * DAY,
};

/**
 * The `#launch` thread. `{brief}` in a body becomes a link to the brief, which
 * the chat renders as a document card. Messages are minutes apart and the
 * last one lands shortly before the roadmap's "12 minutes ago" edit.
 */
export const LAUNCH_MESSAGES: Array<{
  author: UserKey;
  ago: number;
  body: string;
  reactions: Array<[string, UserKey[]]>;
}> = [
  {
    author: 'priya',
    ago: 67 * MINUTE,
    body: 'Launch brief is ready for review: {brief}. Goals and timeline are final, open questions at the bottom.',
    reactions: [
      ['👍', ['maya', 'lucas']],
      ['👀', ['emma']],
    ],
  },
  {
    author: 'daniel',
    ago: 60 * MINUTE,
    body: 'Revenue sheet is updated through December. APAC grew **51.6%** over H2 — worth a mention in the launch email.',
    reactions: [['📈', ['priya', 'maya']]],
  },
  {
    author: 'lucas',
    ago: 52 * MINUTE,
    body: 'Perf build is on TestFlight. Median open time on an iPhone 13 is down to **0.8s** 🚀',
    reactions: [
      ['🎉', ['maya', 'priya', 'daniel']],
      ['🚀', ['emma']],
    ],
  },
  {
    author: 'maya',
    ago: 43 * MINUTE,
    body: 'Amazing work, everyone. I added a roadmap slide for the Feb 18 GA — can we walk through it at Thursday standup?',
    reactions: [
      ['👍', ['daniel']],
      ['✅', ['lucas']],
    ],
  },
  {
    author: 'emma',
    ago: 38 * MINUTE,
    body: 'Works for me. I will bring the three templates we want to feature.',
    reactions: [['🙏', ['maya']]],
  },
  {
    author: 'priya',
    ago: 28 * MINUTE,
    body: 'Perfect. Thursday 10:00 it is — I will share the beta feedback summary before then.',
    reactions: [['👍', ['daniel']]],
  },
];

/** `#launch` read positions (`lastReadSeq`); Maya, the viewer, is caught up. */
export const LAUNCH_LAST_READ: Record<UserKey, number> = {
  maya: 6,
  priya: 6,
  daniel: 2,
  lucas: 3,
  emma: 5,
};

/**
 * Maya's bell: one unread "joined the workspace" per teammate, which is what
 * the badge's 4 counts.
 */
export const NOTIFICATIONS_AGO = 10 * DAY;

// --------------------------------------------------------------------------
// Sheet: "Revenue by Region — H2"
// --------------------------------------------------------------------------

export const SHEET_TAB_NAME = 'Revenue';

const REVENUE: Array<[string, number, number, number]> = [
  ['Jul', 182400, 121300, 64200],
  ['Aug', 176900, 118600, 69800],
  ['Sep', 195300, 129900, 74100],
  ['Oct', 208700, 137200, 81500],
  ['Nov', 221500, 142800, 88900],
  ['Dec', 243800, 156400, 97300],
];

/**
 * A1-keyed cells. A formula cell carries its computed value too, as the
 * template catalogue's do: the grid shows `v` until it recalculates.
 */
export function sheetCells(): Record<string, Cell> {
  const cells: Record<string, Cell> = {};
  const put = (ref: string, v: string | number, f?: string) => {
    cells[ref] = f ? { v: String(v), f } : { v: String(v) };
  };
  ['Month', 'Americas', 'EMEA', 'APAC', 'Total'].forEach((h, i) =>
    put(`${'ABCDE'[i]}1`, h),
  );
  // Americas, EMEA, APAC and their total, per month.
  const values = REVENUE.map(([, am, emea, apac]) => [
    am,
    emea,
    apac,
    am + emea + apac,
  ]);
  REVENUE.forEach(([month], i) => {
    const row = i + 2;
    put(`A${row}`, month);
    values[i].slice(0, 3).forEach((v, c) => put(`${'BCD'[c]}${row}`, v));
    put(`E${row}`, values[i][3], `=SUM(B${row}:D${row})`);
  });
  put('A8', 'H2 total');
  put('A9', 'Growth');
  ['B', 'C', 'D', 'E'].forEach((col, c) => {
    const total = values.reduce((sum, v) => sum + v[c], 0);
    const growth = values[values.length - 1][c] / values[0][c] - 1;
    put(`${col}8`, total, `=SUM(${col}2:${col}7)`);
    put(`${col}9`, growth, `=${col}7/${col}2-1`);
  });
  return cells;
}

/** 1-based `{ r, c }` ranges, the shape the range-style layer stores. */
export const SHEET_RANGE_STYLES: RangeStylePatch[] = [
  {
    range: [
      { r: 2, c: 2 },
      { r: 8, c: 5 },
    ],
    style: { nf: 'currency', cu: 'USD', dp: 0 },
  },
  {
    range: [
      { r: 1, c: 1 },
      { r: 1, c: 5 },
    ],
    style: { b: true, bg: '#EDE1CC' },
  },
  {
    range: [
      { r: 1, c: 2 },
      { r: 1, c: 5 },
    ],
    style: { al: 'right' },
  },
  {
    range: [
      { r: 2, c: 5 },
      { r: 7, c: 5 },
    ],
    style: { b: true },
  },
  {
    range: [
      { r: 8, c: 1 },
      { r: 8, c: 5 },
    ],
    style: { b: true, bt: true },
  },
  {
    range: [
      { r: 9, c: 1 },
      { r: 9, c: 5 },
    ],
    style: { i: true, tc: '#8A6A4C' },
  },
  {
    range: [
      { r: 9, c: 2 },
      { r: 9, c: 5 },
    ],
    style: { nf: 'percent', dp: 1 },
  },
];

/** The chart under the table. `sourceTabId` is filled in with the tab's id. */
export function sheetChart(sourceTabId: string): SheetChart {
  return {
    id: 'chart-revenue',
    type: 'bar',
    title: 'Monthly revenue by region',
    sourceTabId,
    sourceRange: 'A1:D7',
    xAxisColumn: 'A',
    seriesColumns: ['B', 'C', 'D'],
    anchor: 'A11',
    offsetX: 5,
    offsetY: 4,
    width: 400,
    height: 280,
    legendPosition: 'bottom',
    showGridlines: true,
  };
}

// --------------------------------------------------------------------------
// Doc: "Mobile Editor Launch Brief"
// --------------------------------------------------------------------------

export function briefDocument(): DocsDocument {
  let n = 0;
  const t = (text: string, style: InlineStyle = {}): Inline => ({
    text,
    style,
  });
  const b = (text: string) => t(text, { bold: true });
  const sep = t('  ·  ');
  const blk = (
    type: Block['type'],
    inlines: string | Inline[],
    extra: Partial<Block> = {},
  ): Block => ({
    id: `block-demo-brief-${n++}`,
    type,
    inlines: typeof inlines === 'string' ? [t(inlines)] : inlines,
    style: { ...DEFAULT_BLOCK_STYLE },
    ...extra,
  });
  const h = (text: string) => blk('heading', text, { headingLevel: 1 });
  const li = (text: string) =>
    blk('list-item', text, { listKind: 'unordered', listLevel: 0 });

  return {
    blocks: [
      blk('title', 'Mobile Editor Launch Brief'),
      blk('paragraph', [
        b('Owner:'),
        t(' Priya Raman'),
        sep,
        b('Status:'),
        t(' '),
        t('In review', { color: '#1E8E3E' }),
        sep,
        b('Launch:'),
        t(' February 18'),
      ]),
      h('Summary'),
      blk('paragraph', [
        t(
          'Customers increasingly open documents from their phones between meetings. This release makes editing on mobile ',
        ),
        b('fast enough to feel native'),
        t(
          ': documents open in under one second, typing never drops a keystroke, and comments sync instantly across devices.',
        ),
      ]),
      h('Goals'),
      li('Cut median time-to-open on mobile from 2.4s to under 1s'),
      li('Raise weekly mobile editors from 21% to 30% of active users'),
      li('Ship with zero data-loss incidents during the beta'),
      h('What ships'),
      li('Incremental rendering for long documents and large sheets'),
      li('A redesigned toolbar that stays above the keyboard'),
      li('Offline edits that merge cleanly when the network returns'),
      h('Timeline'),
      blk('paragraph', [
        b('Jan 27'),
        t(' — internal dogfood'),
        sep,
        b('Feb 4'),
        t(' — public beta'),
        sep,
        b('Feb 18'),
        t(' — general availability'),
      ]),
      h('Open questions'),
      li(
        'Do we gate the new toolbar behind a setting for the first week? (Lucas)',
      ),
      li('Which three templates should we feature in the launch email? (Emma)'),
    ],
  };
}

// --------------------------------------------------------------------------
// Slides: "Q1 Product Roadmap"
// --------------------------------------------------------------------------

export function roadmapDeck(): SlidesDocument {
  return themedDeck('streamline', 'Q1 Product Roadmap', [
    [
      'title-slide',
      [
        ['Q1 Product Roadmap'],
        ['Juniper Labs · Product team · January review'],
      ],
      'gradient',
    ],
    [
      'title-body',
      [
        ['Where we landed in Q4'],
        [
          'Offline editing shipped to all customers on Dec 9',
          'Weekly active teams up 18% quarter over quarter',
          'Support tickets per 1,000 users down from 42 to 29',
        ],
      ],
      'sidebar',
    ],
    ['big-number', [['$1.24M'], ['Q4 revenue, 9% ahead of plan']], 'geo'],
    [
      'title-two-columns',
      [
        ['Q1 priorities'],
        [
          'Grow',
          'Self-serve team plans',
          'Template gallery v2',
          'Referral credits',
        ],
        [
          'Retain',
          'Faster mobile editing',
          'Admin audit log',
          'SSO for Business',
        ],
      ],
      'plain',
    ],
    [
      'title-body',
      [
        ['Milestones'],
        [
          'Jan 27 — Team plans beta with 20 design partners',
          'Feb 18 — Mobile editor performance release',
          'Mar 10 — SSO and audit log generally available',
          'Mar 31 — Q1 review and Q2 planning',
        ],
      ],
      'plain',
    ],
    ['section-header', [['Questions and discussion']], 'band'],
  ]);
}
