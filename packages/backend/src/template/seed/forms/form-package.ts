import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  advanceWidth,
  applyFillEdits,
  checkFieldList,
  measureDocument,
  parseFieldList,
  planFill,
  readFieldStates,
  type FieldList,
  type FieldSlot,
  type FieldValue,
  type FillMeasure,
  type TextMeasurer,
} from '@wafflebase/docs';
import { assertValidDocsBody } from '../../../api/v1/docs-content.controller';
import type { DocsDocument } from '../../../yorkie/yorkie.types';
import { ALL_CATEGORY_SLUGS } from '../../template-taxonomy';
import { parseContent, walkBlocks } from '../content-json';
import { fieldSlots } from '../field-draft';
import { ATTRIBUTION_REQUIRED, validateSeedProvenance } from '../provenance';
import type { ImportedProvenance, TemplateSeed } from '../types';

/**
 * One official form as a single JSON value: everything `sync:templates` needs
 * to publish it (docs/design/docs/docs-fillable-forms.md §2).
 *
 * Forms are data, not code. This module holds the format and its checks; the
 * forms themselves are in object storage (`form-store.ts`), and are written in
 * a directory of small files ({@link readFormDirectory}).
 */
export interface FormPackage {
  version: 1;
  slug: string;
  card: Pick<TemplateSeed, 'title' | 'description' | 'category' | 'tags'>;
  provenance: ImportedProvenance;
  fieldList: FieldList;
  content: DocsDocument;
  /** A made-up answer for every field an agent may write. Never real data. */
  samples: Record<string, FieldValue>;
}

/** An official form is Korean, so its slug always ends in `.ko`. */
const FORM_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*\.ko$/;
const MAX_SLUG_LENGTH = 48;

export function isFormSlug(slug: string): boolean {
  return FORM_SLUG.test(slug) && slug.length <= MAX_SLUG_LENGTH;
}

/** The bytes that are stored, and the hash they are stored under. */
export function encodePackage(form: FormPackage): {
  bytes: Buffer;
  sha256: string;
} {
  const bytes = Buffer.from(JSON.stringify(form));
  return { bytes, sha256: packageHash(bytes) };
}

