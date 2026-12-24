// @vitest-environment jsdom
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { exportPptx } from '../../../src/export/pptx/index.js';
import { importPptx } from '../../../src/import/pptx/index.js';
import { flattenElements } from '../../../src/model/group.js';
import type { ImageElement } from '../../../src/model/element.js';
import type { SlidesDocument } from '../../../src/model/presentation.js';
import { buildOfficePptx, picture, tx, xfrm } from '../../import/pptx/__fixtures__/build-office-pptx.js';
import { fromDataUrl } from './normalize.js';

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rel = (id: string, type: string, target: string, external = false) =>
  `<Relationship Id="${id}" Type="${type.includes('/') ? type : `${REL}/${type}`}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`;
const box = (id: number, name: string, nv = '', body = '', x = id) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}">${nv}</p:cNvPr><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
  `<p:spPr>${xfrm(x * 100000, 0, 900000, 900000)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>${body}</p:sp>`;
const link = (tag: string, action: string, id = '') => `<a:${tag} r:id="${id}"${action && ` action="${action}"`}/>`;
const run = (rPr: string) => tx(`<a:p><a:r><a:rPr lang="en-US">${rPr}</a:rPr><a:t>x</a:t></a:r></a:p>`);

const VIDEO_TIMING =
  '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>' +
  '<p:video fullScrn="1"><p:cMediaNode vol="80000" mute="1" numSld="3" showWhenStopped="0"><p:cTn id="2" fill="hold" display="0" repeatCount="indefinite">' +
  '<p:stCondLst><p:cond delay="indefinite"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="40"/></p:tgtEl></p:cMediaNode></p:video>' +
  '</p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>';
const film = (id: number, media: string, rest = '') =>
  picture('rPic', 0, 0, 900000, 900000)
    .replace(/id="\d+" name="logo"/, `id="${id}" name="film"`)
    .replace('<p:nvPr/>', `<p:nvPr><a:videoFile r:link="${media}"/>${rest}</p:nvPr>`);
const P14_MEDIA =
  '<p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" r:embed="rMedia">' +
  '<p14:trim st="1500" end="500.5"/><p14:fade in="250"/></p14:media></p:ext></p:extLst>';
const MORPH =
  '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main" Requires="p159">' +
  '<p:transition spd="slow" p14:dur="2000" xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"><p159:morph option="byObject"/></p:transition></mc:Choice>' +
  '<mc:Fallback><p:transition spd="slow"><p:fade/></p:transition></mc:Fallback></mc:AlternateContent>';

async function deck(): Promise<ArrayBuffer> {
  const zip = await JSZip.loadAsync(await buildOfficePptx({
    slides: [
      {
        shapes:
          box(11, 'end', link('hlinkClick', 'ppaction://hlinkshowjump?jump=endshow')) +
          box(12, 'viewed', link('hlinkClick', 'ppaction://hlinkshowjump?jump=lastslideviewed')) +
          box(13, 'show', link('hlinkClick', 'ppaction://customshow?id=0&amp;return=true')) +
          box(14, 'hover', link('hlinkHover', 'ppaction://hlinkshowjump?jump=nextslide')) +
          box(15, 'over', '', run(link('hlinkMouseOver', 'ppaction://hlinksldjump', 'rTo'))) +
          box(16, 'program', link('hlinkClick', 'ppaction://program', 'rExe')) +
          box(17, 'macro', link('hlinkClick', 'ppaction://macro?name=Go')) +
          box(18, 'file', link('hlinkClick', 'ppaction://hlinkfile', 'rExe')) +
          box(19, 'no show', link('hlinkClick', 'ppaction://customshow?id=9')),
      },
      { shapes: film(40, 'rFilm', P14_MEDIA) + film(41, 'rWeb') + box(50, '!!moved', '', '', 1), tail: VIDEO_TIMING },
      { shapes: box(77, '!!moved', '', '', 30) + box(78, 'new'), tail: MORPH },
    ],
  }));
  const edit = async (path: string, from: string, to: string) => {
    const text = await zip.file(path)!.async('string');
    expect(text).toContain(from);
    zip.file(path, text.replace(from, to));
  };
  await edit('ppt/presentation.xml', '<p:defaultTextStyle>', '<p:custShowLst><p:custShow name="Short &amp; sweet" id="0"><p:sldLst><p:sld r:id="rS2"/><p:sld r:id="rS0"/></p:sldLst></p:custShow></p:custShowLst><p:defaultTextStyle>');
  await edit('ppt/slides/_rels/slide1.xml.rels', '</Relationships>', rel('rTo', 'slide', 'slide3.xml') + rel('rExe', 'hyperlink', 'file:///C:/calc.exe', true) + '</Relationships>');
  await edit('ppt/slides/_rels/slide2.xml.rels', '</Relationships>',
    rel('rPic', 'image', '../media/logo.png') + rel('rFilm', 'video', '../media/film.mp4') +
    rel('rMedia', 'http://schemas.microsoft.com/office/2007/relationships/media', '../media/film.mp4') +
    rel('rWeb', 'video', 'https://example.com/film.mp4', true) + '</Relationships>');
  zip.file('ppt/media/film.mp4', 'film');
  return zip.generateAsync({ type: 'arraybuffer' });
}

