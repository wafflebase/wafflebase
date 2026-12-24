import {
  MAX_TEXT_RANGE,
  elementFrames,
  elementPlainText,
  importedAuthor,
  withoutMentions,
  type SlideComment,
  type SlideCommentAnchor,
  type SlideCommentThread,
  type SlideTextRange,
} from '../../model/comments';
import type { Element as SlideElement } from '../../model/element';
import { buildElementWorldLookup } from '../../model/group';
import { clampFraction, frameFractionToWorld } from '../../model/frame-fraction';
import type { EmuScale } from './geometry';
import { resolveRelsTarget, type PptxRel } from './rels';
import type { ImportReport } from './report';
import type { PptxArchive } from './unzip';
import { attr, attrInt, child, children, descendant, parseXml, textOf } from './xml';

/**
 * EMU in the unit of a classic comment's `<p:pos>`: PowerPoint reads it in
 * eighths of a point ([MS-OI29500] 2.1.1137).
 */
const EMU_PER_EIGHTH_POINT = 12_700 / 8;

const MS_PER_MINUTE = 60_000;

/** Author id → name, of the classic (`commentAuthors`) and modern (`authors`) parts. */
export interface CommentAuthors {
  classic: ReadonlyMap<string, string>;
  modern: ReadonlyMap<string, string>;
}

/** Read the authors of a deck's comments, which the presentation part lists. */
export async function importCommentAuthors(
  archive: PptxArchive,
  presRels: ReadonlyMap<string, PptxRel>,
): Promise<CommentAuthors> {
  const read = async (relType: string, tag: string): Promise<Map<string, string>> => {
    const out = new Map<string, string>();
    for (const rel of presRels.values()) {
      if (rel.type !== relType) continue;
      try {
        const xml = await archive.readText(resolveRelsTarget('ppt/presentation.xml', rel.target));
        if (!xml) continue;
        for (const el of children(parseXml(xml).documentElement, tag)) {
          const id = attr(el, 'id');
          if (id) out.set(id.toUpperCase(), attr(el, 'name') ?? '');
        }
      } catch (err) {
        console.warn('pptx import: could not read the comment authors:', err);
      }
    }
    return out;
  };
  return { classic: await read('commentAuthors', 'cmAuthor'), modern: await read('authors', 'author') };
}

export interface ImportCommentsOptions {
  archive: PptxArchive;
  slidePart: string;
  slideId: string;
  rels: ReadonlyMap<string, PptxRel>;
  authors: CommentAuthors;
  scale: EmuScale;
  report: ImportReport;
  elements: readonly SlideElement[];
  /** `cNvPr` id → element id. */
  spidToElementId: ReadonlyMap<string, string>;
  /** The time of a comment whose own cannot be read. */
  now: number;
}

/**
 * The comment threads of a slide. A part that cannot be read costs its own
 * comments only; those left out are counted.
 */
export async function importComments(opts: ImportCommentsOptions): Promise<SlideCommentThread[]> {
  const threads: SlideCommentThread[] = [];
  for (const rel of opts.rels.values()) {
    // The classic and the modern relationship end in the same word.
    if (rel.type !== 'comments' || rel.external) continue;
    try {
      const xml = await opts.archive.readText(resolveRelsTarget(opts.slidePart, rel.target));
      if (!xml) continue;
      const cms = children(parseXml(xml).documentElement, 'cm');
      const modern = cms.some((cm) => attr(cm, 'created') !== undefined || child(cm, 'txBody'));
      threads.push(...(modern ? modernThreads(cms, opts) : classicThreads(cms, opts)));
    } catch (err) {
      opts.report.commentsDropped += 1;
      console.warn(`pptx import: could not read the comments of ${opts.slidePart}:`, err);
    }
  }
  return threads;
}

/** An `xsd:dateTime` in ms. Office leaves the zone out and means UTC. */
function parseTime(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const ms = Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(value) ? value : `${value}Z`);
  return Number.isNaN(ms) ? undefined : ms;
}

