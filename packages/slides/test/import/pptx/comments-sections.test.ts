// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { importPptx } from '../../../src/import/pptx';
import { exportPptx } from '../../../src/export/pptx';
import { MemSlidesStore } from '../../../src/store/memory';
import { sectionSpans } from '../../../src/model/sections';
import type { SlideCommentThread } from '../../../src/model/comments';

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MS = 'http://schemas.microsoft.com/office/2018/10/relationships';
const P188 = 'http://schemas.microsoft.com/office/powerpoint/2018/8/main';

/** Slide ids and one shape on the second slide, at 100,200 and 400 by 100. */
function deck(slides = 3) {
  const store = new MemSlidesStore();
  let ids: string[] = [];
  let shape = '';
  store.batch(() => {
    ids = Array.from({ length: slides }, () => store.addSlide('blank'));
    shape = store.addElement(ids[1], {
      type: 'shape',
      frame: { x: 100, y: 200, w: 400, h: 100, rotation: 0 },
      data: { kind: 'rect' },
    });
  });
  return { store, ids, shape };
}

/** Export `store` and change parts of the file before it is read again. */
async function reread(
  store: MemSlidesStore,
  opts: { comments?: SlideCommentThread[]; edit?: (zip: JSZip) => Promise<void> | void } = {},
) {
  const zip = await JSZip.loadAsync(await exportPptx(store.read(), { comments: opts.comments }));
  await opts.edit?.(zip);
  const result = await importPptx(await zip.generateAsync({ type: 'arraybuffer' }));
  return { ...result, zip };
}

