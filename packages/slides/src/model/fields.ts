import type { Block, Inline, TextField } from '@wafflebase/docs';
import type { Element } from './element';
import type { SlidesDocument } from './presentation';

/**
 * Computed runs (OOXML `<a:fld>`): slide numbers and dates.
 *
 * The run stores what the field last said and the painters replace it, so a
 * document never changes by being looked at. A date is the reader's own, in
 * their time zone, at the time of painting: two people can see two dates.
 */

export interface FieldContext {
  /** 1-based, from the deck's first number. Absent ⇒ keep what is stored. */
  slideNumber?: number;
  now: Date;
}

/** What the fields of `slide` say in `doc`. */
export function fieldContext(
  slide: { id: string },
  doc: Pick<SlidesDocument, 'slides' | 'meta'>,
  now = new Date(),
): FieldContext {
  const index = doc.slides.findIndex((s) => s.id === slide.id);
  return index < 0 ? { now } : { now, slideNumber: index + (doc.meta.firstSlideNumber ?? 1) };
}

type DateParts = Intl.DateTimeFormatOptions;
const DMY: DateParts = { year: 'numeric', month: '2-digit', day: '2-digit' };
const LONG: DateParts = { year: 'numeric', month: 'long', day: 'numeric' };
const HM: DateParts = { hour: '2-digit', minute: '2-digit' };
const HMS: DateParts = { ...HM, second: '2-digit' };

/**
 * ECMA-376 21.1.2.2.4 `datetime1`…`datetime13`. The standard lists the English
 * forms; `en` puts the parts in its order where English itself would not.
 * Other languages order them their own way.
 */
const DATE_FORMATS: ReadonlyArray<{ parts: DateParts; en?: (p: (type: string) => string) => string }> = [
  { parts: DMY },
  { parts: { ...LONG, weekday: 'long' } },
  { parts: LONG, en: (p) => `${p('day')} ${p('month')} ${p('year')}` },
  { parts: LONG },
  {
    parts: { year: '2-digit', month: 'short', day: '2-digit' },
    en: (p) => `${p('day')}-${p('month')}-${p('year')}`,
  },
  { parts: { year: '2-digit', month: 'long' } },
  { parts: { year: '2-digit', month: 'short' }, en: (p) => `${p('month')}-${p('year')}` },
  { parts: { ...DMY, ...HM, hour12: true } },
  { parts: { ...DMY, ...HMS, hour12: true } },
  { parts: { ...HM, hourCycle: 'h23' } },
  { parts: { ...HMS, hourCycle: 'h23' } },
  { parts: { ...HM, hour12: true } },
  { parts: { ...HMS, hour12: true } },
];

/** The date format of a field type, or -1. PowerPoint writes its own default for the file's date. */
function dateFormat(type: string): number {
  if (type === 'datetime' || type === 'datetimeFigureOut') return 0;
  const n = /^datetime(\d{1,2})$/.exec(type);
  return n && DATE_FORMATS[Number(n[1]) - 1] ? Number(n[1]) - 1 : -1;
}

/** Whether we know what a field of this type says. */
export function isLiveField(type: string): boolean {
  return type === 'slidenum' || dateFormat(type) >= 0;
}

/** What `field` says, or `undefined` to leave the stored text. */
export function fieldText(field: TextField, ctx: FieldContext): string | undefined {
  if (field.type === 'slidenum') {
    return ctx.slideNumber === undefined ? undefined : String(ctx.slideNumber);
  }
  const format = DATE_FORMATS[dateFormat(field.type)];
  if (!format) return undefined;
  const lang = field.lang ?? 'en-US';
  try {
    const intl = new Intl.DateTimeFormat(lang, format.parts);
    if (!format.en || !/^en\b/i.test(lang)) {
      // Newer ICU data puts a narrow no-break space before AM/PM.
      return intl.format(ctx.now).replace(/\u202f/g, ' ');
    }
    const parts = intl.formatToParts(ctx.now);
    return format.en((type) => parts.find((p) => p.type === type)?.value ?? '');
  } catch {
    // Not a language tag.
    return field.lang ? fieldText({ type: field.type }, ctx) : undefined;
  }
}

