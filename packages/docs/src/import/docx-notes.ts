/**
 * Footnotes and endnotes for the DOCX import.
 *
 * The model has no notes, so a reference becomes a superscript number and the
 * notes follow the document as ordinary paragraphs, as in the Hangul importer.
 * Numbers run through the whole document even where Word restarts them per
 * page or section: in one list at the end, two notes "1" could not be told
 * apart.
 */
import { formatNumber } from './docx-numbering.js';
import { childElements, childNamed, childVal, wAttr } from './docx-xml.js';

export const NOTE_KINDS = ['footnote', 'endnote'] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

export interface DocxNote {
  /** Its `w:footnote` / `w:endnote`, holding the paragraphs. */
  el: Element;
  /** The number it is shown with; empty when the author wrote a mark instead. */
  label: string;
}

export class DocxNotes {
  /** Notes referred to so far, in the order of their references. */
  readonly used: Record<NoteKind, DocxNote[]> = { footnote: [], endnote: [] };
  private readonly unused = { footnote: new Map<string, Element>(), endnote: new Map<string, Element>() };
  private readonly byId = new Map<string, DocxNote>();
  private readonly counts: Record<NoteKind, number> = { footnote: 0, endnote: 0 };

  /**
   * @param roots - Root element of each notes part the file has.
   * @param settings - Elements that may set the number format, the first to do so wins.
   */
  constructor(
    roots: Partial<Record<NoteKind, Element>>,
    private readonly settings: readonly (Element | null)[],
  ) {
    for (const kind of NOTE_KINDS) {
      for (const el of childElements(roots[kind])) {
        // A `w:type` marks the separator lines, which are not notes.
        const type = wAttr(el, 'type');
        if (el.localName === kind && (!type || type === 'normal')) this.unused[kind].set(wAttr(el, 'id') ?? '', el);
      }
    }
  }

  /** Register the note `reference` points to, and return the number to show there. */
  refer(reference: Element): string {
    const kind: NoteKind = reference.localName === 'endnoteReference' ? 'endnote' : 'footnote';
    const id = wAttr(reference, 'id') ?? '';
    const known = this.byId.get(`${kind} ${id}`);
    if (known) return known.label;
    const el = this.unused[kind].get(id);
    if (!el) return '';
    // The author's own mark follows as text, and takes no number.
    const custom = !['0', 'false', 'off'].includes(wAttr(reference, 'customMarkFollows') ?? 'off');
    const note = { el, label: custom ? '' : formatNumber(++this.counts[kind], this.format(kind)) };
    this.byId.set(`${kind} ${id}`, note);
    this.used[kind].push(note);
    return note.label;
  }

  private format(kind: NoteKind): string {
    for (const el of this.settings) {
      const format = childVal(childNamed(el, `${kind}Pr`), 'numFmt');
      if (format) return format;
    }
    return kind === 'endnote' ? 'lowerRoman' : 'decimal';
  }
}