export function packageHash(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function formSeed(form: FormPackage): TemplateSeed {
  // Named one by one: a stored card must not bring a slug or family of its own.
  const { title, description, category, tags } = form.card;
  return {
    slug: form.slug,
    title,
    description,
    category,
    tags,
    content: { kind: 'doc', document: form.content },
    fieldList: form.fieldList,
    assets: form.provenance.assets,
    provenance: form.provenance,
  };
}

/** Read `<root>/<slug>/`, the files a person edits, as one package. */
export async function readFormDirectory(dir: string): Promise<FormPackage> {
  const text = (file: string) => readFile(path.join(dir, file), 'utf8');
  const json = async <T>(file: string) => JSON.parse(await text(file)) as T;
  return {
    version: 1,
    slug: path.basename(path.resolve(dir)),
    card: await json('card.json'),
    provenance: await json('provenance.json'),
    fieldList: await json('fields.json'),
    content: parseContent(await text('content.json')),
    samples: await json('samples.json'),
  };
}

/**
 * Widths of the fonts the forms are set in: a Hangul or full-width character
 * is one em, anything else half. Close enough to notice a form that no longer
 * keeps its pages, without the fonts.
 */
const measurer: TextMeasurer = {
  measureWidth: (text, font) => {
    let ems = 0;
    for (const ch of text) ems += ch.codePointAt(0)! >= 0x1100 ? 1 : 0.5;
    return advanceWidth(ems * font.size, text, font);
  },
};

const measure = (
  doc: DocsDocument,
  blocks?: ReadonlySet<string>,
): FillMeasure => measureDocument(doc, measurer, blocks);

/** What every card says, so that nobody takes the copy for the agency's own. */
const DISCLAIMER = '해당 기관이 제공하는 것이 아닙니다';
const CARD_KEYS = ['title', 'description', 'category', 'tags'];

/**
 * What only the person may write. Matched against a field's label. A box to
 * tick is exempt: asking for the numbers to be shown does not write one. So are
 * 주민등록지 and 주민등록주소지 (an address), 여권상 영문성명 (a name) and
 * 여권 유효기간 (a date) with nothing else asked.
 */
const PERSON_ONLY = /주민|외국인등록|여권|계좌번호|카드번호|서명 또는/;
/** 주민센터 and 주민자치센터 are the local office, not a resident number. */
const LOCAL_OFFICE = /주민(?:자치|센터)/g;
/**
 * 북한주민, 북한이탈주민 and 지역주민 are people, not a resident number, unless
 * the label asks for a number anywhere.
 */
const RESIDENTS = /(?:북한(?:이탈)?|지역)\s*주민(?!\s*(?:등록|번호|\())/g;
const ASKS_A_NUMBER = /번\s*호|number/i;
const NOT_A_NUMBER =
  /^(주민등록(?:주소)?지|여권상\s*(영문\s*)?성명|여권\s*(?:유효기간|발급일|만료일)(?:\s*\((?:Passport )?(?:Expiry|Validity|Issue)(?: Date)?\))?)$/;

/**
 * A revision date in brackets: `<개정 2014. 5. 28.>`, `[2014. 5. 28. 일부개정]`,
 * `〈개정 2014년 5월 28일〉`. After 」 it is the date of a rule the text cites.
 * Matched with the spaces taken out.
 */
const DATE = String.raw`\d{4}[.년]\d{1,2}[.월]\d{1,2}[.일]?`;
const WORD = '(?:개정|신설|제정)';
const INSIDE = String.raw`[^<>〈〉＜＞()[\]]*`;
const PRINTED_REVISION = new RegExp(
  String.raw`(?<!」)[<〈＜([]` +
    `(?:${INSIDE}${WORD}${INSIDE}${DATE}|${INSIDE}${DATE}${INSIDE}${WORD}|${DATE}>)`,
);

/**
 * Everything wrong with a package; empty when it may be published. Nobody
 * reviews a stored form the way a pull request is reviewed, so the same checks
 * run before one is stored and again before one is published.
 */
export function packageProblems(form: FormPackage): string[] {
  try {
    if (form?.version !== 1) {
      return [`unknown package version ${String(form?.version)}`];
    }
    // The rest reads the content and the list, so their shape comes first.
    assertValidDocsBody(form.content);
    const list = parseFieldList(form.fieldList);
    return [
      ...cardProblems(form),
      ...validateSeedProvenance(formSeed(form)),
      ...sourceProblems(form),
      ...checkFieldList(form.content, list),
      ...slotProblems(list),
      ...sampleProblems(form, list),
    ];
  } catch (err) {
    return [err instanceof Error ? err.message : String(err)];
  }
}

function cardProblems({ slug, card }: FormPackage): string[] {
  const problems: string[] = [];
  if (!isFormSlug(slug)) {
    problems.push(
      `slug must be lower kebab case ending in .ko, at most ${MAX_SLUG_LENGTH} characters`,
    );
  }
  const extra = Object.keys(card).filter((key) => !CARD_KEYS.includes(key));
  if (extra.length > 0) problems.push(`card has unknown ${extra.join(', ')}`);
  if (!card.title.trim()) problems.push('card.title is empty');
  if (!card.description.includes(DISCLAIMER)) {
    problems.push(`card.description must say "${DISCLAIMER}"`);
  }
  // A leaf, as for the templates in the code: a bare top is only a fallback.
  if (
    !ALL_CATEGORY_SLUGS.includes(card.category) ||
    !card.category.includes('/')
  ) {
    problems.push(`${card.category} is not a leaf category`);
  }
  if (card.tags.length === 0 || card.tags.some((tag) => !tag.trim())) {
    problems.push('card.tags must name at least one tag, none of them empty');
  }
  return problems;
}

/** The card, the list, the record and the page itself name the same form. */
function sourceProblems(form: FormPackage): string[] {
  const { card, provenance, fieldList, content } = form;
  const problems: string[] = [];
  const same = (what: string, a: string, b: string) => {
    if (a !== b) problems.push(`${what} differs from provenance.json`);
  };
  same('source.name', fieldList.source.name, provenance.form.name);
  same('source.law', fieldList.source.law, provenance.form.law);
  same('source.revised', fieldList.source.revised, provenance.form.revised);
  same('source.url', fieldList.source.url, provenance.source.url);
  same('source.checkedAt', fieldList.source.checkedAt, provenance.checkedAt);
  same('card.title', card.title, provenance.form.name);

  const [y, m, d] = provenance.form.revised.split('-').map(Number);
  if (
    !card.description.includes(provenance.form.law) ||
    !card.description.includes(`${y}. ${m}. ${d}.`)
  ) {
    problems.push('card.description must name the rule and its revision date');
  }
  if (ATTRIBUTION_REQUIRED.has(provenance.license)) {
    problems.push(`${provenance.license} needs a credit no page shows yet`);
  }
  let page = '';
  const ids = new Set<string>();
  walkBlocks(content.blocks, (block) => {
    if (ids.has(block.id)) problems.push(`two blocks have the id ${block.id}`);
    ids.add(block.id);
    page += block.inlines.map((inline) => inline.text).join('');
  });
  const text = page.replace(/\s/g, '');
  if (provenance.form.undated) {
    // Any date it does print is the one to record.
    if (PRINTED_REVISION.test(text)) {
      problems.push('the form prints a revision date, so it is not undated');
    }
  } else if (!new RegExp(`${y}\\.${m}\\.${d}\\.?>`).test(text)) {
    // Printed as `<개정 2014. 5. 28.>`, with or without the last dot.
    problems.push(
      `the form does not print its revision date ${y}. ${m}. ${d}.`,
    );
  }
  return problems;
}

function slotProblems(list: FieldList): string[] {
  const problems: string[] = [];
  const key = (slot: FieldSlot) => `${slot.line}/${slot.gap}`;
  const uses = new Map<string, number>();
  for (const { slot } of list.fields.flatMap(fieldSlots)) {
    uses.set(key(slot), (uses.get(key(slot)) ?? 0) + 1);
  }
  for (const [line, { parts }] of Object.entries(list.lines)) {
    let gap = 0;
    for (const part of parts) {
      if (typeof part === 'string') continue;
      const n = uses.get(key({ line, gap })) ?? 0;
      if (n !== 1) problems.push(`gap ${line}/${gap} is used ${n} times`);
      gap++;
    }
    const last = parts[parts.length - 1];
    const label = parts[parts.length - 2];
    if (
      typeof last !== 'string' &&
      typeof label === 'string' &&
      !/\s$/.test(label)
    ) {
      problems.push(
        `line ${line} has no space between its label and the blank`,
      );
    }
  }
  for (const field of list.fields) {
    const label = field.label.replace(LOCAL_OFFICE, '');
    if (
      !field.personOnly &&
      field.type !== 'choice' &&
      PERSON_ONLY.test(
        ASKS_A_NUMBER.test(label) ? label : label.replace(RESIDENTS, ''),
      ) &&
      !NOT_A_NUMBER.test(field.label.trim())
    ) {
      problems.push(`field ${field.id} (${field.label}) must be personOnly`);
    }
  }
  return problems;
}

/** Fill every field, and see that the form keeps its pages and reads back. */
function sampleProblems(form: FormPackage, list: FieldList): string[] {
  const { content, samples } = form;
  const problems: string[] = [];
  const pages = measure(content).pages;
  if (pages !== list.pages) {
    problems.push(`the blank form has ${pages} page(s), not ${list.pages}`);
  }
  const open = list.fields.filter((f) => !f.personOnly).map((f) => f.id);
  const missing = open.filter((id) => !(id in samples));
  const extra = Object.keys(samples).filter((id) => !open.includes(id));
  if (missing.length > 0) problems.push(`no sample for ${missing.join(', ')}`);
  if (extra.length > 0) {
    problems.push(`sample for no open field: ${extra.join(', ')}`);
  }
  if (problems.length > 0) return problems;

  const outcome = planFill(content, list, samples, {}, measure);
  if (!outcome.ok) {
    return outcome.errors.map((e) => `sample ${e.field}: ${e.message}`);
  }
  const filled = applyFillEdits(content, outcome.plan.edits);
  const filledPages = measure(filled).pages;
  if (filledPages !== list.pages) {
    problems.push(`the filled form has ${filledPages} page(s)`);
  }
  const states = readFieldStates(filled, list);
  problems.push(...states.problems.map((p) => `filled: ${JSON.stringify(p)}`));
  for (const { id, value } of states.fields) {
    if (id in samples && !isDeepStrictEqual(value, samples[id])) {
      problems.push(`sample ${id} does not read back as it was written`);
    }
  }
  return problems;
}
