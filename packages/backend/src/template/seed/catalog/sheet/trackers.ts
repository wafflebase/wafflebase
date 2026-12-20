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
 * Trackers: sheets you keep adding rows to. They share `core.ts`'s visual
 * grammar so the gallery reads as one family — the constants are repeated
 * here rather than imported, so neither file's look depends on the other's.
 *
 * - Header: bold on the warm rule tone; numeric columns right-aligned, mark
 *   columns (P/A/L, x) centred over their marks.
 * - Side block: cream wash, so a summary reads as a panel.
 * - Total: bold under a ruled top border.
 * - Note: italic in the picker's mid ink.
 * - Form-style sheets (expense report, timesheet) open with a ruled title and
 *   label/value fields, like the invoice, and end on one highlighted figure.
 *
 * - Status: a conditional format, so the colour follows the value — a
 *   Reorder flag, an At-risk key result, a late mark. Good news takes the
 *   picker's leaf wash, a warning its butter, a problem its deeper berry (the
 *   strongest fill, so it outranks the butter beside it), and
 *   ordinary values stay plain. No rule sets a text colour (except Lost,
 *   which is muted in the note ink), so the dark theme's ink-flip still
 *   applies to every fill.
 * - Widths: each column is sized to what it holds (`colWidths`), so names
 *   and notes read in full.
 *
 * Every derived column is a live formula with its cached value beside it
 * (`trackers.spec.ts` re-derives each one from the sample rows).
 */
const HEAD_BG = '#E8DCC4';
const WASH_BG = '#FBF6EC';
const NOTE_TC = '#857060';
const GOOD_BG = '#E0EAD0';
const WARN_BG = '#FBE8A8';
const BAD_BG = '#F4C2C5';

/** Fill every cell in `ranges` that reads `word` (case-insensitive). */
const whenText = (id: string, ranges: string[], word: string, bg: string) =>
  conditionalFormat(id, ranges, 'textContains', { bg }, word);

/** Restyle a built cell, keeping its number format. */
const styled = (c: Cell, s: CellStyle): Cell => ({ ...c, s: { ...c.s, ...s } });

const th = (v: string, al?: 'right' | 'center'): Cell =>
  cell(v, { b: true, bg: HEAD_BG, ...(al ? { al } : {}) });
const thr = (v: string): Cell => th(v, 'right');
const thc = (v: string): Cell => th(v, 'center');

const total = (c: Cell): Cell => styled(c, { b: true, bt: true });
const wash = (c: Cell): Cell => styled(c, { bg: WASH_BG });
const label = (v: string): Cell => cell(v, { tc: NOTE_TC });
const note = (v: string): Cell => cell(v, { i: true, tc: NOTE_TC });

/** A right-aligned field name, read against the figure beside it. */
const rlabel = (v: string): Cell => cell(v, { tc: NOTE_TC, al: 'right' });

/** The one figure a form-style sheet exists to produce. */
const due = (c: Cell): Cell => styled(c, { b: true, bg: HEAD_BG });

/** A centred mark (P/A/L, x), so a row of them reads as a strip. */
const mark = (v: string): Cell => cell(v, { al: 'center' });

const PCT: CellStyle = { nf: 'percent', dp: 0 };
const pct = (f: string, v: string): Cell => formula(f, v, PCT);

/** A title ruled off across `width` columns. */
const titleRule = (text: string, width: number): (Cell | null)[] => [
  cell(text, { b: true, bb: true }),
  ...Array.from({ length: width - 1 }, () => cell('', { bb: true })),
];
const ruled = (width: number): Cell[] =>
  Array.from({ length: width }, () => cell('', { bb: true }));

// --------------------------------------------------------------------------
// Expense report
// --------------------------------------------------------------------------