/** A comment, or `undefined` for one without text. */
function comment(author: string | undefined, text: string, createdAt: number): SlideComment | undefined {
  const body = withoutMentions(text).trim();
  if (!body) return undefined;
  return { id: crypto.randomUUID(), author: importedAuthor(author), body, createdAt };
}

function thread(anchor: SlideCommentAnchor, root: SlideComment, resolved = false): SlideCommentThread {
  return { id: crypto.randomUUID(), anchor, comments: [root], resolved, createdAt: root.createdAt };
}

// --- classic: <p:cmLst><p:cm authorId dt idx><p:pos/><p:text/> ---

function classicThreads(cms: Element[], opts: ImportCommentsOptions): SlideCommentThread[] {
  const { scale, slideId, report, now } = opts;
  /** A comment is known by its author and its number among that author's. */
  const keyOf = (el: Element): string => `${attr(el, 'authorId')}:${attr(el, 'idx')}`;
  const parents = new Map<string, string>();
  for (const cm of cms) {
    const parent = descendant(cm, 'parentCm');
    if (parent) parents.set(keyOf(cm), keyOf(parent));
  }
  /** The first comment of the thread `key` is in; a cycle ends where it began. */
  const rootOf = (key: string): string => {
    const seen = new Set<string>();
    let at = key;
    while (parents.has(at) && !seen.has(at)) {
      seen.add(at);
      at = parents.get(at)!;
    }
    // Shorten the way for the rest of a long chain.
    for (const k of seen) if (k !== at) parents.set(k, at);
    return at;
  };

  const threads = new Map<string, SlideCommentThread>();
  // Roots first: a reply can come before what it answers.
  const inOrder = [...cms].sort((a, b) => Number(parents.has(keyOf(a))) - Number(parents.has(keyOf(b))));
  for (const cm of inOrder) {
    const bias = descendant(cm, 'threadingInfo');
    const minutes = bias ? (attrInt(bias, 'timeZoneBias') ?? 0) : 0;
    const local = parseTime(attr(cm, 'dt'));
    const time = local === undefined ? now : local + minutes * MS_PER_MINUTE;
    const text = child(cm, 'text');
    const c = comment(
      opts.authors.classic.get(attr(cm, 'authorId') ?? ''),
      text ? textOf(text) : '',
      Number.isNaN(new Date(time).getTime()) ? now : time,
    );
    if (!c) {
      report.commentsDropped += 1;
      continue;
    }
    const parent = threads.get(rootOf(keyOf(cm)));
    if (parent) {
      parent.comments.push(c);
      continue;
    }
    const pos = child(cm, 'pos');
    const x = pos && attrInt(pos, 'x');
    const y = pos && attrInt(pos, 'y');
    const point =
      x !== undefined && y !== undefined
        ? { x: x * EMU_PER_EIGHTH_POINT * scale.sx, y: y * EMU_PER_EIGHTH_POINT * scale.sy }
        : {};
    threads.set(keyOf(cm), thread({ kind: 'slides', slideId, ...point }, c));
  }
  return [...threads.values()];
}

// --- modern: <p188:cmLst><p188:cm id authorId status created> ([MS-PPTX] 5.14) ---

/** The parts of a `<ac:deMkLst>` or `<ac:txMkLst>` that name a shape by its `cNvPr` id. */
const SHAPE_MONIKERS = new Set(['spMk', 'grpSpMk', 'graphicFrameMk', 'cxnSpMk', 'picMk', 'inkMk']);

function modernThreads(cms: Element[], opts: ImportCommentsOptions): SlideCommentThread[] {
  const { report, now, authors } = opts;
  const frames = elementFrames(opts.elements);
  const read = (el: Element): SlideComment | undefined => {
    const body = child(el, 'txBody');
    const c = comment(
      authors.modern.get((attr(el, 'authorId') ?? '').toUpperCase()),
      body ? paragraphsText(body) : '',
      parseTime(attr(el, 'created')) ?? now,
    );
    // Extensions of a modern comment ([MS-PPTX] CT_Reactions, CT_TaskDetails).
    const ext = child(el, 'extLst');
    if (!c) report.commentsDropped += 1;
    else if (isTask(el) || (ext && (descendant(ext, 'reactions') || descendant(ext, 'taskDetails')))) {
      report.commentExtrasDropped += 1;
    }
    return c;
  };
  return cms.flatMap((cm) => {
    const root = read(cm);
    const replyLst = child(cm, 'replyLst');
    const replies = (replyLst ? children(replyLst, 'reply') : []).flatMap((el) => read(el) ?? []);
    // What was said in reply to a comment without text still stands.
    const [first, ...rest] = root ? [root, ...replies] : replies;
    if (!first) return [];
    const status = attr(cm, 'status');
    const t = thread(modernAnchor(cm, opts, frames), first, status === 'resolved' || status === 'closed');
    t.comments.push(...rest);
    return [t];
  });
}

