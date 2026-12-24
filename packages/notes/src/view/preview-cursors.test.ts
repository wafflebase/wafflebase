import { describe, it, expect, beforeEach } from 'vitest';
import { NotePreview } from './preview.js';
import { PreviewCursors, type PreviewPeerCursor } from './preview-cursors.js';

/**
 * jsdom lays nothing out, so every `offsetTop`/`offsetHeight` is 0 and the
 * markers' *geometry* cannot be asserted — what these tests pin is which
 * markers exist, on which block, and what they carry.
 */
function peer(over: Partial<PreviewPeerCursor> = {}): PreviewPeerCursor {
  return {
    clientID: 'c1',
    name: 'Alice',
    color: 'hsl(210, 70%, 55%)',
    line: 0,
    fromLine: 0,
    toLine: 0,
    ...over,
  };
}

const MARKDOWN = ['# Title', '', 'First para.', '', 'Second para.'].join('\n');

describe('preview source-line tagging', () => {
  it('tags every top-level block with its source range', () => {
    const preview = new NotePreview();
    preview.render(MARKDOWN);

    const heading = preview.el.querySelector('h1');
    expect(heading?.getAttribute('data-source-line')).toBe('0');
    const paragraphs = preview.el.querySelectorAll('p');
    expect(paragraphs[0]?.getAttribute('data-source-line')).toBe('2');
    expect(paragraphs[1]?.getAttribute('data-source-line')).toBe('4');
  });

  it('tags a multi-line block with its last line, not the blank after it', () => {
    const preview = new NotePreview();
    preview.render('> quoted\n> lines\n\nafter');

    const quote = preview.el.querySelector('blockquote');
    expect(quote?.getAttribute('data-source-line')).toBe('0');
    expect(quote?.getAttribute('data-source-line-end')).toBe('1');
  });

  it('tags a fenced code block, which renders through its own rule', () => {
    const preview = new NotePreview();
    preview.render('```js\nconst x = 1;\n```');

    const wrapper = preview.el.querySelector('.note-code-wrapper');
    expect(wrapper?.getAttribute('data-source-line')).toBe('0');
    expect(wrapper?.getAttribute('data-source-line-end')).toBe('2');
  });

  it('still tags task items with the line their checkbox sits on', () => {
    const preview = new NotePreview();
    preview.render('- [ ] one\n- [x] two');

    const items = preview.el.querySelectorAll('.task-list-item');
    expect(items[0]?.getAttribute('data-source-line')).toBe('0');
    expect(items[1]?.getAttribute('data-source-line')).toBe('1');
  });
});

