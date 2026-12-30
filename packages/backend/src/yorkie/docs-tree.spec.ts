import yorkie, { Document as YorkieDocument, Tree } from '@yorkie-js/sdk';
import {
  createTableBlock,
  DEFAULT_BLOCK_STYLE,
  DEFAULT_HEADER_MARGIN_FROM_EDGE,
  MAX_TABLE_NESTING_DEPTH,
} from '@wafflebase/docs';
import {
  DocsYorkieRoot,
  readDocsRoot,
  readPageSetup,
  writeDocsRoot,
} from './docs-tree';
import type { DocsDocument } from './yorkie.types';

function makeDoc(): DocsDocument {
  return {
    blocks: [
      {
        id: 'b1',
        type: 'paragraph',
        inlines: [
          { text: 'Hello, ', style: {} },
          { text: 'world', style: { bold: true } },
        ],
        style: {
          alignment: 'center',
          lineHeight: 1.5,
          marginTop: 0,
          marginBottom: 8,
          textIndent: 0,
          marginLeft: 0,
        },
      },
      {
        id: 'b2',
        type: 'heading',
        headingLevel: 2,
        inlines: [{ text: 'A heading', style: {} }],
        style: {
          alignment: 'left',
          lineHeight: 1.5,
          marginTop: 12,
          marginBottom: 8,
          textIndent: 0,
          marginLeft: 0,
        },
      },
    ],
  };
}