const expenseItems: [string, string, string, string, string][] = [
  ['2026-11-03', 'Train to client', 'Travel', '84', 'Yes'],
  ['2026-11-03', 'Hotel, 1 night', 'Lodging', '160', 'Yes'],
  ['2026-11-04', 'Client lunch', 'Meals', '46', 'Yes'],
  ['2026-11-04', 'Airport taxi', 'Travel', '38', 'No'],
  ['2026-11-05', 'Event ticket', 'Other', '120', 'Yes'],
];

const byCategory = (category: string, row: number, v: string): Cell[] => [
  wash(cell(category)),
  wash(moneyFormula(`=SUMIF($C$8:$C$13,G${row},$D$8:$D$13)`, v)),
];

const expenseReport: TemplateSeed = {
  slug: 'expense-report',
  title: 'Expense Report',
  description:
    'Log a trip’s receipts line by line and get the total, a breakdown by category and what you are still owed after any advance.',
  category: 'finance/budget',
  tags: ['expenses', 'reimbursement', 'travel', 'formulas'],
  content: {
    kind: 'sheet',
    tabName: 'Expenses',
    colWidths: colWidths({ A: 100, B: 160, C: 100, D: 100, E: 120, G: 110 }),
    conditionalFormats: [
      whenText('expense-no-receipt', ['E8:E13'], 'No', BAD_BG),
    ],
    cells: {
      ...rows('A1', [titleRule('EXPENSE REPORT', 5)]),
      ...rows('A3', [
        [label('Employee'), cell('<name>')],
        [label('Department'), cell('<team>')],
        [label('Purpose'), cell('<trip or project>')],
      ]),
      ...rows('D3', [
        [label('Submitted'), cell('2026-11-07')],
        [label('Approver'), cell('<manager>')],
      ]),
      ...rows('A7', [
        [
          th('Date'),
          th('Description'),
          th('Category'),
          thr('Amount'),
          thc('Receipt'),
        ],
        ...expenseItems.map(([date, what, category, amount, receipt]) => [
          cell(date),
          cell(what),
          cell(category),
          money(amount),
          mark(receipt),
        ]),
        // A spare line, ruled off: room for one more item inside the SUM.
        ruled(5),
      ]),
      ...rows('C15', [
        [rlabel('Total'), moneyFormula('=SUM(D8:D13)', '448')],
        [rlabel('Advance'), money('200')],
        [
          due(cell('Owed to you', { al: 'right' })),
          due(moneyFormula('=D15-D16', '248')),
        ],
      ]),
      ...rows('G7', [
        [th('Category'), thr('Amount')],
        byCategory('Travel', 8, '122'),
        byCategory('Lodging', 9, '160'),
        byCategory('Meals', 10, '46'),
        byCategory('Other', 11, '120'),
        [
          wash(total(cell('Total'))),
          wash(total(moneyFormula('=SUM(H8:H11)', '448'))),
        ],
      ]),
      ...rows('G14', [
        [label('No receipt'), formula('=COUNTIF(E8:E13,"No")', '1')],
      ]),
      ...rows('A19', [
        [note('Attach a receipt for anything over $25.')],
        [
          note(
            'A category counts in the breakdown only if it matches one listed there exactly.',
          ),
        ],
      ]),
    },
  },
};

// --------------------------------------------------------------------------
// Inventory
// --------------------------------------------------------------------------

const stock: [string, string, string, number, number, number][] = [
  ['SKU-001', 'Paper, A4 box', 'Shelf A', 24, 10, 32],
  ['SKU-002', 'Toner, black', 'Shelf A', 3, 4, 85],
  ['SKU-003', 'Packing tape', 'Shelf B', 40, 15, 4],
  ['SKU-004', 'Boxes, medium', 'Shelf B', 12, 20, 2],
  ['SKU-005', 'Label rolls', 'Shelf C', 18, 6, 9],
];

