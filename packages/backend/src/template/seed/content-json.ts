import type { DocsDocument } from '../../yorkie/yorkie.types';

/**
 * The committed form of an imported document (`catalog/imported/<slug>/content.json`).
 *
 * It is the document's own JSON, with two changes that make a revision
 * readable in a diff and cut the file by more than half: everything that fits
 * on a line stays on one line, and a cell covered by a merged one (`colSpan: 0`,
 * always empty) is written as just the id of its paragraph.
 *
 * No imports beyond types, so the catalogue loader stays cheap.
 */

type Block = DocsDocument['blocks'][number];
type Cell = NonNullable<Block['tableData']>['rows'][number]['cells'][number];
type StoredCell = Cell | string;

const LINE_WIDTH = 160;

/** What `createTableCell` and the importers put in a covered cell. */
function coveredCell(id: string): Cell {
  return {
    blocks: [
      {
        id,
        type: 'paragraph',
        inlines: [{ text: '', style: {} }],
        style: {
          alignment: 'left',
          lineHeight: 1.5,
          marginTop: 0,
          marginBottom: 8,
          textIndent: 0,
          marginLeft: 0,
        },
      },
    ],
    style: { padding: 4 },
    colSpan: 0,
  };
}

function mapCells(
  blocks: readonly Block[],
  map: (cell: StoredCell) => StoredCell,
): Block[] {
  return blocks.map((block) => {
    if (!block.tableData) return block;
    const rows = block.tableData.rows.map((row) => ({
      ...row,
      cells: row.cells.map((stored) => {
        const cell = map(stored);
        return typeof cell === 'string'
          ? cell
          : { ...cell, blocks: mapCells(cell.blocks, map) };
      }) as Cell[],
    }));
    return { ...block, tableData: { ...block.tableData, rows } };
  });
}

/** Every block in reading order, those in table cells included. */
export function walkBlocks(
  blocks: readonly Block[],
  visit: (block: Block) => void,
): void {
  for (const block of blocks) {
    visit(block);
    for (const row of block.tableData?.rows ?? []) {
      for (const cell of row.cells) walkBlocks(cell.blocks, visit);
    }
  }
}

/**
 * Number the blocks `b0001`, `b0002`, … in reading order. The importer's ids
 * hold the time of the import; these are the same for every run, and a field
 * list can refer to them.
 */
export function renumberBlocks(doc: DocsDocument): DocsDocument {
  const copy = structuredClone(doc);
  let n = 0;
  walkBlocks(copy.blocks, (block) => {
    block.id = `b${String(++n).padStart(4, '0')}`;
  });
  return copy;
}

function pretty(value: unknown, indent = ''): string {
  // JSON has no `undefined`: in a list (a row with no set height) it is null.
  const flat = JSON.stringify(value) ?? 'null';
  if (
    value == null ||
    typeof value !== 'object' ||
    indent.length + flat.length <= LINE_WIDTH
  ) {
    return flat;
  }
  const inner = `${indent} `;
  const [open, close, items] = Array.isArray(value)
    ? ['[', ']', value.map((v) => pretty(v, inner))]
    : [
        '{',
        '}',
        Object.entries(value)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => `${JSON.stringify(k)}: ${pretty(v, inner)}`),
      ];
  return `${open}\n${items.map((i) => inner + i).join(',\n')}\n${indent}${close}`;
}

export function stringifyContent(doc: DocsDocument): string {
  const blocks = mapCells(doc.blocks, (cell) => {
    if (typeof cell === 'string' || cell.colSpan !== 0) return cell;
    const id = cell.blocks[0]?.id ?? '';
    // Anything unusual in a covered cell stays as it is.
    return sameJson(cell, coveredCell(id)) ? id : cell;
  });
  return `${pretty({ ...doc, blocks })}\n`;
}

export function parseContent(text: string): DocsDocument {
  const doc = JSON.parse(text) as DocsDocument;
  return {
    ...doc,
    blocks: mapCells(doc.blocks, (cell) =>
      typeof cell === 'string' ? coveredCell(cell) : cell,
    ),
  };
}

function sameJson(a: unknown, b: unknown): boolean {
  const sorted = (v: unknown): unknown =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v)
            .filter(([, x]) => x !== undefined)
            .sort(([x], [y]) => (x < y ? -1 : 1))
            .map(([k, x]) => [k, sorted(x)]),
        )
      : Array.isArray(v)
        ? v.map(sorted)
        : v;
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}
