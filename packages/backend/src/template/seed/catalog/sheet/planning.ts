import type { Cell, CellStyle } from '@wafflebase/sheets';
import {
  cell,
  colWidths,
  conditionalFormat,
  formula,
  money,
  moneyFormula,
  rows,
} from '../../builders';
import type { TemplateSeed } from '../../types';

/*
 * The same visual grammar as `core.ts`, so these seven read as one family
 * with the first seven. The constants are repeated rather than shared: each
 * family file owns its look, and both take their colours from the
 * formatting picker's swatches (`formatting-colors.ts`), so an extended
 * template can match them by hand. Every fill is light enough for the dark
 * theme's ink-flip to keep it readable without an explicit text colour.
 *
 * - Header: bold on the warm rule tone.
 * - Side block: cream wash, so a summary reads as a panel beside the data.
 * - Total: bold under a ruled top border. The one figure the sheet exists to
 *   produce (net profit, total due, the best option) also takes the header
 *   tone, so the eye lands there first.
 * - Note: italic in the picker's mid ink.
 * - Bar: the picker's apricot highlight, the timeline's only accent, drawn
 *   by a conditional format so it moves with the start week and length.
 * - Status: a conditional format, so the colour follows the word — leaf wash
 *   for done (Paid, an A), butter for part-way (Deposit, a D), the deeper
 *   berry for a fail — the strongest fill, so it outranks the butter. Ordinary values stay plain. No status rule sets a text colour, so
 *   the dark theme's ink-flip still applies.
 * - Widths: every column is sized to what it holds (`colWidths`), so labels
 *   read in full rather than trimmed to the default 100px.
 */
const HEAD_BG = '#E8DCC4';
const WASH_BG = '#FBF6EC';
const NOTE_TC = '#857060';
const BAR_BG = '#FAD7B0';
const GOOD_BG = '#E0EAD0';
const WARN_BG = '#FBE8A8';
const BAD_BG = '#F4C2C5';

/** Fill every cell in `ranges` that reads `word` (case-insensitive). */
const whenText = (id: string, ranges: string[], word: string, bg: string) =>
  conditionalFormat(id, ranges, 'textContains', { bg }, word);

/** Restyle a built cell, keeping its number format. */
const styled = (c: Cell, s: CellStyle): Cell => ({ ...c, s: { ...c.s, ...s } });

/** Header cell; `right` for a column of numbers, so it sits over them. */
const th = (v: string, right = false): Cell =>
  cell(v, { b: true, bg: HEAD_BG, ...(right ? { al: 'right' } : {}) });
const thr = (v: string): Cell => th(v, true);

/** The sum line: bold, ruled above. */
const total = (c: Cell): Cell => styled(c, { b: true, bt: true });

/** The sheet's answer: a total that also takes the header tone. */
const answer = (c: Cell): Cell => styled(c, { b: true, bg: HEAD_BG });

/** Body of a side block. */
const wash = (c: Cell): Cell => styled(c, { bg: WASH_BG });

/** A field name beside the value it labels. */
const label = (v: string): Cell => cell(v, { tc: NOTE_TC });

/** Guidance text. */
const note = (v: string): Cell => cell(v, { i: true, tc: NOTE_TC });

/** A derived figure read beside the table rather than as part of it. */
const aside = (c: Cell): Cell => styled(c, { i: true, tc: NOTE_TC });

/** The heading over a block of notes. */
const howTo = (v: string): Cell => cell(v, { b: true });

const pct = (f: string, v: string, dp = 0) =>
  formula(f, v, { nf: 'percent', dp });
const pctValue = (v: string) => cell(v, { nf: 'percent', dp: 0 });

/** Whole dollars, for statements where cents are noise. */
const dollars = (v: string) => styled(money(v), { dp: 0 });
const dollarsFormula = (f: string, v: string) =>
  styled(moneyFormula(f, v), { dp: 0 });

