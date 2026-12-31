import { readdirSync } from 'node:fs';
import {
  applyFillEdits,
  checkFieldList,
  computeLayout,
  contentWidths,
  docsLayoutOptions,
  paginateLayout,
  parseFieldList,
  planFill,
  readFieldStates,
  resolvePageSetup,
  type FieldSlot,
  type FieldValue,
  type FillMeasure,
  type TextMeasurer,
} from '@wafflebase/docs';
import type { DocsDocument } from '../../../../yorkie/yorkie.types';
import { walkBlocks } from '../../content-json';
import { fieldSlots } from '../../field-draft';
import { seeds } from './index';
import { SAMPLES } from './samples';

const forms = seeds.map((seed) => {
  if (seed.content.kind !== 'doc' || !seed.fieldList || !seed.provenance) {
    throw new Error(`${seed.slug} is not an imported form`);
  }
  return {
    slug: seed.slug,
    seed,
    doc: seed.content.document,
    list: seed.fieldList,
    provenance: seed.provenance,
  };
});

function paragraphs(doc: DocsDocument): Map<string, string> {
  const out = new Map<string, string>();
  walkBlocks(doc.blocks, (b) =>
    out.set(b.id, b.inlines.map((i) => i.text).join('')),
  );
  return out;
}

const key = (slot: FieldSlot) => `${slot.line}/${slot.gap}`;

it('lists every directory of imported/, each once', () => {
  const onDisk = readdirSync(__dirname, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  expect(forms.map((f) => f.slug).sort()).toEqual(onDisk.sort());
});

describe.each(forms)('$slug', ({ slug, seed, doc, list, provenance }) => {
  it('says which form it is, the same way everywhere', () => {
    expect(list.source).toEqual({
      name: provenance.form.name,
      law: provenance.form.law,
      revised: provenance.form.revised,
      url: provenance.source.url,
      checkedAt: provenance.checkedAt,
    });
    expect(seed.title).toBe(provenance.form.name);
    expect(seed.description).toContain(provenance.form.law);
    const [y, m, d] = provenance.form.revised.split('-').map(Number);
    expect(seed.description).toContain(`${y}. ${m}. ${d}.`);
    // The date the form itself prints.
    expect([...paragraphs(doc).values()].join('').replace(/\s/g, '')).toMatch(
      new RegExp(`${y}\\.${m}\\.${d}\\.?>`),
    );
  });

  it('has lines that are the paragraphs of the blank form', () => {
    const text = paragraphs(doc);
    for (const line of Object.values(list.lines)) {
      expect(
        line.parts.map((p) => (typeof p === 'string' ? p : p.gap)).join(''),
      ).toBe(text.get(line.block));
    }
  });

  it('uses every gap once', () => {
    const gaps = Object.entries(list.lines).flatMap(([line, { parts }]) =>
      parts
        .filter((p) => typeof p !== 'string')
        .map((_, gap) => key({ line, gap })),
    );
    const used = list.fields.flatMap(fieldSlots).map(({ slot }) => key(slot));
    expect(used.sort()).toEqual(gaps.sort());
  });

  it('keeps identity and account numbers and signatures to the person', () => {
    const open = list.fields.filter((f) => !f.personOnly).map((f) => f.label);
    expect(
      open.filter((l) =>
        /주민|외국인등록|여권|계좌번호|카드번호|서명 또는/.test(l),
      ),
    ).toEqual([]);
  });

  // One of the three rates is marked, so the other two have no answer.
  it('has a sample answer for every field the fill may write', () => {
    expect(Object.keys(SAMPLES[slug]).sort()).toEqual(
      list.fields
        .filter((f) => !f.personOnly)
        .filter(
          (f) => !/^(current|requested)_/.test(f.id) || f.id in SAMPLES[slug],
        )
        .map((f) => f.id)
        .sort(),
    );
  });
});

/**
 * Widths of the fonts the forms are set in: a Hangul or full-width character
 * is one em, anything else half. Real fonts are downloads.
 */
const measurer: TextMeasurer = {
  measureWidth: (text, font) => {
    let ems = 0;
    for (const ch of text) ems += ch.codePointAt(0)! >= 0x1100 ? 1 : 0.5;
    return ems * font.size + (font.letterSpacing ?? 0) * text.length;
  },
};

/** Stands in for `measureDocument`; the forms have no headers or footers. */
function measure(doc: DocsDocument): FillMeasure {
  const setup = resolvePageSetup(doc.pageSetup);
  const { layout } = computeLayout(
    doc.blocks,
    measurer,
    contentWidths(doc.blocks, setup),
    undefined,
    undefined,
    undefined,
    doc.styles,
    docsLayoutOptions(doc),
  );
  return {
    pages: paginateLayout(layout, setup).pages.length,
    rowHeights: layout.blocks.flatMap((b) => b.layoutTable?.rowHeights ?? []),
  };
}

describe.each(forms)('filling $slug', ({ slug, doc, list }) => {
  it('has a valid field list', () => {
    expect(parseFieldList(list)).toEqual(list);
    expect(checkFieldList(doc, list)).toEqual([]);
    expect(measure(doc).pages).toBe(list.pages);
  });

  it('leaves room between a label and the answer after it', () => {
    for (const { parts } of Object.values(list.lines)) {
      const last = parts[parts.length - 1];
      const label = parts[parts.length - 2];
      if (typeof last !== 'string' && typeof label === 'string') {
        expect(label).toMatch(/\s$/);
      }
    }
  });

  it('takes the sample answers on the same pages', () => {
    const values: Record<string, FieldValue> = SAMPLES[slug];
    const outcome = planFill(doc, list, values, {}, measure);
    if (!outcome.ok) throw new Error(JSON.stringify(outcome.errors));
    expect(outcome.plan.filled.sort()).toEqual(Object.keys(values).sort());
    expect(outcome.plan.missingRequired).toEqual([]);
    const filled = applyFillEdits(doc, outcome.plan.edits);
    expect(measure(filled).pages).toBe(list.pages);
    const { fields, problems } = readFieldStates(filled, list);
    expect(problems).toEqual([]);
    const read = fields.filter((f) => f.id in values);
    expect(Object.fromEntries(read.map((f) => [f.id, f.value]))).toEqual(
      values,
    );
  });
});
