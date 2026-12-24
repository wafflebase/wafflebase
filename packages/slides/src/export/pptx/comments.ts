import type { SlideComment, SlideCommentThread } from '../../model/comments.js';
import { elementFrames, liveTextRange, withoutMentions } from '../../model/comments.js';
import { buildElementWorldLookup } from '../../model/group.js';
import { clampFraction } from '../../model/frame-fraction.js';
import type { Slide } from '../../model/presentation.js';
import { guidFor } from './guid.js';
import { pxToEmu } from './units.js';
import { escapeXmlAttr, escapeXmlText, xmlChars } from './xml.js';

/**
 * Modern (threaded) comments, [MS-PPTX] 5.14: PowerPoint 2021 and 365 read
 * them with their replies, resolved state and the shape they are on.
 */
const P188 = 'http://schemas.microsoft.com/office/powerpoint/2018/8/main';
const PC = 'http://schemas.microsoft.com/office/powerpoint/2013/main/command';
const AC = 'http://schemas.microsoft.com/office/drawing/2013/main/command';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

export const CT_COMMENTS = 'application/vnd.ms-powerpoint.comments+xml';
export const CT_COMMENT_AUTHORS = 'application/vnd.ms-powerpoint.authors+xml';

/** The authors met so far, for the one part that lists them. */
export class CommentAuthorList {
  private readonly names = new Map<string, string>();

  /** The id `author` has in the file. Our own user id stays out of it. */
  idOf(author: SlideComment['author']): string {
    const name = xmlChars(author.username) || '?';
    const id = guidFor(`${author.userId}\n${name}`);
    this.names.set(id, name);
    return id;
  }

  toXml(): string {
    const authors = [...this.names].map(([id, name]) => {
      const initials = name.split(/\s+/).map((w) => [...w][0] ?? '').join('').slice(0, 4);
      const n = escapeXmlAttr(name);
      // `None`: known by name alone ([MS-PPTX] 2.4.3.7).
      return `<p188:author id="${id}" name="${n}" initials="${escapeXmlAttr(xmlChars(initials))}" userId="${n}" providerId="None"/>`;
    });
    return `${XML}<p188:authorLst xmlns:a="${A}" xmlns:r="${R}" xmlns:p188="${P188}">${authors.join('')}</p188:authorLst>`;
  }
}

/** The extension of `<p:sld>` that names its comments part ([MS-PPTX] 5.14). */
export function commentRelExtXml(rId: string): string {
  return (
    `<p:extLst><p:ext uri="{6950BFC3-D8DA-4A85-94F7-54DA5524770B}">` +
    `<p188:commentRel xmlns:p188="${P188}" r:id="${rId}"/></p:ext></p:extLst>`
  );
}

/** The moniker of each kind of shape, by the name of its non-visual properties. */
const MONIKER: Record<string, string> = {
  nvSpPr: 'spMk',
  nvPicPr: 'picMk',
  nvGrpSpPr: 'grpSpMk',
  nvGraphicFramePr: 'graphicFrameMk',
  nvCxnSpPr: 'cxnSpMk',
};

/** Moniker tag and shape id of each element, read off the slide as written. */
function shapesOf(slideXml: string): Map<string, { tag: string; id: string }> {
  const out = new Map<string, { tag: string; id: string }>();
  for (const [, nv, id, name] of slideXml.matchAll(/<p:(nv\w+)><p:cNvPr id="(\d+)" name="([^"]*)"/g)) {
    const tag = MONIKER[nv];
    if (tag && !out.has(name)) out.set(name, { tag, id });
  }
  return out;
}

/** The comments part of `slide`, which was written as `slideXml` with `sldId`. */
export function commentsToXml(
  threads: readonly SlideCommentThread[],
  slide: Slide,
  slideXml: string,
  sldId: number,
  authors: CommentAuthorList,
): string {
  const frames = elementFrames(slide.elements);
  const shapes = shapesOf(slideXml);
  const slideMk = `<pc:docMk xmlns:pc="${PC}"/><pc:sldMk xmlns:pc="${PC}" sldId="${sldId}"/>`;
  const pos = (x: number, y: number): string => `<p188:pos x="${pxToEmu(x)}" y="${pxToEmu(y)}"/>`;

  const anchorXml = ({ anchor: { elementId, u, v, x, y, text } }: SlideCommentThread): string => {
    const frame = elementId === undefined ? undefined : frames.get(elementId);
    const shape = elementId === undefined ? undefined : shapes.get(escapeXmlAttr(elementId));
    if (frame && shape) {
      const el = text && buildElementWorldLookup(slide.elements).get(elementId!);
      const range = el && liveTextRange(el, text);
      const list = range ? 'txMkLst' : 'deMkLst';
      return (
        `<ac:${list} xmlns:ac="${AC}">${slideMk}<ac:${shape.tag} id="${shape.id}"/>` +
        (range ? `<ac:txMk cp="${range.start}" len="${range.length}"/>` : '') +
        `</ac:${list}>` +
        pos(clampFraction(u ?? 0.5) * frame.w, clampFraction(v ?? 0.5) * frame.h)
      );
    }
    return (
      `<pc:sldMkLst xmlns:pc="${PC}">${slideMk}</pc:sldMkLst>` +
      (Number.isFinite(x) && Number.isFinite(y) ? pos(x!, y!) : '')
    );
  };

  const cms = threads.flatMap((t) => {
    const [root, ...replies] = t.comments;
    if (!root) return [];
    const replyLst = replies
      .map((c) => `<p188:reply ${commentAttrs(`${t.id}/${c.id}`, c, authors)}>${textXml(c.body)}</p188:reply>`)
      .join('');
    return (
      `<p188:cm ${commentAttrs(t.id, root, authors)}${t.resolved ? ' status="resolved"' : ''}>` +
      anchorXml(t) +
      (replyLst && `<p188:replyLst>${replyLst}</p188:replyLst>`) +
      textXml(root.body) +
      `</p188:cm>`
    );
  });
  return `${XML}<p188:cmLst xmlns:a="${A}" xmlns:r="${R}" xmlns:p188="${P188}">${cms.join('')}</p188:cmLst>`;
}

function commentAttrs(key: string, c: SlideComment, authors: CommentAuthorList): string {
  const at = new Date(Number(c.createdAt));
  // Without a zone, as Office writes it, which is UTC.
  const created = (Number.isNaN(at.getTime()) ? new Date(0) : at).toISOString().slice(0, -1);
  return `id="${guidFor(key)}" authorId="${authors.idOf(c.author)}" created="${created}"`;
}

function textXml(body: string): string {
  const paragraphs = xmlChars(withoutMentions(body))
    .split(/\r\n?|\n/)
    .map((line) => (line ? `<a:p><a:r><a:rPr/><a:t>${escapeXmlText(line)}</a:t></a:r></a:p>` : '<a:p/>'));
  return `<p188:txBody><a:bodyPr/><a:lstStyle/>${paragraphs.join('')}</p188:txBody>`;
}
