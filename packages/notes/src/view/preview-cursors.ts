import { sanitizeDisplayName } from '../display-name.js';
import { sanitizePeerColor } from './remote-selection.js';
import { BLOCK_END_LINE_ATTR, BLOCK_LINE_ATTR } from './preview.js';

/**
 * A peer's position in the note, in rendered-preview terms: the 0-based
 * source lines their caret and selection cover. `name` and `color` are the
 * peer's own self-reported presence values, sanitized here exactly as the
 * editor's caret widget sanitizes them (see `remote-selection.ts`) — this is
 * a second rendering surface for the same untrusted data, not a trusted one.
 */
export interface PreviewPeerCursor {
  clientID: string;
  name: string;
  color: string;
  /** 0-based line the peer's caret sits on. */
  line: number;
  /** 0-based first line their selection covers (= `line` when collapsed). */
  fromLine: number;
  /** 0-based last line their selection covers (= `line` when collapsed). */
  toLine: number;
}

/** Labels drawn before the rest collapse into a "+N" chip, as `AvatarStack`. */
const MAX_LABELS = 3;

/** Gap between the gutter bar and the block's left edge, in px. */
const BAR_OFFSET = 10;
const BAR_WIDTH = 3;

/** Where `scrollToPeer` parks the followed block below the pane's top edge. */
const FOLLOW_TOP_MARGIN = 24;

interface BlockBox {
  /** First and last source line (0-based, inclusive) the block renders. */
  from: number;
  to: number;
  el: HTMLElement;
}

/** Initials shown on a label, matching the presence avatars' two letters. */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

/**
 * Participant cursors drawn over the rendered markdown preview.
 *
 * The preview is plain HTML rebuilt wholesale by `NotePreview.render()`, so
 * presence cannot live inside it: an element written into the rendered
 * markdown is gone on the next keystroke. This is an overlay instead — one
 * absolutely-positioned layer, re-attached after each render, whose markers
 * are placed from the blocks' measured geometry. A caret move therefore
 * repositions markers (`setPeers`) and re-renders no markdown at all.
 *
 * Blocks are found by the `data-source-line` / `data-source-line-end`
 * attributes the preview's core rule puts on every top-level block.
 */
export class PreviewCursors {
  private readonly root: HTMLElement;
  private readonly overlay: HTMLDivElement;
  private peers: PreviewPeerCursor[] = [];
  private enabled = true;
  private readonly resizeObserver: ResizeObserver | undefined;

  constructor(root: HTMLElement) {
    this.root = root;
    // The overlay's children are positioned in the preview's own content
    // coordinates, so the preview has to be their containing block.
    if (getComputedStyle(root).position === 'static') {
      root.style.position = 'relative';
    }
    this.overlay = root.ownerDocument.createElement('div');
    this.overlay.dataset.role = 'note-preview-cursors';
    this.overlay.className = 'note-preview-cursors';
    // Zero-height: the layer is an origin for absolutely-positioned markers,
    // not a box of its own, so it can never add to the preview's scroll
    // height. `pointer-events: none` keeps every marker out of the way of
    // text selection and task clicks underneath it.
    Object.assign(this.overlay.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      width: '100%',
      height: '0',
      pointerEvents: 'none',
      zIndex: '2',
    });

