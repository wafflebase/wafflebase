/**
 * Footnotes and endnotes for the DOCX import.
 *
 * Footnotes the body refers to are kept as such. An endnote, and a footnote
 * with the author's own mark, other than decimal numbers or a reference in
 * another note, becomes a superscript number and follows the document as
 * ordinary paragraphs, as in the Hangul importer.
 * Numbers run through the whole document even where Word restarts them per
 * page or section: in one list at the end, two notes "1" could not be told
 * apart.
 */
import { formatNumber } from './docx-numbering.js';
import { generateBlockId } from '../model/types.js';
import { childElements, childNamed, childVal, wAttr } from './docx-xml.js';

export const NOTE_KINDS = ['footnote', 'endnote'] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

export interface DocxNote {
  /** Its `w:footnote` / `w:endnote`, holding the paragraphs. */
  el: Element;
  /** The number it is shown with; empty when the author wrote a mark instead. */
  label: string;
  /** Set for one that is kept as a footnote (`Footnote.id`). */
  id?: string;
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

  /**
   * Register the note `reference` points to, and return the number to show
   * there, or the id of the footnote it becomes. `inNote` for a reference in a note.
   */
  refer(reference: Element, inNote = false): string | { footnote: string } {
    const kind: NoteKind = reference.localName === 'endnoteReference' ? 'endnote' : 'footnote';
    const id = wAttr(reference, 'id') ?? '';
    const known = this.byId.get(`${kind} ${id}`);
    const shown = ({ id: footnote, label }: DocxNote) => (footnote && !inNote ? { footnote } : label);
    if (known) return shown(known);
    const el = this.unused[kind].get(id);
    if (!el) return '';
    // The author's own mark follows as text, and takes no number.
    const custom = !['0', 'false', 'off'].includes(wAttr(reference, 'customMarkFollows') ?? 'off');
    const format = this.format(kind);
    const kept = kind === 'footnote' && !custom && !inNote && format === 'decimal';
    const note: DocxNote = {
      el, label: custom ? '' : formatNumber(++this.counts[kind], format), ...(kept && { id: generateBlockId() }),
    };
    this.byId.set(`${kind} ${id}`, note);
    this.used[kind].push(note);
    return shown(note);
  }

  private format(kind: NoteKind): string {
    for (const el of this.settings) {
      const format = childVal(childNamed(el, `${kind}Pr`), 'numFmt');
      if (format) return format;
    }
    return kind === 'endnote' ? 'lowerRoman' : 'decimal';
  }
}