const inventoryTracker: TemplateSeed = {
  slug: 'inventory-tracker',
  title: 'Inventory Tracker',
  description:
    'Keep stock levels, reorder points and unit costs in one list. Each item flags itself when it needs reordering, and the summary values what is on the shelf.',
  category: 'operations/inventory',
  tags: ['inventory', 'stock', 'reorder', 'formulas'],
  content: {
    kind: 'sheet',
    tabName: 'Stock',
    frozenRows: 1,
    colWidths: colWidths({ A: 90, B: 150, C: 90, H: 90, J: 120 }),
    conditionalFormats: [
      whenText('inventory-reorder', ['H2:H200', 'J3'], 'Reorder', BAD_BG),
    ],
    cells: {
      ...rows('A1', [
        [
          th('SKU'),
          th('Item'),
          th('Location'),
          thr('On hand'),
          thr('Reorder at'),
          thr('Unit cost'),
          thr('Stock value'),
          thc('Status'),
        ],
        ...stock.map(([sku, item, where, onHand, reorderAt, unit], i) => {
          const r = i + 2;
          return [
            cell(sku),
            cell(item),
            cell(where),
            cell(String(onHand)),
            cell(String(reorderAt)),
            money(String(unit)),
            moneyFormula(`=D${r}*F${r}`, String(onHand * unit)),
            formula(
              `=IF(D${r}<=E${r},"Reorder","OK")`,
              onHand <= reorderAt ? 'Reorder' : 'OK',
              { al: 'center' },
            ),
          ];
        }),
      ]),
      ...rows('J1', [
        [th('Summary'), thr('Total')],
        [wash(cell('Items')), wash(formula('=COUNTA(B2:B200)', '5'))],
        [
          wash(cell('To reorder')),
          wash(formula('=COUNTIF(H2:H200,"Reorder")', '2')),
        ],
        [
          wash(total(cell('Stock value'))),
          wash(total(moneyFormula('=SUM(G2:G200)', '1369'))),
        ],
      ]),
      ...rows('J6', [
        [note('Status reads Reorder once On hand is at or below Reorder at.')],
      ]),
    },
  },
};

// --------------------------------------------------------------------------
// Attendance
// --------------------------------------------------------------------------

const DAYS = ['Mon 2 Nov', 'Tue 3 Nov', 'Wed 4 Nov', 'Thu 5 Nov', 'Fri 6 Nov'];

const register: [string, string[], string][] = [
  ['Student 1', ['P', 'P', 'P', 'P', 'P'], '1'],
  ['Student 2', ['P', 'L', 'P', 'P', 'P'], '1'],
  ['Student 3', ['P', 'P', 'A', 'P', 'P'], '0.8'],
  ['Student 4', ['A', 'P', 'P', 'L', 'P'], '0.8'],
  ['Student 5', ['P', 'P', 'P', 'P', 'A'], '0.8'],
  ['Student 6', ['P', 'P', 'L', 'P', 'P'], '1'],
];

const countOf = (marks: string[], m: string) =>
  String(marks.filter((x) => x === m).length);