/** A cell ruled underneath, to close off a block of entry rows. */
const ruled = (c: Cell = cell('')): Cell => styled(c, { bb: true });

// --------------------------------------------------------------------------
// Project timeline
// --------------------------------------------------------------------------

const WEEK_COLS = ['E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];

/**
 * Where the bar rule applies: weeks 1–28 (E..AF) on rows 2–60, far past the
 * eight sample weeks and six tasks, so a longer plan colours itself.
 */
const BAR_RANGE = 'E2:AF60';
const BAR_MAX_WEEKS = 28;

/** What a week cell reads inside a task's span, and outside it. */
const IN_SPAN = '■';
const OFF_SPAN = '·';

/** The faint dot that marks an empty week, so the grid reads as a calendar. */
const DOT_TC = '#CFC3B0';

/**
 * A task row: name, start week, length, and a week cell per column that
 * works out whether its week falls inside the task.
 *
 * The bar is a conditional format over those cells (see `projectTimeline`),
 * not a fill, so it moves when Start week or Weeks change. The engine's rules
 * test a cell's own value, so the test lives in the cell: each one compares
 * its column's week number (row 1) with the row's start and end. Outside the
 * span it reads a faint dot rather than nothing — a formula's cached value is
 * never empty, so the preview never shows a blank where a value belongs.
 */
function timelineRow(
  row: number,
  task: string,
  start: number,
  weeks: number,
): Cell[] {
  const end = start + weeks - 1;
  const bar = WEEK_COLS.map((col, i) =>
    formula(
      `=IF(AND(${col}$1>=$B${row},${col}$1<=$D${row}),"${IN_SPAN}","${OFF_SPAN}")`,
      i + 1 >= start && i + 1 <= end ? IN_SPAN : OFF_SPAN,
      { al: 'center', tc: DOT_TC },
    ),
  );
  return [
    cell(task),
    cell(String(start)),
    cell(String(weeks)),
    formula(`=B${row}+C${row}-1`, String(end)),
    ...bar,
  ];
}

const projectTimeline: TemplateSeed = {
  slug: 'project-timeline',
  title: 'Project Timeline',
  description:
    'Lay out each phase by start week and length and see the plan as bars across the weeks. End weeks and the overall span work themselves out.',
  category: 'work/plan-roadmap',
  tags: ['timeline', 'gantt', 'planning', 'project'],
  content: {
    kind: 'sheet',
    tabName: 'Timeline',
    frozenRows: 1,
    // Narrow week columns, so a run of them reads as one bar.
    colWidths: colWidths({
      A: 150,
      B: 90,
      C: 80,
      D: 90,
      ...Object.fromEntries(WEEK_COLS.map((col) => [col, 40])),
    }),
    // The bar: an in-span cell takes the apricot fill, and its marker takes
    // the same colour so only the fill shows. Text colour is set on purpose
    // here — the marker must vanish into the bar in either theme. The rule
    // reaches well past the sample (BAR_RANGE) because copying cells does
    // not carry a rule with them: weeks or tasks added inside it get their
    // bars without touching the rule, and any cell without the marker —
    // blanks, dots, the Project line, the notes — never matches.
    conditionalFormats: [
      conditionalFormat(
        'timeline-bar',
        [BAR_RANGE],
        'textContains',
        { bg: BAR_BG, tc: BAR_BG },
        IN_SPAN,
      ),
    ],
    cells: {
      ...rows('A1', [
        [
          th('Task'),
          thr('Start week'),
          thr('Weeks'),
          thr('End week'),
          // Week numbers, not labels: every bar cell compares against them.
          ...WEEK_COLS.map((_, i) =>
            cell(String(i + 1), { b: true, bg: HEAD_BG, al: 'center' }),
          ),
        ],
        timelineRow(2, 'Discovery', 1, 2),
        timelineRow(3, 'Design', 2, 3),
        timelineRow(4, 'Build', 4, 4),
        timelineRow(5, 'Testing', 6, 2),
        timelineRow(6, 'Launch prep', 7, 2),
        timelineRow(7, 'Launch', 8, 1),
        [
          total(cell('Project')),
          total(formula('=MIN(B2:B7)', '1')),
          total(formula('=D8-B8+1', '8')),
          total(formula('=MAX(D2:D7)', '8')),
          ...WEEK_COLS.map(() => total(cell(''))),
        ],
      ]),
      ...rows('A10', [
        [howTo('How to use')],
        [
          note(
            'Set each task’s start week and length; its bar, End week and the Project line follow.',
          ),
        ],
        [
          note(
            `Longer project? Number more weeks past 8 in row 1 (up to ${BAR_MAX_WEEKS}) and copy the bar cells across.`,
          ),
        ],
      ]),
    },
  },
};

// --------------------------------------------------------------------------
// Purchase order
// --------------------------------------------------------------------------

const purchaseOrder: TemplateSeed = {
  slug: 'purchase-order',
  title: 'Purchase Order',
  description:
    'Order from a supplier on one page: who and where, what and how many, with shipping and tax added to the total for you.',
  category: 'operations/purchasing',
  tags: ['purchasing', 'procurement', 'orders', 'business'],
  content: {
    kind: 'sheet',
    tabName: 'Order',
    colWidths: colWidths({ A: 110, B: 160, C: 80, D: 110, E: 130 }),
    cells: {
      // The title rules off the page head, as wide as the item table.
      ...rows('A1', [
        [
          cell('PURCHASE ORDER', { b: true, bb: true }),
          ruled(),
          ruled(),
          ruled(),
          ruled(),
        ],
      ]),
      ...rows('A3', [
        [label('Vendor'), cell('<vendor name>')],
        [cell(''), cell('<address>')],
        [cell(''), cell('<email>')],
      ]),
      ...rows('D3', [
        [label('Ship to'), cell('<your company>')],
        [cell(''), cell('<address>')],
        [cell(''), cell('<contact>')],
      ]),
      ...rows('A7', [
        [label('PO no.'), cell('PO-1042')],
        [label('Ordered'), cell('2026-12-01')],
        [label('Deliver by'), cell('2026-12-15')],
      ]),
      ...rows('D7', [
        [label('Terms'), cell('Net 30')],
        [label('Ship via'), cell('Courier')],
      ]),
      ...rows('A11', [
        [
          th('Item no.'),
          th('Description'),
          thr('Qty'),
          thr('Unit price'),
          thr('Amount'),
        ],
        [
          cell('CH-210'),
          cell('Desk chair'),
          cell('4'),
          money('185'),
          moneyFormula('=C12*D12', '740'),
        ],
        [
          cell('MA-044'),
          cell('Monitor arm'),
          cell('4'),
          money('62'),
          moneyFormula('=C13*D13', '248'),
        ],
        [
          cell('DK-310'),
          cell('USB-C dock'),
          cell('4'),
          money('129'),
          moneyFormula('=C14*D14', '516'),
        ],
        [
          cell('CB-012'),
          cell('Cable kit'),
          cell('6'),
          money('14'),
          moneyFormula('=C15*D15', '84'),
        ],
        [cell(''), cell(''), cell(''), cell(''), cell('')],
        // Rule off the item rows, so the blank one reads as room for more.
        [ruled(), ruled(), ruled(), ruled(), ruled()],
      ]),
      ...rows('D18', [
        [
          styled(label('Subtotal'), { al: 'right' }),
          moneyFormula('=SUM(E12:E17)', '1588'),
        ],
        [styled(label('Shipping'), { al: 'right' }), money('45')],
        [
          styled(label('Tax (8%)'), { al: 'right' }),
          moneyFormula('=E18*0.08', '127.04'),
        ],
        [
          answer(cell('Total', { al: 'right' })),
          answer(moneyFormula('=E18+E19+E20', '1760.04')),
        ],
      ]),
      ...rows('A23', [
        [label('Approved by'), cell('<name>')],
        [],
        [note('Quote the PO number on every invoice and delivery note.')],
      ]),
    },
  },
};

// --------------------------------------------------------------------------
// Profit and loss
// --------------------------------------------------------------------------

const QUARTERS = ['B', 'C', 'D', 'E'] as const;

/** An input line: four quarters typed in, the year summed beside them. */
function plLine(row: number, name: string, q: number[]): Cell[] {
  const year = q.reduce((a, b) => a + b, 0);
  return [
    cell(name),
    ...q.map((v) => dollars(String(v))),
    dollarsFormula(`=SUM(B${row}:E${row})`, String(year)),
  ];
}

/** A derived line: the same formula across every quarter and the year. */
function plDerived(
  name: Cell,
  build: (col: string) => string,
  values: number[],
  wrap: (c: Cell) => Cell = (c) => c,
): Cell[] {
  return [
    wrap(name),
    ...[...QUARTERS, 'F'].map((col, i) =>
      wrap(dollarsFormula(build(col), String(values[i]))),
    ),
  ];
}

/** A margin line, read beside the statement. */
function plMargin(name: string, num: number, values: number[]): Cell[] {
  return [
    note(name),
    ...[...QUARTERS, 'F'].map((col, i) =>
      aside(pct(`=${col}${num}/${col}4`, String(values[i]), 1)),
    ),
  ];
}

const profitAndLoss: TemplateSeed = {
  slug: 'profit-and-loss-statement',
  title: 'Profit & Loss Statement',
  description:
    'A quarterly income statement: revenue, cost of sales and expenses in, gross profit, tax, net profit and margins out, with the year totalled beside.',
  category: 'finance/financial-model',
  tags: ['accounting', 'income', 'quarterly', 'formulas'],
  content: {
    kind: 'sheet',
    tabName: 'P&L',
    frozenRows: 1,
    colWidths: colWidths({ A: 150 }),
    cells: {
      ...rows('A1', [
        [
          th('Line item'),
          thr('Q1'),
          thr('Q2'),
          thr('Q3'),
          thr('Q4'),
          thr('Year'),
        ],
        plLine(2, 'Product sales', [48000, 52000, 55000, 61000]),
        plLine(3, 'Services', [12000, 13500, 14000, 15500]),
        plDerived(
          cell('Revenue'),
          (c) => `=SUM(${c}2:${c}3)`,
          [60000, 65500, 69000, 76500, 271000],
          total,
        ),
        plLine(5, 'Cost of sales', [21000, 23000, 24500, 27000]),
        plDerived(
          cell('Gross profit'),
          (c) => `=${c}4-${c}5`,
          [39000, 42500, 44500, 49500, 175500],
          total,
        ),
        plMargin(
          'Gross margin',
          6,
          [
            0.65, 0.648854961832061, 0.644927536231884, 0.6470588235294118,
            0.6476014760147601,
          ],
        ),
      ]),
      ...rows('A9', [
        plLine(9, 'Salaries', [18000, 18000, 19500, 19500]),
        plLine(10, 'Rent', [4500, 4500, 4500, 4500]),
        plLine(11, 'Marketing', [3000, 4200, 3800, 5000]),
        plLine(12, 'Software', [1200, 1200, 1300, 1300]),
        plLine(13, 'Other', [900, 750, 1100, 1000]),
        plDerived(
          cell('Expenses'),
          (c) => `=SUM(${c}9:${c}13)`,
          [27600, 28650, 30200, 31300, 117750],
          total,
        ),
      ]),
      ...rows('A16', [
        plDerived(
          cell('Pre-tax profit'),
          (c) => `=${c}6-${c}14`,
          [11400, 13850, 14300, 18200, 57750],
          total,
        ),
        // The year is the sum of the quarters' tax, not 25% of the year's
        // profit: a loss-making quarter pays none, so the two can differ.
        [
          cell('Tax (25%)'),
          ...QUARTERS.map((c, i) =>
            dollarsFormula(
              `=IF(${c}16>0,${c}16*0.25,0)`,
              String([2850, 3462.5, 3575, 4550][i]),
            ),
          ),
          dollarsFormula('=SUM(B17:E17)', '14437.5'),
        ],
        plDerived(
          cell('Net profit'),
          (c) => `=${c}16-${c}17`,
          [8550, 10387.5, 10725, 13650, 43312.5],
          answer,
        ),
        plMargin(
          'Net margin',
          18,
          [
            0.1425, 0.15858778625954198, 0.15543478260869564,
            0.1784313725490196, 0.15982472324723246,
          ],
        ),
      ]),
      ...rows('A21', [
        [howTo('How to use')],
        [
          note(
            'Type each quarter’s figures into the plain rows; bold rows and margins are worked out.',
          ),
        ],
        [
          note(
            'Another expense? Insert a row above Other and copy a Year formula into it.',
          ),
        ],
      ]),
    },
  },
};

// --------------------------------------------------------------------------
// Decision matrix
// --------------------------------------------------------------------------

const score = (f: string, v: string, s?: CellStyle) =>
  formula(f, v, { nf: 'number', dp: 2, ...s });

const decisionMatrix: TemplateSeed = {
  slug: 'decision-matrix',
  title: 'Decision Matrix',
  description:
    'Weigh what matters, score each option against it, and let the weighted totals rank them. Useful when the loudest opinion should not win by default.',
  category: 'work/diagram-framework',
  tags: ['decision', 'scoring', 'comparison', 'formulas'],
  content: {
    kind: 'sheet',
    tabName: 'Decision',
    frozenRows: 1,
    colWidths: colWidths({ A: 120, G: 120, H: 110 }),
    cells: {
      ...rows('A1', [
        [
          th('Criterion'),
          thr('Weight'),
          thr('Option A'),
          thr('Option B'),
          thr('Option C'),
        ],
        [cell('Cost'), pctValue('0.3'), cell('4'), cell('3'), cell('5')],
        [cell('Quality'), pctValue('0.25'), cell('3'), cell('5'), cell('3')],
        [cell('Speed'), pctValue('0.2'), cell('5'), cell('3'), cell('2')],
        [cell('Support'), pctValue('0.15'), cell('3'), cell('4'), cell('2')],
        [cell('Risk'), pctValue('0.1'), cell('4'), cell('4'), cell('3')],
        [
          total(cell('Score')),
          total(pct('=SUM(B2:B6)', '1')),
          total(score('=SUMPRODUCT($B$2:$B$6,C2:C6)', '3.8')),
          total(score('=SUMPRODUCT($B$2:$B$6,D2:D6)', '3.75')),
          total(score('=SUMPRODUCT($B$2:$B$6,E2:E6)', '3.25')),
        ],
        [
          note('Rank'),
          cell(''),
          aside(formula('=RANK(C7,$C$7:$E$7)', '1')),
          aside(formula('=RANK(D7,$C$7:$E$7)', '2')),
          aside(formula('=RANK(E7,$C$7:$E$7)', '3')),
        ],
      ]),
      ...rows('G1', [
        [th('Result'), th('')],
        [
          wash(cell('Best option')),
          answer(
            formula('=INDEX(C1:E1,MATCH(MAX(C7:E7),C7:E7,0))', 'Option A', {
              al: 'right',
            }),
          ),
        ],
        [
          wash(cell('Lead')),
          wash(score('=LARGE(C7:E7,1)-LARGE(C7:E7,2)', '0.05')),
        ],
      ]),
      ...rows('A10', [
        [howTo('How to use')],
        [
          note(
            'Score each option from 1 (poor) to 5 (strong) on every criterion.',
          ),
        ],
        [
          note(
            'Weights say how much each criterion matters; keep them at 100%.',
          ),
        ],
        [
          note(
            'A small lead means the call is close: revisit the weights before deciding.',
          ),
        ],
      ]),
    },
  },
};

// --------------------------------------------------------------------------
// Event budget
// --------------------------------------------------------------------------

const EVENT_ITEMS: [string, number, number, string][] = [
  ['Venue', 2500, 2500, 'Paid'],
  ['Catering', 3200, 3420, 'Deposit'],
  ['Drinks', 900, 840, 'Paid'],
  ['Decor', 400, 465, 'Paid'],
  ['AV & music', 650, 650, 'Deposit'],
  ['Photography', 800, 750, 'Quoted'],
  ['Invitations', 150, 132, 'Paid'],
  ['Contingency', 500, 0, '—'],
];

const eventBudget: TemplateSeed = {
  slug: 'event-budget',
  title: 'Event Budget',
  description:
    'Plan a party, launch or offsite against a fixed budget: estimate each cost, log what it really came to, and see what is left and the cost per guest.',
  category: 'personal/travel-events',
  tags: ['event', 'budget', 'party', 'planning'],
  content: {
    kind: 'sheet',
    tabName: 'Event',
    frozenRows: 1,
    colWidths: colWidths({ A: 140, B: 100, G: 110 }),
    // Paid is settled, Deposit still has a balance to pay; Quoted is not yet
    // committed and stays plain, like an unset status.
    conditionalFormats: [
      whenText('event-paid', ['B2:B9'], 'Paid', GOOD_BG),
      whenText('event-deposit', ['B2:B9'], 'Deposit', WARN_BG),
    ],
    cells: {
      ...rows('A1', [
        [
          th('Item'),
          th('Status'),
          thr('Estimate'),
          thr('Actual'),
          thr('Difference'),
        ],
        ...EVENT_ITEMS.map(([item, est, act, status], i) => [
          cell(item),
          cell(status),
          money(String(est)),
          money(String(act)),
          moneyFormula(`=C${i + 2}-D${i + 2}`, String(est - act)),
        ]),
        [
          total(cell('Total')),
          total(cell('')),
          total(moneyFormula('=SUM(C2:C9)', '9100')),
          total(moneyFormula('=SUM(D2:D9)', '8757')),
          total(moneyFormula('=SUM(E2:E9)', '343')),
        ],
      ]),
      ...rows('G1', [
        [th('Summary'), thr('')],
        [wash(cell('Budget')), wash(money('10000'))],
        [wash(cell('Spent')), wash(moneyFormula('=D10', '8757'))],
        [answer(cell('Left')), answer(moneyFormula('=H2-H3', '1243'))],
        [wash(cell('Guests')), wash(cell('80'))],
        [wash(cell('Per guest')), wash(moneyFormula('=H3/H5', '109.4625'))],
      ]),
      ...rows('A12', [
        [howTo('How to use')],
        [
          note(
            'A positive difference is under the estimate; negative is over.',
          ),
        ],
        [note('Set your budget and guest count in the summary.')],
        [
          note(
            'Mark each item Quoted, Deposit or Paid, so nothing is forgotten.',
          ),
        ],
      ]),
    },
  },
};

// --------------------------------------------------------------------------
// Savings goal tracker
// --------------------------------------------------------------------------

const BAR_STEPS = 10;
const GOALS: [string, number, number, number][] = [
  ['Emergency fund', 6000, 3850, 10],
  ['Holiday', 2400, 1200, 6],
  ['New laptop', 1800, 1650, 3],
  ['House deposit', 30000, 8400, 36],
];

/**
 * A text bar drawn from the Progress cell beside it, so it moves as Saved
 * changes — a conditional format could not: it colours a whole cell, never a
 * fraction of one.
 * Clamped to [0, 1]: the overall row is not capped, and once savings pass
 * the targets an unclamped count would ask REPT for a negative repeat.
 */
function progressBar(row: number, progress: number): Cell {
  const filled = Math.round(Math.min(1, Math.max(0, progress)) * BAR_STEPS);
  const n = `ROUND(MIN(1,MAX(0,G${row}))*${BAR_STEPS},0)`;
  return formula(
    `=REPT("█",${n})&REPT("░",${BAR_STEPS}-${n})`,
    '█'.repeat(filled) + '░'.repeat(BAR_STEPS - filled),
    { tc: NOTE_TC },
  );
}

function goalRow(
  row: number,
  [goal, target, saved, months]: [string, number, number, number],
): Cell[] {
  const left = Math.max(0, target - saved);
  const progress = Math.min(1, saved / target);
  return [
    cell(goal),
    money(String(target)),
    money(String(saved)),
    moneyFormula(`=MAX(0,B${row}-C${row})`, String(left)),
    cell(String(months)),
    moneyFormula(
      `=IF(E${row}>0,D${row}/E${row},0)`,
      String(months > 0 ? left / months : 0),
    ),
    pct(`=MIN(1,C${row}/B${row})`, String(progress)),
    progressBar(row, progress),
  ];
}

const savingsGoalTracker: TemplateSeed = {
  slug: 'savings-goal-tracker',
  title: 'Savings Goal Tracker',
  description:
    'Set a target and a deadline for each thing you are saving towards. See how far along each goal is and what to put aside every month to get there.',
  category: 'personal/personal-finance',
  tags: ['savings', 'goals', 'personal', 'formulas'],
  content: {
    kind: 'sheet',
    tabName: 'Savings',
    frozenRows: 1,
    colWidths: colWidths({ A: 140, E: 110, H: 120 }),
    cells: {
      ...rows('A1', [
        [
          th('Goal'),
          thr('Target'),
          thr('Saved'),
          thr('Remaining'),
          thr('Months left'),
          thr('Per month'),
          thr('Progress'),
          th(''),
        ],
        ...GOALS.map((g, i) => goalRow(i + 2, g)),
        [
          total(cell('Total')),
          total(moneyFormula('=SUM(B2:B5)', '40200')),
          total(moneyFormula('=SUM(C2:C5)', '15100')),
          total(moneyFormula('=SUM(D2:D5)', '25100')),
          total(cell('')),
          answer(total(moneyFormula('=SUM(F2:F5)', '1065'))),
          total(pct('=C6/B6', '0.3756218905472637')),
          total(progressBar(6, 15100 / 40200)),
        ],
      ]),
      ...rows('A8', [
        [howTo('How to use')],
        [note('Update Saved whenever you put money aside; the rest follows.')],
        [
          note(
            'Per month is what to set aside to reach the target by the deadline.',
          ),
        ],
        [note('Count Months left down by one at the start of each month.')],
      ]),
    },
  },
};

// --------------------------------------------------------------------------
// Grade book
// --------------------------------------------------------------------------

const ASSIGNMENTS: [string, string][] = [
  ['Homework', '0.15'],
  ['Quiz', '0.15'],
  ['Midterm', '0.2'],
  ['Project', '0.2'],
  ['Final', '0.3'],
];
const STUDENTS: [string, number[], string, string][] = [
  ['Student 1', [92, 88, 85, 94, 90], '89.8', 'B'],
  ['Student 2', [78, 72, 80, 85, 76], '78.3', 'C'],
  ['Student 3', [95, 97, 91, 96, 94], '94.4', 'A'],
  ['Student 4', [65, 70, 58, 72, 61], '64.55', 'D'],
  ['Student 5', [85, 90, 88, 82, 87], '86.35', 'B'],
  ['Student 6', [70, 64, 75, 80, 72], '72.7', 'C'],
];
const GRADES = ['A', 'B', 'C', 'D', 'F'];
const oneDp = (f: string, v: string, s?: CellStyle) =>
  formula(f, v, { nf: 'number', dp: 1, ...s });

const gradeBook: TemplateSeed = {
  slug: 'grade-book',
  title: 'Grade Book',
  description:
    'Record every student’s marks across the term. Weighted averages, letter grades and the class spread are calculated as you type.',
  category: 'education/classroom-admin',
  tags: ['grades', 'classroom', 'teachers', 'formulas'],
  content: {
    kind: 'sheet',
    tabName: 'Grades',
    frozenRows: 2,
    colWidths: colWidths({
      A: 120,
      B: 90,
      C: 90,
      D: 90,
      E: 90,
      F: 90,
      G: 90,
      H: 70,
      J: 80,
      K: 90,
    }),
    // Grades are single letters, so a substring test is an exact one. Only
    // the ends are coloured — an A, and the D and F that need a word — and
    // the summary's letters take the same colours, as a legend.
    conditionalFormats: [
      whenText('grade-a', ['H3:H200', 'J2'], 'A', GOOD_BG),
      whenText('grade-d', ['H3:H200', 'J5'], 'D', WARN_BG),
      whenText('grade-f', ['H3:H200', 'J6'], 'F', BAD_BG),
    ],
    cells: {
      ...rows('A1', [
        [
          th('Student'),
          ...ASSIGNMENTS.map(([name]) => thr(name)),
          thr('Average'),
          cell('Grade', { b: true, bg: HEAD_BG, al: 'center' }),
        ],
        // The weights ride under the header, frozen with it, so they stay
        // beside the marks they weigh however long the class list gets.
        [
          wash(note('Weight')),
          ...ASSIGNMENTS.map(([, w]) => wash(pctValue(w))),
          wash(pct('=SUM(B2:F2)', '1')),
          wash(cell('')),
        ],
        ...STUDENTS.map(([name, marks, avg, grade], i) => {
          const r = i + 3;
          return [
            cell(name),
            ...marks.map((m) => cell(String(m))),
            oneDp(`=SUMPRODUCT($B$2:$F$2,B${r}:F${r})`, avg, { b: true }),
            formula(
              `=IF(G${r}>=90,"A",IF(G${r}>=80,"B",IF(G${r}>=70,"C",IF(G${r}>=60,"D","F"))))`,
              grade,
              { al: 'center' },
            ),
          ];
        }),
        [
          total(cell('Average')),
          total(oneDp('=AVERAGE(B3:B8)', '80.83333333333333')),
          total(oneDp('=AVERAGE(C3:C8)', '80.16666666666667')),
          total(oneDp('=AVERAGE(D3:D8)', '79.5')),
          total(oneDp('=AVERAGE(E3:E8)', '84.83333333333333')),
          total(oneDp('=AVERAGE(F3:F8)', '80')),
          total(oneDp('=AVERAGE(G3:G8)', '81.01666666666667')),
          total(cell('')),
        ],
      ]),
      ...rows('J1', [
        [th('Grade'), thr('Students')],
        ...GRADES.map((g) => [
          wash(cell(g)),
          wash(
            formula(
              `=COUNTIF($H$3:$H$200,"${g}")`,
              String(STUDENTS.filter(([, , , s]) => s === g).length),
            ),
          ),
        ]),
      ]),
      ...rows('J8', [
        [note('A 90+, B 80+, C 70+, D 60+.')],
        [note('Weights must add to 100%.')],
      ]),
      ...rows('A11', [
        [howTo('How to use')],
        [note('Rename the assignments and set their weights in row 2.')],
        [
          note(
            'New student? Insert a row above Student 6 and copy its Average and Grade.',
          ),
        ],
      ]),
    },
  },
};

/** This file's templates, in gallery order — `../index.ts` concatenates them. */
export const seeds: TemplateSeed[] = [
  projectTimeline,
  purchaseOrder,
  profitAndLoss,
  decisionMatrix,
  eventBudget,
  savingsGoalTracker,
  gradeBook,
];
