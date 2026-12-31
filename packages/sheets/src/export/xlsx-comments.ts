import { mentionBodyToPlainText } from '../comment/mentions';
import type { Comment, Thread } from '../comment/types';
import { parseRef, toSref } from '../model/core/coordinates';
import type { MergeSpan, Ref, Sref } from '../model/core/types';
import { anchorToRef } from '../model/workbook/anchor-conversion';
import { worksheetAxes } from '../model/workbook/axis-index';
import { safeWorksheetRecordEntries } from '../model/workbook/worksheet-record';
import { buildMergeCoverMap } from '../model/worksheet/merging';
import { XlsxMaxColumn, XlsxMaxRow } from './xlsx-formula';
import {
  OfficeRelationshipNs,
  PartRelationships,
  type SheetPartContext,
  type XlsxPackage,
} from './xlsx-package';
import { escapeCellText, escapeXml, XmlHeader } from './xlsx-text';

// Content and relationship types: [MS-XLSX] 2.1 (Threaded Comments, Persons)
// and ECMA-376 Part 1, 12.3.3 (Comments).
const MainNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const ThreadedNs =
  'http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments';
const ThreadedRelationshipNs =
  'http://schemas.microsoft.com/office/2017/10/relationships';

/** Characters Excel takes in one comment. */
const MaxCommentText = 32767;

/** What Excel itself puts in the note that stands for a thread. */
const NoteHeader =
  '[Threaded comment]\n\nYour version of Excel allows you to read this threaded comment; however, any edits to it will get removed if the file is opened in a newer version of Excel. Learn more: https://go.microsoft.com/fwlink/?linkid=870924';

/** Shape ids come in blocks of this many, each block used by one sheet. */
const ShapeIdBlock = 1024;

type WrittenComment = {
  id: string;
  author: string;
  text: string;
  createdAt: number;
};
type WrittenThread = { comments: WrittenComment[]; resolved: boolean };
type CellThread = WrittenThread & { ref: Ref; sref: Sref };

/** FNV-1a over UTF-16 code units, from `seed`. */
function hash32(text: string, seed: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  }
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  return (h ^ (h >>> 13)) >>> 0;
}

/** Always the same GUID for the same `key`, so that two exports agree. */
function guidFor(key: string): string {
  const hex = [1, 2, 3, 4]
    .map((n) => hash32(key, n).toString(16).padStart(8, '0'))
    .join('')
    .toUpperCase();
  // Version 4, variant 1: the form of a random one.
  return `{${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}}`;
}