const attendanceSheet: TemplateSeed = {
  slug: 'attendance-sheet',
  title: 'Attendance Sheet',
  description:
    'Mark each student present, absent or late for the week. Every row totals itself, and the sheet works out each student’s attendance rate.',
  category: 'education/classroom-admin',
  tags: ['attendance', 'classroom', 'register'],
  content: {
    kind: 'sheet',
    tabName: 'Attendance',
    frozenRows: 1,
    colWidths: colWidths({
      A: 120,
      B: 90,
      C: 90,
      D: 90,
      E: 90,
      F: 90,
      G: 80,
      H: 80,
      I: 80,
      J: 90,
    }),
    // Marks are single letters, so a substring test is an exact one here.
    conditionalFormats: [
      whenText('attendance-absent', ['B2:F7'], 'A', BAD_BG),
      whenText('attendance-late', ['B2:F7'], 'L', WARN_BG),
    ],
    cells: {
      ...rows('A1', [
        [
          th('Student'),
          ...DAYS.map(thc),
          thr('Present'),
          thr('Absent'),
          thr('Late'),
          thr('Attended'),
        ],
        ...register.map(([name, marks, rate], i) => {
          const r = i + 2;
          return [
            cell(name),
            ...marks.map(mark),
            formula(`=COUNTIF(B${r}:F${r},"P")`, countOf(marks, 'P')),
            formula(`=COUNTIF(B${r}:F${r},"A")`, countOf(marks, 'A')),
            formula(`=COUNTIF(B${r}:F${r},"L")`, countOf(marks, 'L')),
            pct(`=(G${r}+I${r})/COUNTA(B${r}:F${r})`, rate),
          ];
        }),
      ]),
      ...rows('A9', [
        [
          total(cell('In class')),
          ...['B', 'C', 'D', 'E', 'F'].map((col, d) => {
            const day = register.map(([, marks]) => marks[d]);
            const present = day.filter((m) => m !== 'A').length;
            return total(
              styled(
                formula(
                  `=COUNTIF(${col}2:${col}7,"P")+COUNTIF(${col}2:${col}7,"L")`,
                  String(present),
                ),
                { al: 'center' },
              ),
            );
          }),
          total(formula('=SUM(G2:G7)', '24')),
          total(formula('=SUM(H2:H7)', '3')),
          total(formula('=SUM(I2:I7)', '3')),
          total(pct('=(G9+I9)/COUNTA(B2:F7)', '0.9')),
        ],
      ]),
      ...rows('A11', [
        [cell('Key', { b: true })],
        [note('P present · A absent · L late. Late still counts as attended.')],
        [
          note(
            'Duplicate the tab for each week and change the dates in the header.',
          ),
        ],
      ]),
    },
  },
};

// --------------------------------------------------------------------------
// Timesheet
// --------------------------------------------------------------------------

const week: [string, string, number][] = [
  ['Mon', '2026-11-02', 8],
  ['Tue', '2026-11-03', 9],
  ['Wed', '2026-11-04', 7.5],
  ['Thu', '2026-11-05', 8],
  ['Fri', '2026-11-06', 10],
];

const employeeTimesheet: TemplateSeed = {
  slug: 'employee-timesheet',
  title: 'Employee Timesheet',
  description:
    'Record a week’s hours day by day. Anything past eight hours a day is split out as overtime, and the pay is worked out at your hourly rate.',
  category: 'people/time-attendance',
  tags: ['timesheet', 'hours', 'payroll', 'formulas'],
  content: {
    kind: 'sheet',
    tabName: 'Timesheet',
    colWidths: colWidths({ A: 100, B: 110, C: 140, D: 110, E: 100, F: 110 }),
    // A day that ran into overtime, flagged where the overtime is.
    conditionalFormats: [
      conditionalFormat(
        'timesheet-overtime',
        ['F7:F11'],
        'greaterThan',
        { bg: WARN_BG },
        '0',
      ),
    ],
    cells: {
      ...rows('A1', [titleRule('TIMESHEET', 6)]),
      ...rows('A3', [
        [label('Employee'), cell('<name>')],
        [label('Manager'), cell('<manager>')],
      ]),
      ...rows('D3', [
        [label('Week of'), cell('2026-11-02')],
        [label('Hourly rate'), styled(money('40'), { al: 'left' })],
      ]),
      ...rows('A6', [
        [
          th('Day'),
          th('Date'),
          th('Project'),
          thr('Hours'),
          thr('Regular'),
          thr('Overtime'),
        ],
        ...week.map(([day, date, hours], i) => {
          const r = i + 7;
          return [
            cell(day),
            cell(date),
            cell('<project>'),
            cell(String(hours)),
            formula(`=MIN(D${r},8)`, String(Math.min(hours, 8))),
            formula(`=MAX(D${r}-8,0)`, String(Math.max(hours - 8, 0))),
          ];
        }),
        [
          total(cell('Total')),
          total(cell('')),
          total(cell('')),
          total(formula('=SUM(D7:D11)', '42.5')),
          total(formula('=SUM(E7:E11)', '39.5')),
          total(formula('=SUM(F7:F11)', '3')),
        ],
      ]),
      ...rows('E14', [
        [rlabel('Regular pay'), moneyFormula('=E12*$E$4', '1580')],
        [rlabel('Overtime pay'), moneyFormula('=F12*$E$4*1.5', '180')],
        [
          due(cell('Total pay', { al: 'right' })),
          due(moneyFormula('=F14+F15', '1760')),
        ],
      ]),
      ...rows('A18', [
        [note('Overtime is paid at 1.5× the hourly rate.')],
        [
          note(
            'A different daily threshold? Change the 8 in the Regular and Overtime formulas.',
          ),
        ],
      ]),
      ...rows('A21', [
        [label('Employee'), ...ruled(2)],
        [label('Approved by'), ...ruled(2)],
      ]),
    },
  },
};

