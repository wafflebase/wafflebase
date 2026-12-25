/** Attribute carrying a block's (or task item's) 0-based source line. */
export const BLOCK_LINE_ATTR = 'data-source-line';
/** Attribute carrying a block's 0-based last source line (inclusive). */
export const BLOCK_END_LINE_ATTR = 'data-source-line-end';

/**
 * The source-line attributes as the renderer writes them. Text and attribute
 * values that come from the note have their quotes escaped, so only the
 * renderer's own attributes match. A match that did come from somewhere else
 * would make the count in `parse()` disagree and take its whole-parse path.
 */
const LINE_ATTRS_RE = new RegExp(
  ` ${BLOCK_LINE_ATTR}="(\\d+)"(?: ${BLOCK_END_LINE_ATTR}="(\\d+)")?`,
  'g',
);

/** Marks the end of each block while several are parsed in one go. */
const SEPARATOR = '<!---->';

interface LineRange {
  start: string;
  end: string | undefined;
}

/** One top-level block's HTML, with its source lines pulled out. */
interface BlockHtml {
  html: string;
  /**
   * The HTML without the line numbers. Equal keys mean the same rendered
   * content, wherever in the note it sits.
   */
  key: string;
  /** One entry per element carrying the attributes, in document order. */
  lines: LineRange[];
}

/** A block in the DOM. */
interface Block {
  /** `null` matches nothing, so the next patch rebuilds the block. */
  key: string | null;
  lines: LineRange[];
  nodes: ChildNode[];
  /** The elements `lines` describes, index for index. */
  tagged: Element[];
}

function describeBlock(html: string): BlockHtml {
  const lines: LineRange[] = [];
  const key = html.replace(
    LINE_ATTRS_RE,
    (_match, start: string, end: string | undefined) => {
      lines.push({ start, end });
      return end === undefined
        ? ` ${BLOCK_LINE_ATTR}`
        : ` ${BLOCK_LINE_ATTR} ${BLOCK_END_LINE_ATTR}`;
    },
  );
  return { html, key, lines };
}

function parseHtml(html: string): DocumentFragment {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content;
}

/**
 * Keeps `root` showing a list of rendered blocks, replacing only the run of
 * blocks that changed since the last call.
 *
 * An edit touches one place, so the blocks before and after it are compared
 * from both ends and everything between is rebuilt. That is all the diffing
 * there is: two edits far apart in one call rebuild what lies between them.
 *
 * `root` may hold nodes this class did not create (the preview's cursor
 * overlay). It only ever touches nodes it tracks, and builds blocks ahead of
 * the others.
 */
export class PreviewBlocks {
  private blocks: Block[] = [];

  /**
   * `onInsert` receives newly built nodes before they enter the document.
   * Kept blocks never pass through it again.
   */
  constructor(
    private readonly root: Element,
    private readonly onInsert: (fragment: DocumentFragment) => void,
  ) {}

  /** Makes the next `patch()` rebuild every block whose HTML has `needle`. */
  invalidate(needle: string): void {
    for (const block of this.blocks) {
      if (block.key?.includes(needle)) block.key = null;
    }
  }

  /** Shows `htmls`, one entry per top-level block. */
  patch(htmls: string[]): void {
    const prev = this.blocks;
    const next = htmls.map(describeBlock);

    const shorter = Math.min(prev.length, next.length);
    let head = 0;
    while (head < shorter && prev[head].key === next[head].key) head++;
    let tail = 0;
    while (
      tail < shorter - head &&
      prev[prev.length - 1 - tail].key === next[next.length - 1 - tail].key
    ) {
      tail++;
    }

    let fragment = new DocumentFragment();
    let built: Block[] | null = [];
    if (head + tail < next.length) {
      const changed = next.slice(head, next.length - tail);
      fragment = parseHtml(changed.map((b) => b.html + SEPARATOR).join(''));
      built = splitBlocks(fragment, changed);
      if (!built) {
        // Some block's HTML does not stand on its own, so blocks cannot be
        // told apart in the DOM. Show the whole note as one block, which is
        // always right, and rebuild it all next time.
        head = 0;
        tail = 0;
        fragment = parseHtml(htmls.join(''));
        const nodes = Array.from(fragment.childNodes);
        built = [{ key: null, lines: [], nodes, tagged: [] }];
      }
      this.onInsert(fragment);
    }

    // Found before anything is removed: the node after the replaced run is
    // either a kept block's or one that is not ours.
    const last = lastNode(prev, prev.length - tail);
    const anchor = last ? last.nextSibling : this.root.firstChild;
    for (const block of prev.slice(head, prev.length - tail)) {
      for (const node of block.nodes) node.remove();
    }
    this.root.insertBefore(fragment, anchor);

    const kept = prev.slice(0, head);
    const keptTail = prev.slice(prev.length - tail);
    kept.forEach((block, i) => moveLines(block, next[i].lines));
    keptTail.forEach((block, i) =>
      moveLines(block, next[next.length - tail + i].lines),
    );
    this.blocks = [...kept, ...built, ...keptTail];
  }
}

/** The last node of the first `count` blocks; a block can have none. */
function lastNode(blocks: Block[], count: number): ChildNode | undefined {
  for (let i = count - 1; i >= 0; i--) {
    const { nodes } = blocks[i];
    if (nodes.length > 0) return nodes[nodes.length - 1];
  }
  return undefined;
}

/**
 * Assigns the nodes in `fragment` to the blocks they were parsed from and
 * removes the separators. Returns null when the two do not line up: a block
 * that leaves an element open swallows its own separator.
 */
function splitBlocks(
  fragment: DocumentFragment,
  htmls: BlockHtml[],
): Block[] | null {
  const blocks: Block[] = [];
  const tagged = fragment.querySelectorAll(`[${BLOCK_LINE_ATTR}]`);
  let taggedCount = 0;
  let nodes: ChildNode[] = [];
  for (const node of Array.from(fragment.childNodes)) {
    // The renderer emits no comments of its own (raw HTML is off).
    if (node.nodeType !== Node.COMMENT_NODE) {
      nodes.push(node);
      continue;
    }
    node.remove();
    const source = htmls[blocks.length];
    if (!source) return null;
    const { key, lines } = source;
    const own = Array.from({ length: lines.length }, (_, i) => {
      return tagged[taggedCount + i];
    });
    taggedCount += lines.length;
    blocks.push({ key, lines, nodes, tagged: own });
    nodes = [];
  }
  const aligned =
    blocks.length === htmls.length &&
    nodes.length === 0 &&
    taggedCount === tagged.length;
  return aligned ? blocks : null;
}

/**
 * Rewrites a kept block's line numbers. Each element has its own value rather
 * than a shared offset: a blank line added inside a loose list moves only the
 * items after it, and leaves the HTML the same.
 */
function moveLines(block: Block, lines: LineRange[]): void {
  lines.forEach(({ start, end }, i) => {
    const old = block.lines[i];
    if (start !== old.start) {
      block.tagged[i].setAttribute(BLOCK_LINE_ATTR, start);
    }
    if (end !== undefined && end !== old.end) {
      block.tagged[i].setAttribute(BLOCK_END_LINE_ATTR, end);
    }
  });
  block.lines = lines;
}
