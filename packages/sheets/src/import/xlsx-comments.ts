import { randomUuid } from '@wafflebase/core/uuid';
import type JSZip from 'jszip';
import { mentionBodyToPlainText, parseMentionBody } from '../comment/mentions';
import type { Comment, CommentAuthor } from '../comment/types';
import { XlsxMaxColumn, XlsxMaxRow } from '../export/xlsx-formula';
import { parseRef, toSref } from '../model/core/coordinates';
import type { MergeSpan, Ref } from '../model/core/types';
import { refToAnchor } from '../model/workbook/anchor-conversion';
import { worksheetAxes } from '../model/workbook/axis-index';
import type { Worksheet } from '../model/workbook/worksheet-document';
import { ensureWorksheetExtent } from '../model/workbook/worksheet-grid';
import { safeWorksheetRecordEntries } from '../model/workbook/worksheet-record';
import { buildMergeCoverMap } from '../model/worksheet/merging';
import {
  parsePartRelationships,
  relationshipsPathFor,
  resolvePartTarget,
} from './xlsx-drawings';
import { parseSqref } from './xlsx-sqref';
import {
  firstChildByLocalName,
  firstDirectChild,
  readText,
  tryParseXml,
} from './xlsx-xml';

/** Bounds for a workbook, far past what people write. */
const MaxComments = 10_000;
const MaxChars = 4_000_000;
/** Characters Excel takes in one comment. */
const MaxCommentText = 32767;
/** A name is one line of a card. */
const MaxAuthorName = 200;

const PersonSuffix = '/person';
const ThreadedCommentSuffix = '/threadedComment';
const NotesSuffix = '/comments';

/** What the sheets of one file share. */
type WorkbookComments = {
  /** Upper-cased person id to display name. */
  people: ReadonlyMap<string, string>;
  /** The time of a comment that states none. */
  fallbackTime: number;
  comments: number;
  chars: number;
};
const workbooks = new WeakMap<JSZip, Promise<WorkbookComments>>();

type ReadThread = { ref: Ref; comments: Comment[]; resolved: boolean };

/**
 * The children of that name. Walked rather than taken from a live collection,
 * which takes some parsers quadratic time in a list of thousands.
 */
function childrenNamed(parent: Element, name: string): Element[] {
  const found: Element[] = [];
  for (let el = parent.firstElementChild; el; el = el.nextElementSibling) {
    if (el.localName === name) found.push(el);
  }
  return found;
}