/** The name alone. A user name can be or hold an address, which stays out. */
function authorName(comment: Comment): string {
  const name = String(comment.author?.username ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return name.replace(/([^\s@<>()]+)@[^\s@<>()]+/g, '$1') || '?';
}

/** `text` in at most `length` characters, without half a surrogate pair. */
function cut(text: string, length: number): string {
  return text.length > length
    ? text.slice(0, length).replace(/[\ud800-\udbff]$/, '')
    : text;
}

/** ` dT="…"` in UTC, which has no zone in the file. Not set for a bad time. */
function timeAttribute(createdAt: number): string {
  const time = new Date(createdAt);
  const year = time.getUTCFullYear();
  if (!(year >= 1900 && year <= 9999)) return '';
  // Excel writes hundredths.
  return ` dT="${time.toISOString().slice(0, -2)}"`;
}

/** The note older versions show for a thread. */
function noteText({ comments: [root, ...replies] }: WrittenThread): string {
  const indent = (text: string) => `    ${text}`;
  return cut(
    [
      `${NoteHeader}\n\nComment:\n${indent(root.text)}`,
      ...replies.map((reply) => `Reply:\n${indent(reply.text)}`),
    ].join('\n'),
    MaxCommentText,
  );
}

/** Excel does not open a note without a shape to show it in. */
function noteShape({ r, c }: Ref, id: number, order: number): string {
  // Beside the cell, but on the grid.
  const left = Math.min(c, XlsxMaxColumn - 3);
  const top = Math.min(Math.max(0, r - 2), XlsxMaxRow - 5);
  return (
    `<v:shape id="_x0000_s${id}" type="#_x0000_t202" style="position:absolute;margin-left:60pt;margin-top:2pt;width:108pt;height:60pt;z-index:${order};visibility:hidden" fillcolor="infoBackground [80]" strokecolor="none [81]" o:insetmode="auto">` +
    '<v:fill color2="infoBackground [80]"/><v:shadow color="none [81]" obscured="t"/><v:path o:connecttype="none"/>' +
    '<v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox>' +
    '<x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/>' +
    `<x:Anchor>${left}, 15, ${top}, 2, ${left + 2}, 15, ${top + 4}, 16</x:Anchor>` +
    `<x:AutoFill>False</x:AutoFill><x:Row>${r - 1}</x:Row><x:Column>${c - 1}</x:Column></x:ClientData></v:shape>`
  );
}

/** Writes the comments of a workbook. Its authors are one part for all sheets. */
export class XlsxComments {
  /** Display name to the id a comment names its author by. */
  private readonly persons = new Map<string, string>();
  private nextShapeBlock = 1;

  /** Returns the `<legacyDrawing>` element of the worksheet, or ''. */
  writeSheet(context: SheetPartContext): string {
    const threads = this.threadsByCell(context);
    if (threads.length === 0) return '';
    const { pkg, rels } = context;

    const threaded = pkg.nextPath('xl/threadedComments/threadedComment');
    pkg.addPart(
      threaded,
      'application/vnd.ms-excel.threadedcomments+xml',
      this.threadedXml(threads),
    );
    rels.add(`${ThreadedRelationshipNs}/threadedComment`, `/${threaded}`);

    const notes = pkg.nextPath('xl/comments');
    pkg.addPart(
      notes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml',
      this.notesXml(threads),
    );
    rels.add(`${OfficeRelationshipNs}/comments`, `/${notes}`);

    const shapes = pkg.nextPath('xl/drawings/vmlDrawing', 'vml');
    pkg.addFile(
      shapes,
      'application/vnd.openxmlformats-officedocument.vmlDrawing',
      this.shapesXml(threads),
    );
    const id = rels.add(`${OfficeRelationshipNs}/vmlDrawing`, `/${shapes}`);
    return `<legacyDrawing r:id="${id}"/>`;
  }

  /** Writes the parts the sheets share, once they are all written. */
  finish(pkg: XlsxPackage, workbookRels: PartRelationships): void {
    if (this.persons.size === 0) return;
    // `None`: known by name alone ([MS-XLSX] 2.6.203).
    const persons = [...this.persons].map(([name, id]) => {
      const text = escapeCellText(name);
      return `<person displayName="${text}" id="${id}" userId="${text}" providerId="None"/>`;
    });
    pkg.addPart(
      'xl/persons/person.xml',
      'application/vnd.ms-excel.person+xml',
      `${XmlHeader}<personList xmlns="${ThreadedNs}" xmlns:x="${MainNs}">${persons.join('')}</personList>`,
    );
    workbookRels.add(`${ThreadedRelationshipNs}/person`, 'persons/person.xml');
  }

  /** The threads to write, one for each cell, and counts the others. */
  private threadsByCell({ ws, tabId, report }: SheetPartContext): CellThread[] {
    const threads = safeWorksheetRecordEntries<Thread>(ws.comments);
    if (threads.length === 0) return [];
    const { rows, cols } = worksheetAxes(ws);
    // Excel keeps comments on the first cell of a merge only.
    const { coverToAnchor } = buildMergeCoverMap(
      safeWorksheetRecordEntries<MergeSpan>(ws.merges),
    );
    const byCell = new Map<Sref, WrittenThread[]>();
    for (const [threadId, thread] of threads) {
      const at = thread.anchor && anchorToRef(thread.anchor, rows, cols);
      const sref = at && (coverToAnchor.get(toSref(at)) ?? toSref(at));
      const ref = sref && parseRef(sref);
      if (!ref || ref.r > XlsxMaxRow || ref.c > XlsxMaxColumn) {
        report.comments += thread.comments?.length || 1;
        continue;
      }
      const comments = (thread.comments ?? []).flatMap((comment, i) => {
        const body = mentionBodyToPlainText(comment.body).replace(
          /\r\n?/g,
          '\n',
        );
        const empty = !escapeXml(body).trim();
        if (empty || body.length > MaxCommentText) report.comments += 1;
        if (empty) return [];
        return {
          id: guidFor(`${tabId}/${threadId}/${i}/${comment.id}`),
          author: authorName(comment),
          text: cut(body, MaxCommentText),
          // A document holds its times as bigint.
          createdAt: Number(comment.createdAt),
        };
      });
      if (comments.length === 0) continue;
      const others = byCell.get(sref!);
      const written = { comments, resolved: !!thread.resolved };
      if (others) others.push(written);
      else byCell.set(sref!, [written]);
    }
    return [...byCell]
      .map(([sref, all]) => ({
        sref,
        ref: parseRef(sref),
        // Excel has one thread for a cell, so several become one in the order
        // things were said, which is open while any of them is.
        comments:
          all.length === 1
            ? all[0].comments
            : all
                .flatMap(({ comments }) => comments)
                .sort((a, b) => a.createdAt - b.createdAt),
        resolved: all.every(({ resolved }) => resolved),
      }))
      .sort((a, b) => a.ref.r - b.ref.r || a.ref.c - b.ref.c);
  }

  private personId(name: string): string {
    let id = this.persons.get(name);
    if (!id) this.persons.set(name, (id = guidFor(`person/${name}`)));
    return id;
  }

  private threadedXml(threads: CellThread[]): string {
    const items = threads.flatMap(({ sref, comments, resolved }) =>
      comments.map(
        ({ id, author, text, createdAt }, i) =>
          `<threadedComment ref="${sref}"${timeAttribute(createdAt)} personId="${this.personId(author)}" id="${id}"` +
          (i > 0
            ? ` parentId="${comments[0].id}"`
            : resolved
              ? ' done="1"'
              : '') +
          `><text>${escapeCellText(text)}</text></threadedComment>`,
      ),
    );
    return `${XmlHeader}<ThreadedComments xmlns="${ThreadedNs}" xmlns:x="${MainNs}">${items.join('')}</ThreadedComments>`;
  }

  private notesXml(threads: CellThread[]): string {
    const authors = threads.map(
      ({ comments }) => `<author>tc=${comments[0].id}</author>`,
    );
    const notes = threads.map(
      (thread, i) =>
        `<comment ref="${thread.sref}" authorId="${i}" shapeId="0" xr:uid="${thread.comments[0].id}">` +
        `<text><t xml:space="preserve">${escapeCellText(noteText(thread))}</t></text></comment>`,
    );
    return (
      `${XmlHeader}<comments xmlns="${MainNs}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="xr" xmlns:xr="http://schemas.microsoft.com/office/spreadsheetml/2014/revision">` +
      `<authors>${authors.join('')}</authors><commentList>${notes.join('')}</commentList></comments>`
    );
  }

  private shapesXml(threads: CellThread[]): string {
    const first = this.nextShapeBlock;
    // The first id of a block is not used, hence the one more.
    this.nextShapeBlock += Math.ceil((threads.length + 1) / ShapeIdBlock);
    const blocks: number[] = [];
    for (let n = first; n < this.nextShapeBlock; n++) blocks.push(n);
    const shapes = threads.map(({ ref }, i) =>
      noteShape(ref, first * ShapeIdBlock + i + 1, i + 1),
    );
    return (
      '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">' +
      `<o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${blocks.join(',')}"/></o:shapelayout>` +
      '<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>' +
      `${shapes.join('')}</xml>`
    );
  }
}