describe('docs-tree', () => {
  let doc: YorkieDocument<DocsYorkieRoot>;

  beforeEach(() => {
    // Yorkie supports offline document mutation: `doc.update` works without
    // a client, so the writer/reader pair can be exercised purely in-process.
    doc = new yorkie.Document<DocsYorkieRoot>(
      `test-doc-${Date.now()}-${Math.random()}`,
    );
  });

  it('round-trips a simple Document through writeDocsRoot/readDocsRoot', () => {
    const original = makeDoc();

    doc.update((root) => writeDocsRoot(root, original));
    const result = readDocsRoot(doc.getRoot());

    expect(result).toEqual(original);
  });

  it('keeps what is cropped off a picture', () => {
    const image = { src: 'a.png', width: 10, height: 10, cropTop: 0.25 };
    const original = makeDoc();
    original.blocks[0].inlines = [{ text: '\uFFFC', style: { image } }];

    doc.update((root) => writeDocsRoot(root, original));

    expect(
      readDocsRoot(doc.getRoot()).blocks[0].inlines[0].style.image,
    ).toEqual(image);
  });

  it('keeps tab stops and the size of the paragraph mark', () => {
    const original = makeDoc();
    Object.assign(original.blocks[0].style, {
      wordTabs: true,
      defaultTab: 53.5,
      markFontSize: 20,
      tabStops: [
        { pos: 50, align: 'left' },
        { pos: 600, align: 'right', leader: 'dot' },
      ],
    });

    doc.update((root) => writeDocsRoot(root, original));

    expect(readDocsRoot(doc.getRoot())).toEqual(original);
  });

  it('keeps where a floating picture is', () => {
    const float = { x: -3.5, y: 7, fromPage: true as const, behind: true as const };
    const image = { src: 'a.png', width: 10, height: 10, float };
    const original = makeDoc();
    original.blocks[0].inlines = [{ text: '\uFFFC', style: { image } }];

    doc.update((root) => writeDocsRoot(root, original));

    expect(
      readDocsRoot(doc.getRoot()).blocks[0].inlines[0].style.image,
    ).toEqual(image);
  });

  it('keeps whose rules size the cells of a table', () => {
    const original = makeDoc();
    const table = createTableBlock(1, 1);
    table.tableData!.cellLayout = 'word';
    original.blocks.push(table);

    doc.update((root) => writeDocsRoot(root, original));

    expect(
      readDocsRoot(doc.getRoot()).blocks.at(-1)!.tableData!.cellLayout,
    ).toBe('word');
  });

  it('stores no height of an anchor line that is none', () => {
    for (const anchorHeight of [Infinity, NaN, -3]) {
      const original = makeDoc();
      const table = createTableBlock(1, 1);
      Object.assign(table.tableData!, { anchorHeight });
      original.blocks.push(table);
      doc.update((root) => writeDocsRoot(root, original));
      expect(
        readDocsRoot(doc.getRoot()).blocks.at(-1)!.tableData,
      ).not.toHaveProperty('anchorHeight');
    }
  });

  it('replaces existing tree content on subsequent writes', () => {
    const first = makeDoc();
    const second: DocsDocument = {
      blocks: [
        {
          id: 'only',
          type: 'paragraph',
          inlines: [{ text: 'replaced', style: {} }],
          style: {
            alignment: 'left',
            lineHeight: 1.5,
            marginTop: 0,
            marginBottom: 8,
            textIndent: 0,
            marginLeft: 0,
          },
        },
      ],
    };

    doc.update((root) => writeDocsRoot(root, first));
    doc.update((root) => writeDocsRoot(root, second));
    const result = readDocsRoot(doc.getRoot());

    expect(result).toEqual(second);
  });

  it('returns an empty document when content is missing', () => {
    expect(readDocsRoot(doc.getRoot())).toEqual({ blocks: [] });
  });

  it('falls back to the block defaults for a partial style', () => {
    // The content PUT API accepts `style: {}` (every field is optional).
    // Serializing the absent fields would persist the literal string
    // "undefined" and read back as NaN geometry, which the layout engine
    // cannot render.
    const partial = {
      blocks: [
        {
          id: 'b1',
          type: 'paragraph',
          inlines: [{ text: 'x', style: {} }],
          style: {},
        },
      ],
    } as unknown as DocsDocument;

    doc.update((root) => writeDocsRoot(root, partial));
    const style = readDocsRoot(doc.getRoot()).blocks[0].style;

    expect(style.alignment).toBe('left');
    for (const value of Object.values(style)) {
      expect(typeof value === 'number' ? Number.isFinite(value) : true).toBe(
        true,
      );
    }
    expect(JSON.stringify(style)).not.toContain('undefined');
    // The write side must not persist the poison in the first place: the
    // attributes are simply absent, not present-with-"undefined".
    const attrs = (
      doc.getRoot().content!.getRootTreeNode() as {
        children: Array<{ attributes: Record<string, string> }>;
      }
    ).children[0].attributes;
    expect(attrs).not.toHaveProperty('lineHeight');
    expect(attrs).not.toHaveProperty('alignment');
  });

  it('reads a legacy poisoned block style as the block defaults', () => {
    // Documents written before the serializer guard above stored the literal
    // string "undefined" for every absent field. `Number('undefined')` is
    // NaN and `normalizeBlockStyle` is a bare spread, so without the read
    // guard that NaN would reach the layout engine.
    doc.update((root) => {
      root.content = new Tree({
        type: 'doc',
        children: [
          {
            type: 'block',
            attributes: {
              id: 'b1',
              type: 'paragraph',
              lineHeight: 'undefined',
              marginTop: 'undefined',
              marginBottom: 'not-a-number',
              textIndent: 'Infinity',
              marginLeft: '',
            },
            children: [
              {
                type: 'inline',
                attributes: {},
                children: [{ type: 'text', value: 'x' }],
              },
            ],
          },
        ],
      });
    });

    const style = readDocsRoot(doc.getRoot()).blocks[0].style;

    expect(style.lineHeight).toBe(DEFAULT_BLOCK_STYLE.lineHeight);
    expect(style.marginTop).toBe(DEFAULT_BLOCK_STYLE.marginTop);
    expect(style.marginBottom).toBe(DEFAULT_BLOCK_STYLE.marginBottom);
    expect(style.textIndent).toBe(DEFAULT_BLOCK_STYLE.textIndent);
    // `Number('')` is 0, not NaN — a finite value the reader keeps.
    expect(style.marginLeft).toBe(0);
    for (const value of Object.values(style)) {
      if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
    }
  });

  it('reads an alignment the renderer does not know as the default', () => {
    // The PUT validator rejects an alignment outside the allowlist, so the
    // reader must never hand one back either — otherwise a GET → edit → PUT
    // round-trip of a legacy document would 400 on a value the caller never
    // touched.
    doc.update((root) => {
      root.content = new Tree({
        type: 'doc',
        children: [
          {
            type: 'block',
            attributes: {
              id: 'b1',
              type: 'paragraph',
              alignment: 'undefined',
            },
            children: [],
          },
        ],
      });
    });

    const style = readDocsRoot(doc.getRoot()).blocks[0].style;
    expect(style.alignment).toBe(DEFAULT_BLOCK_STYLE.alignment);
  });

  it('omits an absent header marginFromEdge instead of writing "undefined"', () => {
    const withHeader = {
      blocks: [],
      header: {
        blocks: [
          {
            id: 'h1',
            type: 'paragraph',
            inlines: [{ text: 'h', style: {} }],
            style: {},
          },
        ],
      },
    } as unknown as DocsDocument;

    doc.update((root) => writeDocsRoot(root, withHeader));
    const result = readDocsRoot(doc.getRoot());

    expect(result.header!.marginFromEdge).toBe(DEFAULT_HEADER_MARGIN_FROM_EDGE);
    expect(Number.isFinite(result.header!.marginFromEdge)).toBe(true);
  });

  it('reads a legacy poisoned header marginFromEdge as the default', () => {
    doc.update((root) => {
      root.content = new Tree({
        type: 'doc',
        children: [
          {
            type: 'header',
            attributes: { marginFromEdge: 'undefined' },
            children: [],
          },
        ],
      });
    });

    const result = readDocsRoot(doc.getRoot());
    expect(result.header!.marginFromEdge).toBe(DEFAULT_HEADER_MARGIN_FROM_EDGE);
  });

  it('round-trips a table cell border whose color contains commas', () => {
    // Border colors like `rgb(255, 128, 0)` produce 5 comma-separated
    // parts in the serialized attribute string ("1,solid,rgb(255, 128, 0)").
    // A naive `value.split(',')` parser drops the border entirely; the
    // parser must split into width / style / color by locating the first
    // two commas only.
    const original: DocsDocument = {
      blocks: [
        {
          id: 't1',
          type: 'table',
          inlines: [],
          style: {
            alignment: 'left',
            lineHeight: 1.5,
            marginTop: 0,
            marginBottom: 0,
            textIndent: 0,
            marginLeft: 0,
          },
          tableData: {
            columnWidths: [1],
            rows: [
              {
                cells: [
                  {
                    blocks: [
                      {
                        id: 'c1',
                        type: 'paragraph',
                        inlines: [{ text: 'cell', style: {} }],
                        style: {
                          alignment: 'left',
                          lineHeight: 1.5,
                          marginTop: 0,
                          marginBottom: 0,
                          textIndent: 0,
                          marginLeft: 0,
                        },
                      },
                    ],
                    style: {
                      borderTop: {
                        width: 1,
                        style: 'solid',
                        color: 'rgb(255, 128, 0)',
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
      ],
    };

    doc.update((root) => writeDocsRoot(root, original));
    const result = readDocsRoot(doc.getRoot());

    expect(result).toEqual(original);
  });

  it('clears pageSetup on the root when a follow-up write omits it', () => {
    // A destructive replace must reflect omission. If the first write
    // sets pageSetup and the second omits it, the previous value must
    // not persist on the Yorkie root — otherwise CLI replace flows leak
    // stale page-setup state.
    const withPageSetup: DocsDocument = {
      ...makeDoc(),
      pageSetup: {
        paperSize: { name: 'A4', width: 595, height: 842 },
        orientation: 'portrait',
        margins: { top: 72, bottom: 72, left: 72, right: 72 },
      },
    };
    const withoutPageSetup: DocsDocument = {
      ...makeDoc(),
    };

    doc.update((root) => writeDocsRoot(root, withPageSetup));
    doc.update((root) => writeDocsRoot(root, withoutPageSetup));
    const result = readDocsRoot(doc.getRoot());

    expect(result.pageSetup).toBeUndefined();
    expect(result).toEqual(withoutPageSetup);
  });

  it('round-trips the named-style overrides registry', () => {
    const original: DocsDocument = {
      ...makeDoc(),
      styles: {
        'heading-1': { inline: { fontSize: 30, bold: true }, block: { marginTop: 40, marginBottom: 12 } },
        'title': { inline: { color: '#ff0000' } },
      },
    };

    doc.update((root) => writeDocsRoot(root, original));
    const result = readDocsRoot(doc.getRoot());

    expect(result.styles).toEqual(original.styles);
  });

  it('clears the style registry on the root when a follow-up write omits it', () => {
    const withStyles: DocsDocument = {
      ...makeDoc(),
      styles: { 'heading-1': { inline: { fontSize: 30 } } },
    };
    const withoutStyles: DocsDocument = { ...makeDoc() };

    doc.update((root) => writeDocsRoot(root, withStyles));
    doc.update((root) => writeDocsRoot(root, withoutStyles));
    const result = readDocsRoot(doc.getRoot());

    expect(result.styles).toBeUndefined();
  });

  it('preserves pageSetup and header/footer regions', () => {
    const original: DocsDocument = {
      ...makeDoc(),
      pageSetup: {
        paperSize: { name: 'A4', width: 595, height: 842 },
        orientation: 'portrait',
        margins: { top: 72, bottom: 72, left: 72, right: 72 },
      },
      header: {
        marginFromEdge: 36,
        blocks: [
          {
            id: 'h1',
            type: 'paragraph',
            inlines: [{ text: 'Header text', style: {} }],
            style: {
              alignment: 'left',
              lineHeight: 1.5,
              marginTop: 0,
              marginBottom: 0,
              textIndent: 0,
              marginLeft: 0,
            },
          },
        ],
      },
      footer: {
        marginFromEdge: 36,
        blocks: [
          {
            id: 'f1',
            type: 'paragraph',
            inlines: [{ text: 'Footer text', style: {} }],
            style: {
              alignment: 'right',
              lineHeight: 1.5,
              marginTop: 0,
              marginBottom: 0,
              textIndent: 0,
              marginLeft: 0,
            },
          },
        ],
      },
    };

    doc.update((root) => writeDocsRoot(root, original));
    const result = readDocsRoot(doc.getRoot());

    expect(result).toEqual(original);
  });

  it('preserves the headers and footers of the first and even pages', () => {
    const region = (id: string) => ({
      marginFromEdge: 36,
      blocks: makeDoc().blocks.slice(0, 1).map((b) => ({ ...b, id })),
    });
    const original: DocsDocument = {
      ...makeDoc(),
      footer: region('f'),
      firstHeader: region('fh'),
      firstFooter: { marginFromEdge: 20, blocks: [] },
      evenHeader: region('eh'),
      evenFooter: region('ef'),
    };
    doc.update((root) => writeDocsRoot(root, original));
    expect(readDocsRoot(doc.getRoot())).toEqual(original);
  });

  // Invariant: readPageSetup must extract each field individually rather than
  // spreading the proxy. Yorkie object proxies double-encode under
  // `{...proxy}` and `JSON.stringify`, producing wrapped values that
  // round-trip back as malformed data on the next write. This test simulates
  // a hostile proxy whose enumerable own properties are empty (so spread sees
  // nothing) but whose accessors return the real values. If anyone
  // "simplifies" readPageSetup back to a spread or object copy, this test
  // breaks before the regression hits a live attached document.
  it('readPageSetup extracts each field individually rather than spreading', () => {
    const innerProxy = (values: Record<string, unknown>) =>
      new Proxy(
        {},
        {
          ownKeys: () => [],
          getOwnPropertyDescriptor: () => undefined,
          get: (_, key) =>
            typeof key === 'string' ? values[key] : undefined,
        },
      );

    const trapped = new Proxy(
      {},
      {
        ownKeys: () => [],
        getOwnPropertyDescriptor: () => undefined,
        get: (_, key) => {
          if (key === 'paperSize')
            return innerProxy({ name: 'A4', width: 595, height: 842 });
          if (key === 'margins')
            return innerProxy({ top: 72, bottom: 72, left: 72, right: 72 });
          if (key === 'orientation') return 'landscape';
          return undefined;
        },
      },
    );

    // Sanity: object spread sees nothing on this proxy. If readPageSetup
    // ever uses `{ ...proxy }` it will produce empty paperSize/margins.
    expect({ ...(trapped as object) }).toEqual({});

    const result = readPageSetup(trapped as never);

    expect(result).toEqual({
      paperSize: { name: 'A4', width: 595, height: 842 },
      orientation: 'landscape',
      margins: { top: 72, bottom: 72, left: 72, right: 72 },
    });
  });

  // Invariant: writeDocsRoot is identity on the JSON shape for valid input —
  // the writer does NOT normalize, coerce, or drop fields. This contract is
  // load-bearing for the PUT /content controller, which echoes the request
  // body back to the caller rather than re-reading the stored state. If
  // anyone changes the writer to normalize input (fill defaults, strip
  // unknown fields, coerce types), this test breaks and forces them either
  // to preserve identity or to update the controller to re-read after write.
  it('writes and reads a fully-populated document with byte-equal shape', () => {
    const original: DocsDocument = {
      blocks: [
        {
          id: 'p1',
          type: 'paragraph',
          inlines: [
            { text: 'Plain ', style: {} },
            {
              text: 'bold-italic-link',
              style: {
                bold: true,
                italic: true,
                underline: true,
                strikethrough: true,
                superscript: false,
                subscript: false,
                fontSize: 14,
                letterSpacing: -1.5,
                wordSpacing: 2.25,
                charScale: 0.9,
                hangulFaces: 'A|B|C|D',
                caps: 'all',
                fontFamily: 'Inter',
                color: '#222222',
                backgroundColor: '#ffff00',
                href: 'https://example.com',
                pageNumber: false,
              },
            },
            {
              text: '\uFFFC',
              style: {
                image: {
                  src: 'data:image/png;base64,AAAA',
                  width: 120,
                  height: 80,
                  alt: 'demo',
                },
              },
            },
          ],
          style: {
            alignment: 'justify',
            lineHeight: 1.5,
            marginTop: 4,
            marginBottom: 8,
            textIndent: 16,
            marginLeft: 0,
          },
        },
        {
          id: 'h1',
          type: 'heading',
          headingLevel: 3,
          inlines: [{ text: 'Section', style: {} }],
          style: {
            alignment: 'left',
            lineHeight: 1.5,
            marginTop: 12,
            marginBottom: 8,
            textIndent: 0,
            marginLeft: 0,
          },
        },
        {
          id: 'l1',
          type: 'list-item',
          listKind: 'ordered',
          listLevel: 2,
          marker: {
            char: '→',
            marginLevel: 2,
            fontFamily: 'Wingdings',
            fontSize: 14,
            color: '#ff0000',
          },
          inlines: [{ text: 'Item one', style: {} }],
          style: {
            alignment: 'left',
            lineHeight: 1.5,
            marginTop: 0,
            marginBottom: 4,
            textIndent: 0,
            marginLeft: 24,
          },
        },
        {
          id: 't1',
          type: 'table',
          inlines: [],
          style: {
            alignment: 'left',
            lineHeight: 1.5,
            marginTop: 8,
            marginBottom: 8,
            textIndent: 0,
            marginLeft: 0,
          },
          tableData: {
            columnWidths: [0.5, 0.5],
            rowHeights: [40, undefined],
            keepTogether: true,
            cellLayout: 'hwp',
            anchorHeight: 13.5,
            rows: [
              {
                cells: [
                  {
                    blocks: [
                      {
                        id: 'tc1',
                        type: 'paragraph',
                        inlines: [{ text: 'A1', style: { bold: true } }],
                        style: {
                          alignment: 'center',
                          lineHeight: 1.5,
                          marginTop: 0,
                          marginBottom: 0,
                          textIndent: 0,
                          marginLeft: 0,
                        },
                      },
                    ],
                    style: {
                      backgroundColor: '#eeeeee',
                      verticalAlign: 'middle',
                      padding: 6,
                      paddingY: 0,
                      borderTop: { width: 1, style: 'solid', color: '#000000' },
                      // Non-solid kinds must survive the
                      // `width,style,color` attribute round trip.
                      borderBottom: {
                        width: 1,
                        style: 'dotted',
                        color: '#000000',
                      },
                      borderLeft: {
                        width: 1,
                        style: 'dashed',
                        color: '#000000',
                      },
                      borderRight: {
                        width: 1,
                        style: 'double',
                        color: '#000000',
                      },
                      borderDiagonalDown: {
                        width: 1.13,
                        style: 'solid',
                        color: '#b2b2b2',
                      },
                      borderDiagonalUp: {
                        width: 1,
                        style: 'dashed',
                        color: 'rgb(1, 2, 3)',
                      },
                    },
                    colSpan: 2,
                  },
                ],
              },
              {
                cantSplit: true,
                repeatHeader: true,
                exactHeight: true,
                cells: [
                  {
                    blocks: [
                      {
                        id: 'tc2',
                        type: 'paragraph',
                        inlines: [{ text: 'B1', style: {} }],
                        style: {
                          alignment: 'left',
                          lineHeight: 1.5,
                          marginTop: 0,
                          marginBottom: 0,
                          textIndent: 0,
                          marginLeft: 0,
                        },
                      },
                    ],
                    style: {},
                  },
                  {
                    blocks: [
                      {
                        id: 'tc3',
                        type: 'paragraph',
                        inlines: [{ text: 'B2', style: {} }],
                        style: {
                          alignment: 'left',
                          lineHeight: 1.5,
                          marginTop: 0,
                          marginBottom: 0,
                          textIndent: 0,
                          marginLeft: 0,
                        },
                      },
                    ],
                    style: {},
                  },
                ],
              },
            ],
          },
        },
      ],
      pageSetup: {
        paperSize: { name: 'A4', width: 595, height: 842 },
        orientation: 'landscape',
        margins: { top: 36, bottom: 48, left: 60, right: 72 },
      },
      header: {
        marginFromEdge: 24,
        blocks: [
          {
            id: 'hdr1',
            type: 'paragraph',
            inlines: [{ text: 'Header', style: { italic: true } }],
            style: {
              alignment: 'left',
              lineHeight: 1.5,
              marginTop: 0,
              marginBottom: 0,
              textIndent: 0,
              marginLeft: 0,
            },
          },
        ],
      },
      footer: {
        marginFromEdge: 30,
        blocks: [
          {
            id: 'ftr1',
            type: 'paragraph',
            inlines: [
              { text: 'Page ', style: {} },
              { text: '', style: { pageNumber: true } },
            ],
            style: {
              alignment: 'right',
              lineHeight: 1.5,
              marginTop: 0,
              marginBottom: 0,
              textIndent: 0,
              marginLeft: 0,
            },
          },
        ],
      },
    };

    doc.update((root) => writeDocsRoot(root, original));
    const result = readDocsRoot(doc.getRoot());

    expect(result).toEqual(original);
  });

  // The write-side half of the readers' nesting cap. `readDocsRoot` truncates
  // a table nested at `MAX_TABLE_NESTING_DEPTH` to no rows, so a whole-tree
  // rewrite from that model would replicate the truncation as a deletion —
  // which is what `DocumentCopyService` and the CLI's `--replace` import do
  // with it. The writer refuses instead.
  describe('the table-nesting cap', () => {
    function nested(depth: number): DocsDocument {
      const style = { ...DEFAULT_BLOCK_STYLE };
      let blocks: DocsDocument['blocks'] = [
        { id: 'leaf', type: 'paragraph', inlines: [{ text: 'x', style: {} }], style },
      ];
      for (let i = depth; i > 0; i--) {
        blocks = [
          {
            id: `t${i}`,
            type: 'table',
            inlines: [],
            style,
            tableData: { rows: [{ cells: [{ blocks, style: {} }] }], columnWidths: [1] },
          },
        ];
      }
      return { blocks };
    }

    it('writes and reads back a chain one level under the cap', () => {
      const original = nested(MAX_TABLE_NESTING_DEPTH - 1);

      doc.update((root) => writeDocsRoot(root, original));

      expect(readDocsRoot(doc.getRoot())).toEqual(original);
    });

    it('refuses a document holding a table at the cap', () => {
      expect(() =>
        doc.update((root) => writeDocsRoot(root, nested(MAX_TABLE_NESTING_DEPTH + 1))),
      ).toThrow(/nested at or past/);
    });

    it('refuses one in the header too', () => {
      const withHeader: DocsDocument = {
        blocks: [],
        header: {
          blocks: nested(MAX_TABLE_NESTING_DEPTH + 1).blocks,
          marginFromEdge: DEFAULT_HEADER_MARGIN_FROM_EDGE,
        },
      };

      expect(() => doc.update((root) => writeDocsRoot(root, withHeader))).toThrow(
        /nested at or past/,
      );
    });
  });

  describe('footnotes', () => {
    const style = { ...DEFAULT_BLOCK_STYLE };
    const para = (id: string, text: string): DocsDocument['blocks'][number] => ({
      id,
      type: 'paragraph',
      inlines: [{ text, style: {} }],
      style,
    });
    const noted = (text: string): DocsDocument => ({
      blocks: [
        {
          ...para('b1', 'Body'),
          inlines: [
            { text: 'Body', style: {} },
            { text: '*', style: { footnote: 'n1', superscript: true } },
          ],
        },
      ],
      footnotes: { suffix: ')', notes: [{ id: 'n1', blocks: [para('p1', text)] }] },
    });

    it('writes and reads back the notes, their references and their format', () => {
      doc.update((root) => writeDocsRoot(root, noted('One')));
      expect(readDocsRoot(doc.getRoot())).toEqual(noted('One'));

      doc.update((root) => writeDocsRoot(root, noted('Two')));
      expect(readDocsRoot(doc.getRoot())).toEqual(noted('Two'));
    });

    it('clears them for a document without any', () => {
      doc.update((root) => writeDocsRoot(root, noted('One')));
      doc.update((root) => writeDocsRoot(root, { blocks: [para('b1', 'Body')] }));

      expect(readDocsRoot(doc.getRoot()).footnotes).toBeUndefined();
      expect(doc.getRoot().notesFormat).toBeUndefined();
    });
  });
});