// --------------------------------------------------------------------------
// OKRs
// --------------------------------------------------------------------------

/** An objective: a washed band across the table that groups its KRs. */
const objective = (text: string): Cell[] => [
  wash(cell(text, { b: true })),
  ...Array.from({ length: 6 }, () => wash(cell(''))),
];

const keyResult = (
  row: number,
  name: string,
  start: number,
  target: number,
  current: number,
): Cell[] => {
  const progress = Math.min(
    1,
    Math.max(0, (current - start) / (target - start)),
  );
  const status =
    progress >= 0.7 ? 'On track' : progress >= 0.4 ? 'At risk' : 'Off track';
  return [
    cell(name),
    cell('—'),
    cell(String(start)),
    cell(String(target)),
    cell(String(current)),
    pct(`=MIN(1,MAX(0,(E${row}-C${row})/(D${row}-C${row})))`, String(progress)),
    formula(
      `=IF(F${row}>=0.7,"On track",IF(F${row}>=0.4,"At risk","Off track"))`,
      status,
      { al: 'center' },
    ),
  ];
};

const okrTracker: TemplateSeed = {
  slug: 'okr-tracker',
  title: 'OKR Tracker',
  description:
    'Set each key result’s start and target, update the current value as the quarter goes, and read progress and status straight off the sheet.',
  category: 'work/plan-roadmap',
  tags: ['okr', 'goals', 'quarterly', 'formulas'],
  content: {
    kind: 'sheet',
    tabName: 'OKRs',
    frozenRows: 1,
    colWidths: colWidths({
      A: 190,
      B: 90,
      C: 80,
      D: 80,
      E: 80,
      F: 90,
      G: 100,
      I: 110,
    }),
    // `On track` is not a substring of `Off track`, so the three never
    // overlap. Each also colours its summary label, as a legend.
    conditionalFormats: [
      whenText('okr-on-track', ['G2:G100', 'I2'], 'On track', GOOD_BG),
      whenText('okr-at-risk', ['G2:G100', 'I3'], 'At risk', WARN_BG),
      whenText('okr-off-track', ['G2:G100', 'I4'], 'Off track', BAD_BG),
    ],
    cells: {
      ...rows('A1', [
        [
          th('Key result'),
          th('Owner'),
          thr('Start'),
          thr('Target'),
          thr('Current'),
          thr('Progress'),
          thc('Status'),
        ],
        objective('Objective 1: Grow adoption'),
        keyResult(3, 'Weekly active teams', 250, 400, 340),
        keyResult(4, 'Activation rate (%)', 40, 60, 55),
        keyResult(5, 'Referral sign-ups', 0, 50, 20),
        objective('Objective 2: Make setup faster'),
        keyResult(7, 'Minutes to set up', 30, 10, 18),
        keyResult(8, 'Setup support tickets', 120, 60, 102),
        keyResult(9, 'Guide pages published', 10, 30, 30),
      ]),
      ...rows('I1', [
        [th('Status'), thr('Count')],
        [
          wash(cell('On track')),
          wash(formula('=COUNTIF(G2:G100,"On track")', '2')),
        ],
        [
          wash(cell('At risk')),
          wash(formula('=COUNTIF(G2:G100,"At risk")', '3')),
        ],
        [
          wash(cell('Off track')),
          wash(formula('=COUNTIF(G2:G100,"Off track")', '1')),
        ],
        [
          wash(total(cell('Overall'))),
          wash(total(pct('=AVERAGE(F2:F100)', '0.6083333333333333'))),
        ],
      ]),
      ...rows('I7', [
        [
          note(
            'Progress counts from Start toward Target, so a metric meant to fall works too.',
          ),
        ],
        [note('70%+ on track · 40%+ at risk · else off track.')],
      ]),
    },
  },
};