/** `blocks` with every field saying what it says in `ctx`; itself without any. */
export function liveFieldBlocks(blocks: Block[], ctx: FieldContext): Block[] {
  return mapSame(blocks, (block) => {
    if (!Array.isArray(block?.inlines)) return block;
    const inlines = mapSame(block.inlines, (inline) => {
      const field = inline?.style?.field;
      const text = field && fieldText(field, ctx);
      return text === undefined || text === inline.text ? inline : { ...inline, text };
    });
    return inlines === block.inlines ? block : { ...block, inlines };
  });
}

/** {@link liveFieldBlocks} for every text body in `elements`. */
export function withLiveFields(elements: readonly Element[], ctx: FieldContext): readonly Element[] {
  return mapSame(elements as Element[], (el) => liveElement(el, ctx));
}

function liveElement(el: Element, ctx: FieldContext): Element {
  // Stored elements can miss any part: whoever draws them skips those.
  if (el?.type !== 'connector' && !el?.data) return el;
  switch (el.type) {
    case 'text': {
      const data = liveBody(el.data, ctx);
      return data === el.data ? el : { ...el, data };
    }
    case 'shape': {
      const text = liveBody(el.data.text, ctx);
      return text === el.data.text ? el : { ...el, data: { ...el.data, text } };
    }
    case 'connector': {
      const label = liveBody(el.label, ctx);
      return label === el.label ? el : { ...el, label };
    }
    case 'table': {
      const rows = mapSame(el.data.rows, (row) => {
        const cells = mapSame(row?.cells, (cell) => {
          const body = liveBody(cell?.body, ctx);
          return body === cell?.body ? cell : { ...cell, body };
        });
        return cells === row?.cells ? row : { ...row, cells };
      });
      return rows === el.data.rows ? el : { ...el, data: { ...el.data, rows } };
    }
    case 'group': {
      const children = mapSame(el.data.children, (child) => liveElement(child, ctx));
      return children === el.data.children ? el : { ...el, data: { ...el.data, children } };
    }
    default:
      return el;
  }
}

function liveBody<T extends { blocks: Block[] } | undefined>(body: T, ctx: FieldContext): T {
  if (!Array.isArray(body?.blocks)) return body;
  const blocks = liveFieldBlocks(body.blocks, ctx);
  return blocks === body.blocks ? body : { ...body, blocks };
}

/** `Array.map` that keeps the array when no item changed. */
function mapSame<T>(items: T[], fn: (item: T) => T): T[] {
  if (!Array.isArray(items)) return items;
  let out: T[] | undefined;
  items.forEach((item, i) => {
    const next = fn(item);
    if (next !== item) (out ??= items.slice())[i] = next;
  });
  return out ?? items;
}

/**
 * Blocks edited in place, ready to store. They were opened as `shown`, that is
 * `stored` with its fields live. A field left alone gets its stored text back,
 * so that opening a box writes nothing. Text typed onto either end of one is
 * split off as ordinary text, and a field changed inside is one no more.
 */
export function settleFields(edited: Block[], stored: readonly Block[], shown: readonly Block[]): Block[] {
  const saved = new Map<string, { live: string; text: string }>();
  stored.forEach((block, b) =>
    block?.inlines?.forEach((inline, i) => {
      const live = shown[b]?.inlines[i]?.text;
      if (inline?.style?.field && live) saved.set(fieldKey(inline), { live, text: inline.text });
    }),
  );
  return mapSame(edited, (block) => {
    if (!block.inlines.some((inline) => inline.style.field)) return block;
    const inlines = block.inlines.flatMap((inline): Inline[] => {
      if (!inline.style.field) return [inline];
      const known = saved.get(fieldKey(inline));
      const { field: _, ...plainStyle } = inline.style;
      const plain = (text: string): Inline[] => (text ? [{ text, style: { ...plainStyle } }] : []);
      const at = known ? inline.text.indexOf(known.live) : -1;
      if (!known || at < 0) return plain(inline.text);
      const end = at + known.live.length;
      return [...plain(inline.text.slice(0, at)), { ...inline, text: known.text }, ...plain(inline.text.slice(end))];
    });
    return { ...block, inlines: inlines.length > 0 ? inlines : [{ text: '', style: {} }] };
  });
}

const fieldKey = ({ style }: Inline): string => JSON.stringify([style.field?.type, style.field?.lang]);