const SRC = '/media/00000000-0000-4000-8000-000000000000.mp4';
const load = async (bytes: ArrayBuffer) => {
  const uploadMedia = vi.fn(async (_bytes: Uint8Array, _mime: string) => SRC);
  const uploadImage = async (b: Uint8Array, mime: string) => `data:${mime};base64,${btoa(String.fromCharCode(...b))}`;
  return { ...(await importPptx(bytes, { uploadMedia, uploadImage })), uploadMedia };
};
const again = async (doc: SlidesDocument) => {
  const bytes = await exportPptx(doc, { fetchImage: fromDataUrl, fetchMedia: async () => new Uint8Array([102, 105, 108, 109]) });
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return { ...(await load(buffer)), zip: await JSZip.loadAsync(buffer) };
};

/** Links with the ids of slides and shows as their place in the deck. */
function linksOf(doc: SlidesDocument): unknown[] {
  const place = (href?: string) => href && doc.slides.reduce((h, s, i) => h.replace(s.id, `slide ${i}`), decodeURIComponent(href));
  return doc.slides[0].elements.map((el) => {
    const { link, hoverLink, text } = (el as ImageElement).data as { link?: string; hoverLink?: string; text?: { blocks: Array<{ inlines: Array<{ style: { hoverHref?: string } }> }> } };
    return [place(link), place(hoverLink), place(text?.blocks[0].inlines[0].style.hoverHref)];
  });
}