async function readXml(
  zip: JSZip,
  path: string,
): Promise<Document | undefined> {
  try {
    const xml = await zip.file(path)?.async('string');
    return xml ? tryParseXml(xml) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Paths of the parts `partPath` refers to by a type that ends in `suffix`. The
 * start of a type differs between the transitional and strict formats.
 */
async function relatedParts(
  zip: JSZip,
  partPath: string,
  suffixes: string[],
): Promise<string[][]> {
  let xml: string | undefined;
  try {
    xml = await zip.file(relationshipsPathFor(partPath))?.async('string');
  } catch {
    xml = undefined;
  }
  const rels = [...parsePartRelationships(xml).values()].filter(
    (rel) => !rel.external,
  );
  return suffixes.map((suffix) => [
    ...new Set(
      rels
        .filter((rel) => rel.type.endsWith(suffix))
        .map((rel) => resolvePartTarget(partPath, rel.target)),
    ),
  ]);
}

/** An `xsd:dateTime` in ms. Office leaves the zone out and means UTC. */
function parseTime(value: string | null): number | undefined {
  if (!value) return undefined;
  const ms = Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(value) ? value : `${value}Z`);
  return Number.isNaN(ms) ? undefined : ms;
}

async function readWorkbook(zip: JSZip): Promise<WorkbookComments> {
  const people = new Map<string, string>();
  const [parts] = await relatedParts(zip, 'xl/workbook.xml', [PersonSuffix]);
  for (const path of parts) {
    const root = (await readXml(zip, path))?.documentElement;
    for (const person of root ? childrenNamed(root, 'person') : []) {
      const id = person.getAttribute('id')?.toUpperCase();
      const name = person.getAttribute('displayName');
      if (id && name && !people.has(id)) people.set(id, decodeText(name));
    }
  }
  const core = await readXml(zip, 'docProps/core.xml');
  const modified =
    core && parseTime(readText(firstChildByLocalName(core, 'modified')).trim());
  const now = Date.now();
  return {
    people,
    fallbackTime: Math.min(modified ?? now, now),
    comments: 0,
    chars: 0,
  };
}

/** Reads the `_x000D_` form of a character, and one kind of line break. */
function decodeText(text: string): string {
  return (
    text
      .replace(/_x([0-9a-f]{4})_/gi, (_, hex: string) =>
        String.fromCharCode(parseInt(hex, 16)),
      )
      .replace(/\r\n?/g, '\n')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  );
}

/**
 * A name and nothing else, as slides does for an imported comment. The id is
 * not one a user can have, so nobody owns the comment or is notified by it.
 */
function importedAuthor(name: string | undefined): CommentAuthor {
  const username =
    (name ?? '').replace(/\s+/g, ' ').trim().slice(0, MaxAuthorName) || '?';
  return { userId: `import:${username}`, username };
}

/** Text that spells a mention would notify whoever it names. */
function withoutMentions(body: string): string {
  const flat = mentionBodyToPlainText(body);
  // Taking a mention out can put the halves of another together.
  return parseMentionBody(flat).some(({ type }) => type === 'mention')
    ? flat.replace(/@\[/g, '@ [')
    : flat;
}

/** The first cell of a `ref`, or undefined for one off the grid. */
function cellOf(element: Element): Ref | undefined {
  const ref = parseSqref(element.getAttribute('ref') ?? '')?.[0][0];
  return ref && ref.r <= XlsxMaxRow && ref.c <= XlsxMaxColumn ? ref : undefined;
}

class SheetCommentReader {
  skipped = 0;
  readonly threads: ReadThread[] = [];
  /** Ids of the threads seen, for the notes that stand for them. */
  private readonly threadIds = new Set<string>();

  constructor(private readonly workbook: WorkbookComments) {}

  /** The comment, or undefined for one without text or past the bounds. */
  private comment(
    author: string | undefined,
    text: string,
    createdAt: number | undefined,
  ): Comment | undefined {
    const { workbook } = this;
    const body = withoutMentions(text).trim();
    if (
      !body ||
      body.length > MaxCommentText ||
      workbook.comments >= MaxComments ||
      workbook.chars + body.length > MaxChars
    ) {
      this.skipped += 1;
      return undefined;
    }
    workbook.comments += 1;
    workbook.chars += body.length;
    return {
      id: randomUuid(),
      author: importedAuthor(author),
      body,
      createdAt: createdAt ?? workbook.fallbackTime,
    };
  }

  readThreaded(root: Element): void {
    const idOf = (el: Element, name: string) =>
      el.getAttribute(name)?.toUpperCase() ?? '';
    const all = childrenNamed(root, 'threadedComment');
    const byId = new Map<string, Element>();
    for (const el of all) {
      const id = idOf(el, 'id');
      if (id && !byId.has(id)) byId.set(id, el);
    }
    // Excel answers the first comment only; a deeper reply joins its thread.
    const roots = new Map<Element, Element>();
    const rootOf = (el: Element): Element => {
      const path = new Set<Element>();
      let at = el;
      for (;;) {
        const known = roots.get(at);
        const parent = known ?? byId.get(idOf(at, 'parentId'));
        path.add(at);
        if (!parent || path.has(parent)) break;
        at = parent;
        if (known) break;
      }
      for (const step of path) roots.set(step, at);
      return at;
    };
    // A reply can come before what it answers.
    const groups = new Map<Element, Element[]>();
    for (const el of all) {
      const first = rootOf(el);
      const group = groups.get(first);
      if (!group) groups.set(first, el === first ? [el] : [first, el]);
      else if (el !== first) group.push(el);
    }

    for (const [first, group] of groups) {
      this.threadIds.add(idOf(first, 'id'));
      const ref = cellOf(first);
      if (!ref) {
        this.skipped += group.length;
        continue;
      }
      // What was said in reply to a comment without text still stands.
      const comments = group.flatMap(
        (el) =>
          this.comment(
            this.workbook.people.get(idOf(el, 'personId')),
            decodeText(readText(firstDirectChild(el, 'text'))),
            parseTime(el.getAttribute('dT')),
          ) ?? [],
      );
      const resolved = ['1', 'true'].includes(first.getAttribute('done') ?? '');
      if (comments.length > 0) this.threads.push({ ref, comments, resolved });
    }
  }

  readNotes(root: Element): void {
    const list = firstDirectChild(root, 'authors');
    const authors = list ? childrenNamed(list, 'author').map(readText) : [];
    const notes = firstDirectChild(root, 'commentList');
    for (const el of notes ? childrenNamed(notes, 'comment') : []) {
      const author = decodeText(
        authors[Number(el.getAttribute('authorId') ?? NaN)] ?? '',
      );
      const threadId = /^tc=(\{.*\})$/.exec(author)?.[1].toUpperCase();
      if (threadId && this.threadIds.has(threadId)) continue;

      let text = noteText(firstDirectChild(el, 'text'));
      if (threadId) {
        // The thread is lost, but its note repeats what was said.
        text = text.replace(/^\[Threaded comment\][^]*?\n\nComment:\n/, '');
      } else if (author && text.startsWith(`${author}:\n`)) {
        text = text.slice(author.length + 2);
      }
      const ref = cellOf(el);
      if (!ref) {
        this.skipped += 1;
        continue;
      }
      const comment = this.comment(threadId ? '' : author, text, undefined);
      if (comment) {
        this.threads.push({ ref, comments: [comment], resolved: false });
      }
    }
  }
}

/** The text of a note: plain, or in runs. Phonetic hints are left out. */
function noteText(element: Element | null): string {
  if (!element) return '';
  return decodeText(
    Array.from(element.children)
      .map((child) => {
        if (child.localName === 't') return readText(child);
        return child.localName === 'r'
          ? readText(firstDirectChild(child, 't'))
          : '';
      })
      .join(''),
  );
}

/** Reads the comments of a sheet into it. Returns how many were left out. */
export async function importWorksheetComments(params: {
  zip: JSZip;
  worksheetPath: string;
  worksheet: Worksheet;
  /** Id the sheet's tab will have, which a comment's anchor names. */
  tabId: string;
}): Promise<number> {
  const { zip, worksheetPath, worksheet, tabId } = params;
  const [threadedParts, noteParts] = await relatedParts(zip, worksheetPath, [
    ThreadedCommentSuffix,
    NotesSuffix,
  ]);
  if (threadedParts.length + noteParts.length === 0) return 0;

  let workbook = workbooks.get(zip);
  if (!workbook) workbooks.set(zip, (workbook = readWorkbook(zip)));
  const reader = new SheetCommentReader(await workbook);
  for (const path of threadedParts) {
    const doc = await readXml(zip, path);
    if (doc) reader.readThreaded(doc.documentElement);
    else reader.skipped += 1;
  }
  for (const path of noteParts) {
    const doc = await readXml(zip, path);
    if (doc) reader.readNotes(doc.documentElement);
    else reader.skipped += 1;
  }
  addThreads(worksheet, tabId, reader.threads);
  return reader.skipped;
}

function addThreads(
  worksheet: Worksheet,
  tabId: string,
  threads: ReadThread[],
): void {
  if (threads.length === 0) return;
  // Nobody can select a cell under a merge to see its comment.
  const { coverToAnchor } = buildMergeCoverMap(
    safeWorksheetRecordEntries<MergeSpan>(worksheet.merges),
  );
  const placed = threads.map((thread) => {
    const anchor = coverToAnchor.get(toSref(thread.ref));
    return anchor ? { ...thread, ref: parseRef(anchor) } : thread;
  });
  // One step to the furthest cell, which makes a far one's sheet sparse.
  const furthest = { r: 1, c: 1 };
  for (const { ref } of placed) {
    furthest.r = Math.max(furthest.r, ref.r);
    furthest.c = Math.max(furthest.c, ref.c);
  }
  ensureWorksheetExtent(worksheet, furthest);
  const { rows, cols } = worksheetAxes(worksheet);

  worksheet.comments ??= {};
  for (const { ref, comments, resolved } of placed) {
    const id = randomUuid();
    worksheet.comments[id] = {
      id,
      anchor: { kind: 'sheet-cell', tabId, ...refToAnchor(ref, rows, cols)! },
      comments,
      resolved,
      createdAt: comments[0].createdAt,
    };
  }
}