async function addRel(zip: JSZip, owner: string, type: string, target: string) {
  const path = owner.replace(/([^/]+)$/, '_rels/$1.rels');
  const xml = await zip.file(path)!.async('string');
  const id = `x${target.replace(/\W/g, '')}`;
  zip.file(path, xml.replace('</Relationships>', `<Relationship Id="${id}" Type="${type}" Target="${target}"/></Relationships>`));
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('sections', () => {
  const outline = (doc: Parameters<typeof sectionSpans>[0]) => sectionSpans(doc).map((s) => `${s.name}:${s.count}`);

  it('survive a round trip, empty and oddly named ones included', async () => {
    const { store, ids } = deck();
    store.batch(() => {
      store.addSection(ids[0], 'A & "B"\u0000');
      const gone = store.addSection(ids[1], '빈 구역');
      store.addSection(ids[2], 'End');
      store.moveSlides([ids[1]], 2, store.read().sections![2].id);
      expect(gone).toBeTruthy();
    });
    const { document } = await reread(store);
    expect(outline(document)).toEqual(['A & "B":1', '빈 구역:0', 'End:2']);
    // The ids are GUIDs, and stay.
    const again = new MemSlidesStore(document);
    const { document: second } = await reread(again);
    expect(second.sections).toEqual(document.sections);
  });

  it('writes no extension for a deck without any', async () => {
    const { store } = deck();
    const { zip, document } = await reread(store);
    expect(await zip.file('ppt/presentation.xml')!.async('string')).not.toContain('extLst');
    expect(document.sections).toBeUndefined();
    expect(document.slides.every((s) => !('sectionId' in s))).toBe(true);
  });

  it('reads a list with missing slides, ids and repeats', async () => {
    const { store } = deck();
    const { document } = await reread(store, {
      edit: async (zip) => {
        const xml = await zip.file('ppt/presentation.xml')!.async('string');
        const list =
          '<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">' +
          '<p14:section name="A" id="{1}"><p14:sldIdLst><p14:sldId id="256"/><p14:sldId id="999"/></p14:sldIdLst></p14:section>' +
          '<p14:section name="B" id="{1}"><p14:sldIdLst><p14:sldId id="256"/><p14:sldId id="258"/></p14:sldIdLst></p14:section>' +
          '<p14:section/></p14:sectionLst></p:ext></p:extLst>';
        zip.file('ppt/presentation.xml', xml.replace('</p:presentation>', `${list}</p:presentation>`));
      },
    });
    expect(outline(document)).toEqual(['A:2', 'B:1', ':0']);
    expect(new Set(document.sections!.map((s) => s.id)).size).toBe(3);
  });
});

describe('classic comments', () => {
  const load = (cmLst: string, authors = '<p:cmAuthor id="0" name="Jane Kim" initials="JK"/>') =>
    reread(deck().store, {
      edit: async (zip) => {
        zip.file('ppt/commentAuthors.xml', `<p:cmAuthorLst xmlns:p="p">${authors}</p:cmAuthorLst>`);
        zip.file('ppt/comments/comment1.xml', `<p:cmLst xmlns:p="p" xmlns:p15="p15">${cmLst}</p:cmLst>`);
        await addRel(zip, 'ppt/presentation.xml', `${REL}/commentAuthors`, 'commentAuthors.xml');
        await addRel(zip, 'ppt/slides/slide2.xml', `${REL}/comments`, '../comments/comment1.xml');
      },
    });
  const threading = (minutes: number, parent = '') =>
    `<p:extLst><p:ext uri="{C676402C-5697-4E1C-873F-D02D1690AC5C}"><p15:threadingInfo timeZoneBias="${minutes}">${parent}</p15:threadingInfo></p:ext></p:extLst>`;

  it('become threads at their point, by plain names', async () => {
    const { comments, document, report } = await load(
      '<p:cm authorId="0" dt="2020-03-04T05:06:07.500" idx="1"><p:pos x="576" y="288"/><p:text>Hello @[Bob](7)</p:text></p:cm>' +
        '<p:cm authorId="9" idx="1"><p:text>Whole slide</p:text></p:cm>',
    );
    expect(comments).toHaveLength(2);
    // 576 eighths of a point are an inch, which is 144 px of a 13.333 in slide.
    expect(comments[0].anchor.kind).toBe('slides');
    expect(comments[0].anchor.slideId).toBe(document.slides[1].id);
    expect(comments[0].anchor.x).toBeCloseTo(144);
    expect(comments[0].anchor.y).toBeCloseTo(72);
    expect(comments[0].comments[0]).toMatchObject({
      author: { userId: 'import:Jane Kim', username: 'Jane Kim' },
      body: 'Hello @Bob',
      createdAt: Date.UTC(2020, 2, 4, 5, 6, 7, 500),
    });
    expect(comments[1].anchor).toEqual({ kind: 'slides', slideId: document.slides[1].id });
    expect(comments[1].comments[0].author.username).toBe('?');
    expect(report.hasNotices()).toBe(false);
  });

  it('join a reply to its thread, in either order, and take the zone into account', async () => {
    const { comments } = await load(
      `<p:cm authorId="0" dt="2020-01-01T10:00:00.000" idx="2"><p:text>reply</p:text>${threading(-540, '<p15:parentCm authorId="0" idx="1"/>')}</p:cm>` +
        `<p:cm authorId="0" dt="2020-01-01T09:00:00.000" idx="1"><p:text>root</p:text>${threading(-540)}</p:cm>` +
        `<p:cm authorId="0" idx="3"><p:text>reply to the reply</p:text>${threading(0, '<p15:parentCm authorId="0" idx="2"/>')}</p:cm>`,
    );
    expect(comments.map((t) => t.comments.map((c) => c.body))).toEqual([['root', 'reply', 'reply to the reply']]);
    expect(comments[0].createdAt).toBe(Date.UTC(2020, 0, 1));
  });

  it('survive a loop, a missing parent and no text', async () => {
    const parent = (idx: number) => threading(0, `<p15:parentCm authorId="0" idx="${idx}"/>`);
    const { comments, report } = await load(
      `<p:cm authorId="0" idx="1"><p:text>a</p:text>${parent(2)}</p:cm>` +
        `<p:cm authorId="0" idx="2"><p:text>b</p:text>${parent(1)}</p:cm>` +
        `<p:cm authorId="0" idx="3"><p:text>c</p:text>${parent(77)}</p:cm>` +
        '<p:cm authorId="0" idx="4"><p:text> </p:text></p:cm><p:cm/>',
    );
    expect(comments.flatMap((t) => t.comments.map((c) => c.body)).sort()).toEqual(['a', 'b', 'c']);
    expect(report.commentsDropped).toBe(2);
    expect(report.summary('en')).toMatch(/2 comment/);
  });

  it('count a part that cannot be read', async () => {
    const { comments, report } = await load('<broken');
    expect(comments).toEqual([]);
    expect(report.commentsDropped).toBe(1);
  });
});

describe('modern comments', () => {
  const at = Date.UTC(2024, 4, 6, 7, 8, 9, 10);
  const jane = { userId: '12', username: 'Jane "J" Kim', photo: 'https://x.test/a.png' };
  const thread = (id: string, anchor: Omit<SlideCommentThread['anchor'], 'kind'>, extra: Partial<SlideCommentThread> = {}): SlideCommentThread => ({
    id,
    anchor: { kind: 'slides', ...anchor },
    comments: [{ id: `${id}-1`, author: jane, body: 'Look <here> & @[Bob](7)\nsecond line', createdAt: at }],
    resolved: false,
    createdAt: at,
    ...extra,
  });

  it('survive a round trip: anchors, replies, times and the resolved state', async () => {
    const { store, ids, shape } = deck();
    const threads = [
      thread('slide', { slideId: ids[0] }),
      thread('point', { slideId: ids[0], x: 960, y: 540 }),
      thread('shape', { slideId: ids[1], elementId: shape, u: 0.25, v: 0.5, x: 0, y: 0 }, {
        resolved: true,
        comments: [
          { id: 'a', author: jane, body: 'root', createdAt: at },
          { id: 'b', author: { userId: 'import:Lee', username: 'Lee' }, body: 'reply', createdAt: at + 1 },
        ],
      }),
      thread('orphan', { slideId: ids[1], elementId: 'gone', u: 0, v: 0, x: 96, y: 48 }),
      thread('lost', { slideId: 'gone' }),
    ];
    const { comments, document, zip, report } = await reread(store, { comments: threads });
    const [s0, s1] = document.slides.map((s) => s.id);
    expect(comments.map((t) => t.anchor)).toEqual([
      { kind: 'slides', slideId: s0 },
      { kind: 'slides', slideId: s0, x: 960, y: 540 },
      { kind: 'slides', slideId: s1, elementId: document.slides[1].elements[0].id, u: 0.25, v: 0.5, x: 200, y: 250 },
      { kind: 'slides', slideId: s1, x: 96, y: 48 },
    ]);
    expect(comments[0].comments[0]).toMatchObject({
      author: { userId: 'import:Jane "J" Kim', username: 'Jane "J" Kim' },
      body: 'Look <here> & @Bob\nsecond line',
      createdAt: at,
    });
    expect(comments.map((t) => t.resolved)).toEqual([false, false, true, false]);
    expect(comments[2].comments.map((c) => [c.body, c.author.username, c.createdAt])).toEqual([
      ['root', 'Jane "J" Kim', at],
      ['reply', 'Lee', at + 1],
    ]);
    expect(report.hasNotices()).toBe(false);

    // Our own user ids stay out of the file.
    const authors = await zip.file('ppt/authors.xml')!.async('string');
    expect(authors.match(/<p188:author /g)).toHaveLength(2);
    expect(authors).not.toContain('"12"');
    const types = await zip.file('[Content_Types].xml')!.async('string');
    expect(types).toContain('application/vnd.ms-powerpoint.comments+xml');
    expect(types).toContain('application/vnd.ms-powerpoint.authors+xml');
    expect(await zip.file('ppt/slides/slide3.xml')!.async('string')).not.toContain('extLst');
  });

  it('keep the text they are on, or fall back to its shape', async () => {
    const { store, ids, shape } = deck();
    const inline = (text: string) => ({ text, style: {} });
    const block = (id: string, ...texts: string[]) => ({
      id, type: 'paragraph' as const, inlines: texts.map(inline),
      style: { alignment: 'left' as const, lineHeight: 1, marginTop: 0, marginBottom: 0, textIndent: 0, marginLeft: 0 },
    });
    store.batch(() =>
      store.updateElementData(ids[1], shape, { text: { blocks: [block('a', 'one\ntwo'), block('b', 'thr', 'ee')] } }),
    );
    // "one\vtwo\rthree"
    const on = (start: number, quote: string) =>
      thread(`r${start}`, { slideId: ids[1], elementId: shape, u: 1, v: 0, text: { start, length: quote.length, quote } });
    const { comments, zip, report } = await reread(store, { comments: [on(4, 'two\rthr'), on(0, 'was')] });
    expect(comments.map((t) => t.anchor.text)).toEqual([{ start: 4, length: 7, quote: 'two\rthr' }, undefined]);
    const xml = await zip.file('ppt/comments/modernComment1.xml')!.async('string');
    expect(xml.match(/<ac:txMk [^>]*>/g)).toEqual(['<ac:txMk cp="4" len="7"/>']);
    expect(report.hasNotices()).toBe(false);

    const read = async (txMk: string) => {
      const result = await reread(store, {
        comments: [on(4, 'two')],
        edit: async (z) => {
          const path = 'ppt/comments/modernComment1.xml';
          z.file(path, (await z.file(path)!.async('string')).replace(/<ac:txMk [^>]*>/, txMk));
        },
      });
      return [result.comments[0].anchor.text?.quote, result.report.commentAnchorsWidened];
    };
    expect(await read('<ac:txMk cp="0" len="3"><ac:context len="14" hash="1"/></ac:txMk>')).toEqual(['one', 0]);
    expect(await read('<ac:txMk cp="0" len="3"><ac:context len="99" hash="1"/></ac:txMk>')).toEqual([undefined, 1]);
    expect(await read('<ac:txMk cp="9" len="99"/>')).toEqual([undefined, 1]);
    expect(await read('<ac:txMk cp="3"/>')).toEqual([undefined, 0]);
  });

  it('stay on an object that is written under the name Morph matches', async () => {
    const { store, ids, shape } = deck();
    const slides = store.read().slides;
    slides[1].elements[0].morphKey = '!!mover';
    store.batch(() => {
      store.removeElement(ids[1], shape);
      store.addElement(ids[1], slides[1].elements[0]);
    });
    const id = store.read().slides[1].elements[0].id;
    const { comments, document, report, zip } = await reread(store, {
      comments: [thread('m', { slideId: ids[1], elementId: id, u: 0.5, v: 0.5 })],
    });
    expect(await zip.file('ppt/slides/slide2.xml')!.async('string')).toContain('name="!!mover"');
    expect(comments[0].anchor).toMatchObject({ elementId: document.slides[1].elements[0].id, u: 0.5, v: 0.5 });
    expect(report.commentAnchorsWidened).toBe(0);
  });

  it('tell how many threads of deleted slides a file leaves out', async () => {
    const { store, ids } = deck();
    const dropped = vi.fn();
    await exportPptx(store.read(), {
      comments: [thread('a', { slideId: ids[0] }), thread('b', { slideId: 'gone' })],
      onCommentsDropped: dropped,
    });
    expect(dropped.mock.calls).toEqual([[1]]);
  });

  it('writes nothing for a deck without comments', async () => {
    const { zip } = await reread(deck().store, { comments: [] });
    expect(Object.keys(zip.files).filter((f) => /comment|author/i.test(f))).toEqual([]);
  });

  it('reads a text anchor, a closed status, breaks and fields', async () => {
    const { comments, document, report } = await reread(deck().store, {
      edit: async (zip) => {
        const mk = '<pc:docMk/><pc:sldMk cId="1" sldId="257"/>';
        const body = (inner: string) => `<p188:txBody><a:bodyPr/><a:lstStyle/><a:p>${inner}</a:p></p188:txBody>`;
        const attrs = 'authorId="{ABCDEF01-0000-4000-8000-000000000000}" created="2024-01-02T03:04:05.006"';
        zip.file(
          'ppt/authors.xml',
          `<p188:authorLst xmlns:p188="${P188}"><p188:author id="{abcdef01-0000-4000-8000-000000000000}" name="Ann" userId="x" providerId="AD"/></p188:authorLst>`,
        );
        zip.file(
          'ppt/comments/modernComment_1.xml',
          `<p188:cmLst xmlns:p188="${P188}" xmlns:pc="pc" xmlns:ac="ac" xmlns:a="a">` +
            `<p188:cm id="{1}" status="closed" ${attrs}><ac:txMkLst>${mk}<ac:spMk id="2"/><ac:txMk cp="0" len="3"/></ac:txMkLst>` +
            `${body('<a:r><a:t>one</a:t></a:r><a:br/><a:fld><a:rPr/><a:t>two</a:t></a:fld>')}</p188:cm>` +
            // The shape it is on is not in the slide.
            `<p188:cm id="{2}" ${attrs}><ac:deMkLst>${mk}<ac:spMk id="99"/></ac:deMkLst><p188:pos x="9" y="9"/>${body('<a:r><a:t>lost shape</a:t></a:r>')}<p188:extLst><p:ext xmlns:p="p"><p223:reactions xmlns:p223="r"/></p:ext></p188:extLst></p188:cm>` +
            // Without text itself, with a reply that has some.
            `<p188:cm id="{3}" ${attrs}><p188:unknownAnchor/><p188:replyLst><p188:reply id="{4}" ${attrs}>${body('<a:r><a:t>still</a:t></a:r>')}</p188:reply></p188:replyLst></p188:cm>` +
            '</p188:cmLst>',
        );
        await addRel(zip, 'ppt/presentation.xml', `${MS}/authors`, 'authors.xml');
        await addRel(zip, 'ppt/slides/slide2.xml', `${MS}/comments`, '../comments/modernComment_1.xml');
      },
    });
    const slideId = document.slides[1].id;
    expect(comments.map((t) => t.comments[0].body)).toEqual(['one\ntwo', 'lost shape', 'still']);
    expect(comments[0]).toMatchObject({ resolved: true, createdAt: Date.UTC(2024, 0, 2, 3, 4, 5, 6) });
    expect(comments[0].comments[0].author.username).toBe('Ann');
    // The top right corner of the shape.
    expect(comments[0].anchor).toMatchObject({ elementId: document.slides[1].elements[0].id, u: 1, v: 0, x: 500, y: 200 });
    expect(comments[1].anchor).toEqual({ kind: 'slides', slideId });
    expect(report.commentsDropped).toBe(1);
    expect(report.commentExtrasDropped).toBe(1);
    // The text of a shape that has none, and the shape that is gone.
    expect(report.commentAnchorsWidened).toBe(2);
  });
});