// --------------------------------------------------------------------------
// Habits
// --------------------------------------------------------------------------

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_COLS = ['B', 'C', 'D', 'E', 'F', 'G', 'H'];

/** Seven days as a string: `x` done, `.` not. */
const habits: [string, string, number][] = [
  ['Walk 30 min', 'x.xx.x.', 5],
  ['Read 20 pages', 'xxxxxxx', 7],
  ['Drink water', 'xx.xxxx', 7],
  ['Stretch', '.x.x..x', 3],
  ['Journal', 'x..x.x.', 4],
];

const habitTracker: TemplateSeed = {
  slug: 'habit-tracker',
  title: 'Habit Tracker',
  description:
    'Mark off each habit day by day and see how close you came to your weekly goal for each one, and for the week as a whole.',
  category: 'personal/planner-journal',
  tags: ['habits', 'weekly', 'goals', 'personal'],
  content: {
    kind: 'sheet',
    tabName: 'Week',
    frozenRows: 1,
    // Narrow day columns, so a week of marks reads as one strip.
    colWidths: colWidths({
      A: 140,
      B: 52,
      C: 52,
      D: 52,
      E: 52,
      F: 52,
      G: 52,
      H: 52,
      I: 80,
      J: 80,
      K: 90,
    }),
    conditionalFormats: [whenText('habit-done', ['B2:H6'], 'x', GOOD_BG)],
    cells: {
      ...rows('A1', [
        [
          th('Habit'),
          ...WEEKDAYS.map(thc),
          thr('Done'),
          thr('Goal'),
          thr('Progress'),
        ],
        ...habits.map(([name, days, goal], i) => {
          const r = i + 2;
          const done = [...days].filter((d) => d === 'x').length;
          return [
            cell(name),
            ...[...days].map((d) => mark(d === 'x' ? 'x' : '')),
            formula(`=COUNTIF(B${r}:H${r},"x")`, String(done)),
            cell(String(goal)),
            pct(`=MIN(1,I${r}/J${r})`, String(Math.min(1, done / goal))),
          ];
        }),
      ]),
      ...rows('A8', [
        [
          total(cell('Done')),
          ...DAY_COLS.map((col, d) =>
            total(
              styled(
                formula(
                  `=COUNTIF(${col}2:${col}6,"x")`,
                  String(habits.filter(([, days]) => days[d] === 'x').length),
                ),
                { al: 'center' },
              ),
            ),
          ),
          total(formula('=SUM(I2:I6)', '23')),
          total(formula('=SUM(J2:J6)', '26')),
          total(pct('=MIN(1,I8/J8)', '0.8846153846153846')),
        ],
      ]),
      ...rows('A10', [
        [note('Type x on a day you kept the habit; leave it blank if not.')],
        [note('Duplicate the tab each Monday for a fresh week.')],
      ]),
    },
  },
};

// --------------------------------------------------------------------------
// Lead pipeline
// --------------------------------------------------------------------------

const STAGES: [string, number][] = [
  ['Lead', 0.1],
  ['Qualified', 0.25],
  ['Proposal', 0.5],
  ['Won', 1],
  ['Lost', 0],
];