/** Whether a comment was given to someone, a date or a title ([MS-PPTX] CT_Comment). */
function isTask(el: Element): boolean {
  const complete = parseInt(attr(el, 'complete') ?? '', 10);
  return complete > 0 || ['assignedTo', 'startDate', 'dueDate', 'title'].some((name) => attr(el, name));
}

function modernAnchor(
  cm: Element,
  { slideId, scale, spidToElementId, elements, report }: ImportCommentsOptions,
  frames: ReturnType<typeof elementFrames>,
): SlideCommentAnchor {
  const pos = child(cm, 'pos');
  const x = pos && attrInt(pos, 'x');
  const y = pos && attrInt(pos, 'y');
  const at = x !== undefined && y !== undefined ? { x: x * scale.sx, y: y * scale.sy } : undefined;

  const list = child(cm, 'deMkLst') ?? child(cm, 'txMkLst');
  if (!list) return { kind: 'slides', slideId, ...at };
  // The path to a shape inside groups ends with the shape.
  const shape = children(list).filter((el) => SHAPE_MONIKERS.has(el.localName)).pop();
  const elementId = shape && spidToElementId.get(attr(shape, 'id') ?? '');
  const frame = elementId !== undefined ? frames.get(elementId) : undefined;
  // `pos` counts from the shape, so without the shape it says nothing.
  if (elementId === undefined || !frame) {
    report.commentAnchorsWidened += 1;
    return { kind: 'slides', slideId };
  }
  // Without a position the pin goes to the corner a new comment is put on.
  const u = at && frame.w > 0 ? clampFraction(at.x / frame.w) : 1;
  const v = at && frame.h > 0 ? clampFraction(at.y / frame.h) : 0;
  const mk = child(list, 'txMk');
  const text = mk && textRange(mk, buildElementWorldLookup(elements).get(elementId));
  // A range of no length is a caret, which the shape stands for.
  if (mk && !text && (attrInt(mk, 'len') ?? 0) !== 0) report.commentAnchorsWidened += 1;
  return {
    kind: 'slides',
    slideId,
    elementId,
    u,
    v,
    ...frameFractionToWorld(frame, u, v),
    ...(text && { text }),
  };
}

/** The range `<ac:txMk>` names in the text of `el`, if that text is the one it counts in. */
function textRange(mk: Element, el: SlideElement | undefined): SlideTextRange | undefined {
  const plain = el && elementPlainText(el);
  const start = attrInt(mk, 'cp') ?? -1;
  const length = attrInt(mk, 'len') ?? 0;
  if (plain === undefined || start < 0 || length <= 0 || length > MAX_TEXT_RANGE) return undefined;
  if (start + length > plain.length) return undefined;
  const context = child(mk, 'context');
  const whole = context && attrInt(context, 'len');
  // Office may count the last paragraph's return. `0` stands for not given.
  if (whole && whole !== plain.length && whole !== plain.length + 1) return undefined;
  return { start, length, quote: plain.slice(start, start + length) };
}

/** The plain text of an `<a:CT_TextBody>`: a line per paragraph and per break. */
function paragraphsText(txBody: Element): string {
  return children(txBody, 'p')
    .map((p) =>
      children(p)
        .map((el) => {
          const t = child(el, 't');
          return el.localName === 'br' ? '\n' : t ? textOf(t) : '';
        })
        .join(''),
    )
    .join('\n');
}