describe('PreviewCursors', () => {
  let preview: NotePreview;
  let cursors: PreviewCursors;

  beforeEach(() => {
    preview = new NotePreview();
    document.body.appendChild(preview.el);
    preview.render(MARKDOWN);
    cursors = new PreviewCursors(preview.el);
  });

  const overlay = () =>
    preview.el.querySelector('[data-role="note-preview-cursors"]');

  it("draws a bar and a name label on the peer's block", () => {
    cursors.setPeers([peer({ line: 2, fromLine: 2, toLine: 2 })]);

    const bar = overlay()?.querySelector(
      '.note-preview-cursor-bar',
    ) as HTMLElement;
    const label = overlay()?.querySelector('.note-preview-cursor-label');
    // On the first paragraph (source line 2) — not merely somewhere.
    expect(bar.dataset.cursorLine).toBe('2');
    expect(label?.textContent).toBe('Alice');
    // The peer's own color, normalized to `rgb()` by the CSS parser.
    expect((bar as HTMLElement).style.backgroundColor).toBe(
      'rgb(60, 140, 221)',
    );
  });

  it('tints the blocks a selection spans and leaves the rest alone', () => {
    cursors.setPeers([peer({ line: 4, fromLine: 0, toLine: 4 })]);

    // Heading + both paragraphs — three top-level blocks in the range.
    expect(
      overlay()?.querySelectorAll('.note-preview-cursor-tint'),
    ).toHaveLength(3);

    cursors.setPeers([peer({ line: 2, fromLine: 2, toLine: 2 })]);
    expect(
      overlay()?.querySelectorAll('.note-preview-cursor-tint'),
    ).toHaveLength(0);
  });

  it('stacks at most three labels on one block, then an overflow chip', () => {
    cursors.setPeers(
      ['a', 'b', 'c', 'd', 'e'].map((id) =>
        peer({
          clientID: id,
          name: id.toUpperCase(),
          line: 2,
          fromLine: 2,
          toLine: 2,
        }),
      ),
    );

    expect(
      overlay()?.querySelectorAll('.note-preview-cursor-label'),
    ).toHaveLength(3);
    expect(
      overlay()?.querySelector('.note-preview-cursor-overflow')?.textContent,
    ).toBe('+2');
    // One bar for the block, not one per peer.
    expect(
      overlay()?.querySelectorAll('.note-preview-cursor-bar'),
    ).toHaveLength(1);
  });

  it('refuses a color that is not recognizably one', () => {
    cursors.setPeers([
      peer({ color: 'red; position: fixed', line: 0, fromLine: 0, toLine: 4 }),
    ]);

    const bar = overlay()?.querySelector(
      '.note-preview-cursor-bar',
    ) as HTMLElement;
    const label = overlay()?.querySelector(
      '.note-preview-cursor-label',
    ) as HTMLElement;
    const tint = overlay()?.querySelector(
      '.note-preview-cursor-tint',
    ) as HTMLElement;
    // Replaced with the neutral fallback rather than rendered — asserted as
    // the fallback's own value, not merely as "the declaration list did not
    // grow": dropping the sanitizer would leave these empty (the CSS parser
    // refuses the malformed value) and the markers invisible, which an
    // assertion about the absence of `fixed` would have called a pass.
    const fallback = 'rgb(156, 163, 175)'; // FALLBACK_PEER_COLOR, #9ca3af
    expect(bar.style.backgroundColor).toBe(fallback);
    expect(label.style.backgroundColor).toBe(fallback);
    expect(tint.style.backgroundColor).toBe(fallback);
    expect(bar.getAttribute('style')).not.toContain('fixed');
  });

  it('strips the invisible characters out of a peer name', () => {
    // A right-to-left override and a zero-width joiner: a forged name reads as
    // somebody else's, and a label is the second surface that renders one.
    cursors.setPeers([
      peer({ name: 'A\u202Elice\u200D', line: 2, fromLine: 2, toLine: 2 }),
    ]);

    const label = overlay()?.querySelector(
      '.note-preview-cursor-label',
    ) as HTMLElement;
    expect(label.textContent).toBe('Alice');
    expect(label.title).toBe('Alice');
  });

  it('removes every marker while disabled and restores them after', () => {
    cursors.setPeers([peer({ line: 2, fromLine: 2, toLine: 2 })]);
    cursors.setEnabled(false);
    expect(overlay()).toBeNull();

    cursors.setEnabled(true);
    expect(
      overlay()?.querySelectorAll('.note-preview-cursor-bar'),
    ).toHaveLength(1);
  });

  it('places the markers again after the preview re-renders', () => {
    cursors.setPeers([peer({ line: 2, fromLine: 2, toLine: 2 })]);
    preview.render('New first line\n\n' + MARKDOWN);

    // The editor places the markers after every render with `setPeers`. The
    // block moved two lines down, and the marker must resolve to it there.
    cursors.setPeers([peer({ line: 4, fromLine: 4, toLine: 4 })]);
    const bars = overlay()?.querySelectorAll<HTMLElement>(
      '.note-preview-cursor-bar',
    );
    expect(bars).toHaveLength(1);
    expect(bars?.[0].dataset.cursorLine).toBe('4');
  });

  it('follows a peer only when their block is in the preview', () => {
    const scrolled: number[] = [];
    preview.el.scrollTo = ((opts: ScrollToOptions) => {
      scrolled.push(opts.top ?? 0);
    }) as typeof preview.el.scrollTo;

    cursors.setPeers([peer({ line: 2, fromLine: 2, toLine: 2 })]);
    expect(cursors.canFollow('c1')).toBe(true);
    expect(cursors.scrollToPeer('c1')).toBe(true);
    expect(scrolled).toHaveLength(1);

    expect(cursors.canFollow('nobody')).toBe(false);
    expect(cursors.scrollToPeer('nobody')).toBe(false);
    expect(scrolled).toHaveLength(1);
  });

  it('marks the preceding block for a caret on a blank line', () => {
    // Line 3 is the blank between the two paragraphs and renders to nothing.
    cursors.setPeers([peer({ line: 3, fromLine: 3, toLine: 3 })]);
    const bars = overlay()?.querySelectorAll<HTMLElement>(
      '.note-preview-cursor-bar',
    );
    expect(bars).toHaveLength(1);
    // The paragraph it follows (line 2), not the one after it.
    expect(bars?.[0].dataset.cursorLine).toBe('2');
  });
});