const deals: [string, string, number, string, string][] = [
  ['Company A', 'Lead', 5000, '2026-12-02', 'Intro call'],
  ['Company B', 'Qualified', 12000, '2026-12-04', 'Send proposal'],
  ['Company C', 'Proposal', 8000, '2026-12-07', 'Review pricing'],
  ['Company D', 'Proposal', 20000, '2026-12-09', 'Chase signature'],
  ['Company E', 'Won', 6000, '2026-12-11', 'Kickoff meeting'],
  ['Company F', 'Lost', 4000, '2027-03-01', 'Check back next quarter'],
];

const chanceOf = (stage: string) => STAGES.find(([s]) => s === stage)?.[1] ?? 0;

const leadPipeline: TemplateSeed = {
  slug: 'lead-pipeline',
  title: 'Lead Pipeline',
  description:
    'A lightweight CRM: one row per deal with its stage, value and next step. The summary counts each stage and weights the pipeline into a forecast.',
  category: 'sales/pipeline-crm',
  tags: ['crm', 'sales', 'pipeline', 'formulas'],
  content: {
    kind: 'sheet',
    tabName: 'Pipeline',
    frozenRows: 1,
    colWidths: colWidths({
      A: 120,
      C: 100,
      F: 110,
      G: 200,
      I: 100,
      J: 90,
      K: 80,
    }),
    // A won deal takes the leaf wash; a lost one drops back to the note ink
    // rather than an alarm colour — it is history, not a problem.
    conditionalFormats: [
      whenText('pipeline-won', ['C2:C200', 'I5'], 'Won', GOOD_BG),
      conditionalFormat(
        'pipeline-lost',
        ['C2:C200', 'I6'],
        'textContains',
        { tc: NOTE_TC },
        'Lost',
      ),
    ],
    cells: {
      ...rows('A1', [
        [
          th('Company'),
          th('Contact'),
          th('Stage'),
          thr('Value'),
          thr('Weighted'),
          thc('Follow up'),
          th('Next step'),
        ],
        ...deals.map(([company, stage, value, date, next], i) => {
          const r = i + 2;
          return [
            cell(company),
            cell('<name>'),
            cell(stage),
            money(String(value)),
            moneyFormula(
              `=IFERROR(D${r}*VLOOKUP(C${r},$I$2:$J$6,2,FALSE),0)`,
              String(value * chanceOf(stage)),
            ),
            cell(date, { al: 'center' }),
            cell(next),
          ];
        }),
      ]),
      ...rows('I1', [
        [th('Stage'), thr('Chance'), thr('Deals'), thr('Value')],
        ...STAGES.map(([stage, chance], i) => {
          const r = i + 2;
          const inStage = deals.filter(([, s]) => s === stage);
          return [
            wash(cell(stage)),
            wash(cell(String(chance), PCT)),
            wash(
              formula(`=COUNTIF($C$2:$C$200,I${r})`, String(inStage.length)),
            ),
            wash(
              moneyFormula(
                `=SUMIF($C$2:$C$200,I${r},$D$2:$D$200)`,
                String(inStage.reduce((acc, [, , v]) => acc + v, 0)),
              ),
            ),
          ];
        }),
        [
          wash(total(cell('Total'))),
          wash(total(cell(''))),
          wash(total(formula('=SUM(K2:K6)', '6'))),
          wash(total(moneyFormula('=SUM(L2:L6)', '55000'))),
        ],
        [
          wash(cell('Forecast', { b: true })),
          wash(cell('')),
          wash(cell('')),
          wash(styled(moneyFormula('=SUM(E2:E200)', '23500'), { b: true })),
        ],
      ]),
      ...rows('I10', [
        [note('Forecast: each deal’s value times its stage’s chance.')],
        [note('Change a chance here and every Weighted figure follows.')],
      ]),
    },
  },
};

/** This file's templates, in gallery order — `../index.ts` concatenates them. */
export const seeds: TemplateSeed[] = [
  expenseReport,
  inventoryTracker,
  attendanceSheet,
  employeeTimesheet,
  okrTracker,
  habitTracker,
  leadPipeline,
];