    // Markers are placed from measured geometry, so a width change (the split
    // divider dragged, the window resized) invalidates every one of them.
    this.resizeObserver =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => this.draw());
    this.resizeObserver?.observe(root);
  }

  /** Whether cursors are currently drawn. */
  isEnabled(): boolean {
    return this.enabled;
  }

  /** Show or hide the cursors, leaving the known peers in place. */
  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    this.draw();
  }

  /** Replace the peer set and reposition the markers. */
  setPeers(peers: PreviewPeerCursor[]): void {
    this.peers = peers;
    this.draw();
  }

  /**
   * Re-place the markers against the preview as it stands now. Called after
   * every `NotePreview.render()`, which replaces the preview's `innerHTML`
   * and so detaches the overlay with it.
   */
  refresh(): void {
    this.draw();
  }

  /**
   * Scroll the preview to the block holding `clientID`'s caret ("follow the
   * presenter"). Returns false when that peer has no position, or the block
   * it maps to is not in the rendered output.
   */
  scrollToPeer(clientID: string): boolean {
    const peer = this.peers.find((p) => p.clientID === clientID);
    if (!peer) return false;
    const block = this.blockFor(this.blocks(), peer.line);
    if (!block) return false;
    const top = Math.max(0, block.el.offsetTop - FOLLOW_TOP_MARGIN);
    this.root.scrollTo({ top, behavior: 'smooth' });
    return true;
  }

  /** Whether `clientID` has a position the preview can scroll to. */
  canFollow(clientID: string): boolean {
    const peer = this.peers.find((p) => p.clientID === clientID);
    if (!peer) return false;
    return this.blockFor(this.blocks(), peer.line) !== null;
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
    this.overlay.remove();
  }

  /** Every top-level tagged block in the rendered output, in source order. */
  private blocks(): BlockBox[] {
    const boxes: BlockBox[] = [];
    for (const el of this.root.querySelectorAll(`[${BLOCK_LINE_ATTR}]`)) {
      if (!(el instanceof HTMLElement)) continue;
      // A nested block (a task item inside a list) carries the attribute too,
      // for click-to-toggle; the markers belong on the outermost block, whose
      // left edge is the gutter they are drawn in.
      if (el.parentElement?.closest(`[${BLOCK_LINE_ATTR}]`)) continue;
      const from = Number(el.getAttribute(BLOCK_LINE_ATTR));
      if (!Number.isInteger(from) || from < 0) continue;
      const rawTo = el.getAttribute(BLOCK_END_LINE_ATTR);
      const to = rawTo === null ? from : Number(rawTo);
      boxes.push({
        from,
        to: Number.isInteger(to) && to >= from ? to : from,
        el,
      });
    }
    return boxes;
  }

  /**
   * The block a source line belongs to: the one whose range covers it, or —
   * for a line that renders to nothing (a blank line between paragraphs, a
   * block the renderer does not tag) — the last block that starts at or
   * before it, so a caret there still marks the text it follows.
   */
  private blockFor(blocks: BlockBox[], line: number): BlockBox | null {
    let fallback: BlockBox | null = null;
    for (const block of blocks) {
      if (line >= block.from && line <= block.to) return block;
      if (block.from <= line) fallback = block;
    }
    return fallback;
  }

  /** Rebuild the overlay's markers. Cheap: a handful of peers, no markdown. */
  private draw(): void {
    this.overlay.replaceChildren();
    if (!this.enabled || this.peers.length === 0) {
      this.overlay.remove();
      return;
    }
    // `render()` wipes the preview's children, the overlay included, so it is
    // re-attached here rather than once in the constructor.
    if (this.overlay.parentElement !== this.root) {
      this.root.appendChild(this.overlay);
    }

    const blocks = this.blocks();
    if (blocks.length === 0) return;

    // Peers grouped by the block their caret resolves to, so several people
    // on one block stack into a single label group instead of overdrawing.
    const groups = new Map<
      HTMLElement,
      { block: BlockBox; peers: PreviewPeerCursor[] }
    >();
    for (const peer of this.peers) {
      const color = sanitizePeerColor(peer.color);
      const name = sanitizeDisplayName(peer.name) ?? '';
      const safe = { ...peer, color, name };
      if (peer.toLine > peer.fromLine) this.drawTint(blocks, safe);
      const block = this.blockFor(blocks, peer.line);
      if (!block) continue;
      const group = groups.get(block.el);
      if (group) group.peers.push(safe);
      else groups.set(block.el, { block, peers: [safe] });
    }

    for (const { block, peers } of groups.values()) {
      this.drawBar(block, peers);
    }
  }

  /** The colored gutter bar plus the stacked name labels for one block. */
  private drawBar(block: BlockBox, peers: PreviewPeerCursor[]): void {
    const doc = this.root.ownerDocument;
    const top = block.el.offsetTop;
    const left = Math.max(0, block.el.offsetLeft - BAR_OFFSET);

    const bar = doc.createElement('div');
    bar.className = 'note-preview-cursor-bar';
    // Which block the marker resolved to. Not `data-source-line`: that is the
    // attribute `blocks()` scans for, and an overlay child carrying it would
    // read back as a block of its own. Geometry is unobservable in jsdom, so
    // this is also how the tests pin a marker to a block.
    bar.dataset.cursorLine = String(block.from);
    Object.assign(bar.style, {
      position: 'absolute',
      top: `${top}px`,
      left: `${left}px`,
      width: `${BAR_WIDTH}px`,
      height: `${block.el.offsetHeight}px`,
      borderRadius: '2px',
      // One bar per block whatever the crowd on it: the first peer's color
      // paints it, and the labels beside it say who else is there.
      backgroundColor: peers[0].color,
    });
    this.overlay.appendChild(bar);

    const labels = doc.createElement('div');
    labels.className = 'note-preview-cursor-labels';
    Object.assign(labels.style, {
      position: 'absolute',
      top: `${top}px`,
      left: `${left + BAR_WIDTH + 2}px`,
      display: 'flex',
      gap: '2px',
      alignItems: 'center',
      // Out of the text's way: the labels hang in the gutter and must not
      // push, cover or reflow the block they annotate.
      transform: 'translateY(-50%)',
    });
    for (const peer of peers.slice(0, MAX_LABELS)) {
      const label = doc.createElement('span');
      label.className = 'note-preview-cursor-label';
      // `textContent`, never `innerHTML`: the name is a peer's own presence
      // value and is treated as text on every surface that shows it.
      label.textContent = peer.name || initialsOf(peer.name || '?');
      label.title = peer.name;
      Object.assign(label.style, {
        backgroundColor: peer.color,
        color: '#fff',
        fontSize: '10px',
        lineHeight: '14px',
        padding: '0 4px',
        borderRadius: '7px',
        whiteSpace: 'nowrap',
        maxWidth: '12ch',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      });
      labels.appendChild(label);
    }
    if (peers.length > MAX_LABELS) {
      const more = doc.createElement('span');
      more.className = 'note-preview-cursor-overflow';
      more.textContent = `+${peers.length - MAX_LABELS}`;
      Object.assign(more.style, {
        backgroundColor: 'var(--muted-foreground, #6b7280)',
        color: '#fff',
        fontSize: '10px',
        lineHeight: '14px',
        padding: '0 4px',
        borderRadius: '7px',
      });
      labels.appendChild(more);
    }
    this.overlay.appendChild(labels);
  }

  /**
   * Tint every block a peer's selection spans. Block-level, not
   * character-level: the preview is a reading surface, and "which part of the
   * note they have hold of" is what a viewer needs from it.
   */
  private drawTint(blocks: BlockBox[], peer: PreviewPeerCursor): void {
    const spanned = blocks.filter(
      (b) => b.to >= peer.fromLine && b.from <= peer.toLine,
    );
    if (spanned.length === 0) return;
    for (const block of spanned) {
      const tint = this.root.ownerDocument.createElement('div');
      tint.className = 'note-preview-cursor-tint';
      tint.dataset.cursorLine = String(block.from);
      Object.assign(tint.style, {
        position: 'absolute',
        top: `${block.el.offsetTop}px`,
        left: `${block.el.offsetLeft}px`,
        width: `${block.el.offsetWidth}px`,
        height: `${block.el.offsetHeight}px`,
        backgroundColor: peer.color,
        opacity: '0.14',
        borderRadius: '3px',
      });
      this.overlay.appendChild(tint);
    }
  }
}