describe('what a slideshow does, through import and export', () => {
  it('keeps links, hover links and custom shows, and counts what it never follows', async () => {
    const first = await load(await deck());
    const links = linksOf(first.document);
    expect(links).toEqual([
      ['#slide:end', undefined, undefined],
      ['#slide:viewed', undefined, undefined],
      ['#showonce=0', undefined, undefined],
      [undefined, '#slide:next', undefined],
      [undefined, undefined, '#slide=slide 2'],
      ...Array(4).fill([undefined, undefined, undefined]),
    ]);
    expect(first.report.linksDropped).toBe(4);
    const shows = (doc: SlidesDocument) => doc.meta.customShows?.map((s) => [s.name, ...s.slideIds.map((id) => doc.slides.findIndex((x) => x.id === id))]);
    expect(shows(first.document)).toEqual([['Short & sweet', 2, 0]]);

    const second = await again(first.document);
    expect(linksOf(second.document)).toEqual(links);
    expect(shows(second.document)).toEqual([['Short & sweet', 2, 0]]);
    expect(second.report.linksDropped).toBe(0);
  });

  it('keeps an embedded video and how it plays; an outside one is counted, not asked for', async () => {
    const first = await load(await deck());
    expect(first.uploadMedia).toHaveBeenCalledTimes(1);
    expect(first.uploadMedia).toHaveBeenCalledWith(new Uint8Array([102, 105, 108, 109]), 'video/mp4');
    expect(first.report.animationMediaDropped).toBe(1);
    const mediaOf = (doc: SlidesDocument) => (doc.slides[1].elements.filter((e) => e.type === 'image') as ImageElement[]).map((e) => e.data.media);
    const media = {
      kind: 'video', src: SRC, volume: 0.8, slides: 3, muted: true, loop: true, hideStopped: true, fullScreen: true,
      trimStartMs: 1500, trimEndMs: 500.5, fadeInMs: 250,
    };
    expect(mediaOf(first.document)).toEqual([media, undefined]);

    const second = await again(first.document);
    expect(mediaOf(second.document)).toEqual([media, undefined]);
    expect(await second.zip.file(/\.mp4$/)[0].async('string')).toBe('film');
    expect(await second.zip.file('[Content_Types].xml')!.async('string')).toContain('Extension="mp4" ContentType="video/mp4"');
  });

  it('keeps a poster when nobody stores the video', async () => {
    const { document, report } = await importPptx(await deck(), { uploadImage: async () => 'a.png' });
    expect(report.animationMediaDropped).toBe(2);
    expect(document.slides[1].elements.filter((e) => e.type === 'image')).toHaveLength(2);
  });

  it('keeps the sounds of transitions, links and effects', async () => {
    const zip = await JSZip.loadAsync(await deck());
    const edit = async (path: string, change: (xml: string) => string) => zip.file(path, change(await zip.file(path)!.async('string')));
    const snd = (tag: string, name: string) => `<${tag} r:embed="rSnd" name="${name}"/>`;
    const sound = (tag: string, id = '', action = 'ppaction://noaction') =>
      `<a:${tag} r:id="${id}" action="${action}">${snd('a:snd', 'click &amp; go.wav')}</a:${tag}>`;
    const effect =
      '<p:timing><p:tnLst><p:par><p:cTn id="1" nodeType="tmRoot"><p:childTnLst><p:seq><p:cTn id="2" nodeType="mainSeq"><p:childTnLst>' +
      '<p:par><p:cTn id="3"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="4"><p:childTnLst>' +
      '<p:par><p:cTn id="5" presetID="1" presetClass="entr" nodeType="clickEffect"><p:childTnLst><p:set><p:cBhvr><p:cTn id="6" dur="1" fill="hold"/>' +
      '<p:tgtEl><p:spTgt spid="11"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set></p:childTnLst>' +
      '<p:subTnLst><p:audio><p:cMediaNode vol="30000"><p:cTn display="0" masterRel="sameClick"/><p:tgtEl>' + snd('p:sndTgt', 'ding.wav') + '</p:tgtEl></p:cMediaNode></p:audio></p:subTnLst>' +
      '</p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>';
    await edit('ppt/slides/slide1.xml', (x) => x
      .replace(link('hlinkClick', 'ppaction://hlinkshowjump?jump=endshow'), sound('hlinkClick') + sound('hlinkHover', '', 'ppaction://hlinkshowjump?jump=nextslide'))
      .replace(link('hlinkClick', 'ppaction://hlinkshowjump?jump=lastslideviewed'), '<a:hlinkClick r:id="" action="ppaction://noaction" endSnd="1"/>')
      .replace(link('hlinkMouseOver', 'ppaction://hlinksldjump', 'rTo'), sound('hlinkClick') + sound('hlinkMouseOver', 'rTo', 'ppaction://hlinksldjump'))
      .replace('</p:sld>', `<p:transition><p:fade/><p:sndAc><p:stSnd loop="1">${snd('p:snd', 'wind.wav')}</p:stSnd></p:sndAc></p:transition>${effect}</p:sld>`));
    await edit('ppt/slides/slide3.xml', (x) => x.replaceAll('</p:transition>', '<p:sndAc><p:endSnd/></p:sndAc></p:transition>'));
    await edit('ppt/slides/_rels/slide1.xml.rels', (x) => x.replace('</Relationships>', rel('rSnd', 'audio', '../media/a.wav') + '</Relationships>'));
    zip.file('ppt/media/a.wav', 'wave');
    const WAV = '/media/00000000-0000-4000-8000-000000000001.wav';
    const open = async (bytes: ArrayBuffer) => {
      const uploadMedia = vi.fn(async (_: Uint8Array, mime: string) => (mime.startsWith('audio') ? WAV : SRC));
      const uploadImage = async (b: Uint8Array, mime: string) => `data:${mime};base64,${btoa(String.fromCharCode(...b))}`;
      return { ...(await importPptx(bytes, { uploadMedia, uploadImage })), uploadMedia };
    };
    const check = ({ document: doc, report, uploadMedia }: Awaited<ReturnType<typeof open>>) => {
      const [end, viewed, , , over] = doc.slides[0].elements.map((e) => (e as ImageElement).data as never as Record<string, never>);
      const click = `${WAV}#click%20%26%20go.wav`;
      expect(end).toMatchObject({ linkSound: click, hoverSound: click, hoverLink: '#slide:next' });
      expect(end.link).toBeUndefined();
      expect(viewed).toMatchObject({ linkSound: 'stop' });
      const { style } = (over.text as { blocks: Array<{ inlines: Array<{ style: object }> }> }).blocks[0].inlines[0];
      expect(style).toMatchObject({ hrefSound: click, hoverSound: click });
      expect(doc.slides[0].transition).toMatchObject({ type: 'fade', sound: `${WAV}#wind.wav`, soundLoop: true });
      expect(doc.slides[2].transition).toMatchObject({ sound: 'stop' });
      expect(doc.slides[0].animations![0]).toMatchObject({ sound: `${WAV}#ding.wav`, soundVolume: 0.3 });
      expect(uploadMedia.mock.calls.filter(([, mime]) => mime.startsWith('audio'))).toHaveLength(1);
      return report.animationMediaDropped;
    };
    const first = await open(await zip.generateAsync({ type: 'arraybuffer' }));
    expect(check(first)).toBe(1); // The film from outside.
    const bytes = await exportPptx(first.document, { fetchImage: fromDataUrl, fetchMedia: async () => new Uint8Array([1]) });
    const second = await open(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    expect(check(second)).toBe(0);

    // Without a place for them each is counted, and nothing else changes.
    const silent = await importPptx(await zip.generateAsync({ type: 'arraybuffer' }), { uploadImage: async () => 'a.png' });
    expect(silent.report.animationMediaDropped).toBe(2 + 6);
    expect(silent.document.slides[0].transition?.sound).toBeUndefined();
  });

  it('keeps what Morph matches inside a group', async () => {
    const { document: doc } = await load(await deck());
    for (const slide of [doc.slides[1], doc.slides[2]]) {
      const i = slide.elements.findIndex((e) => e.morphKey?.includes('moved'));
      const [child] = slide.elements.splice(i, 1);
      slide.elements.push({ id: `g${slide.id}`, type: 'group', frame: child.frame, data: { children: [{ ...child, frame: { ...child.frame, x: 0, y: 0 } }], refSize: { w: child.frame.w, h: child.frame.h } } } as never);
    }
    const { document: back } = await again(doc);
    const inner = [1, 2].map((i) => flattenElements(back.slides[i].elements).find((e) => e.morphKey?.includes('moved')));
    expect(inner[0]?.morphKey).toBeDefined();
    expect(inner[1]?.morphKey).toBe(inner[0]!.morphKey);
  });

  it('keeps Morph, and what it matches', async () => {
    const first = await load(await deck());
    const second = await again(first.document);
    for (const { document: doc, report } of [first, second]) {
      expect(doc.slides[2].transition).toMatchObject({ durationMs: 2000 });
      expect(doc.slides[2].transition?.effect).toMatch(/^morph/);
      const keys = (i: number) => doc.slides[i].elements.map((e) => e.morphKey).filter((k) => k?.includes('moved'));
      expect(keys(1)).toHaveLength(1);
      expect(keys(2)).toEqual(keys(1));
      expect(doc.slides[0].elements.every((e) => e.morphKey === undefined)).toBe(true);
      expect(report.transitionsApproximated).toBe(0);
    }
  });
});
