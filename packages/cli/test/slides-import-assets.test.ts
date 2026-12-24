import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SlidesDocument } from '@wafflebase/slides/node';
import { HttpClient } from '../src/client/http-client.js';
import { runSlidesImport, type SlidesImportClient } from '../src/slides/import.js';
import { exportPptxCli } from '../src/slides/pptx-export.js';

/**
 * A deck's embedded fonts and SVG pictures through the CLI import and
 * export, with the real parser. The font is a synthetic OS/2-only sfnt.
 */

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  `xmlns:r="${REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const FONT_URL = '/fonts/0b9f3f0e-1111-4222-8333-444455556666.ttf';
const IMAGE_URL = '/api/v1/workspaces/ws/images/0b9f3f0e-1111-4222-8333-444455556667.png';

function sfnt(): Uint8Array {
  const b = Buffer.alloc(12 + 16 + 96);
  b.writeUInt32BE(0x00010000, 0);
  b.writeUInt16BE(1, 4);
  b.write('OS/2', 12, 'latin1');
  b.writeUInt32BE(28, 20);
  b.writeUInt32BE(96, 24);
  b.writeUInt16BE(400, 32);
  return new Uint8Array(b);
}

const MEDIA_URL = '/media/0b9f3f0e-1111-4222-8333-444455556668.mp4';

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function deck(svg = '<rect width="10" height="10"/>'): Promise<Uint8Array> {
  const zip = new JSZip();
  const rels = (body: string) =>
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`;
  const xfrm = '<a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm>';
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file('ppt/presentation.xml', `<p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="s"/></p:sldIdLst>
    <p:sldSz cx="12192000" cy="6858000"/><p:embeddedFontLst><p:embeddedFont><p:font typeface="Brand"/>
    <p:regular r:id="f"/></p:embeddedFont></p:embeddedFontLst></p:presentation>`);
  zip.file('ppt/_rels/presentation.xml.rels', rels(
    `<Relationship Id="s" Type="${REL}/slide" Target="slides/slide1.xml"/>` +
    `<Relationship Id="f" Type="${REL}/font" Target="fonts/font1.fntdata"/>`,
  ));
  zip.file('ppt/fonts/font1.fntdata', sfnt());
  zip.file('ppt/slides/slide1.xml', `<p:sld ${NS}><p:cSld><p:spTree>
    <p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm}</p:spPr>
      <p:txBody><a:bodyPr/><a:p><a:r><a:rPr><a:latin typeface="Brand"/></a:rPr><a:t>Hi</a:t></a:r></a:p></p:txBody></p:sp>
    <p:pic><p:nvPicPr><p:cNvPr id="3" name="p"/><p:cNvPicPr/><p:nvPr><a:videoFile r:link="film"/></p:nvPr></p:nvPicPr>
      <p:blipFill><a:blip r:embed="png"><a:extLst><a:ext uri="x">
        <asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="svg"/>
      </a:ext></a:extLst></a:blip><a:stretch><a:fillRect/></a:stretch></p:blipFill>
      <p:spPr>${xfrm}</p:spPr></p:pic>
    </p:spTree></p:cSld></p:sld>`);
  zip.file('ppt/slides/_rels/slide1.xml.rels', rels(
    `<Relationship Id="png" Type="${REL}/image" Target="../media/a.png"/>` +
    `<Relationship Id="svg" Type="${REL}/image" Target="../media/a.svg"/>` +
    `<Relationship Id="film" Type="${REL}/video" Target="../media/a.mp4"/>`,
  ));
  zip.file('ppt/media/a.png', PNG_1PX);
  zip.file('ppt/media/a.mp4', 'film');
  zip.file('ppt/media/a.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${svg}</svg>`);
  return zip.generateAsync({ type: 'uint8array' });
}

async function run(opts: { svg?: string; dryRun?: boolean; ok?: boolean } = {}) {
  const ok = opts.ok ?? true;
  const respond = (url: string) => async () => ({ ok, status: ok ? 201 : 403, data: { url } });
  const client = {
    createDocument: vi.fn(async () => ({ ok: true, status: 201, data: { id: 'd1' } })),
    putSlidesContent: vi.fn(async (_id: string, _deck: SlidesDocument) => ({ ok: true, status: 200, data: {} })),
    uploadImage: vi.fn(respond(IMAGE_URL)),
    uploadFont: vi.fn(respond(FONT_URL)),
    uploadMedia: vi.fn(respond(MEDIA_URL)),
  } satisfies SlidesImportClient;
  const out: string[] = [];
  const err: string[] = [];
  const bytes = await deck(opts.svg);
  const result = await runSlidesImport({ file: 'a.pptx', dryRun: opts.dryRun }, client, {
    stdout: (l) => out.push(l), stderr: (l) => err.push(l), readBytes: async () => bytes,
    confirm: async () => true, isTTY: false,
  });
  expect(err).toEqual([]);
  expect(result.exitCode).toBe(0);
  const stored = client.putSlidesContent.mock.calls[0]?.[1];
  const image = stored?.slides[0].elements.find((e) => e.type === 'image');
  return { client, stored, src: image?.type === 'image' ? image.data.src : undefined, report: JSON.parse(out.join('\n')).report };
}

describe('slides import: fonts and SVG', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('uploads the embedded font and the drawn SVG', async () => {
    const { client, stored, src, report } = await run();
    expect(client.uploadFont).toHaveBeenCalledWith(sfnt(), 'font.ttf', 'font/ttf');
    expect(stored?.meta.fonts).toEqual([{ family: 'Brand', src: FONT_URL }]);
    expect(client.uploadImage).toHaveBeenCalledTimes(1);
    expect(src).toBe(IMAGE_URL);
    expect(report).toMatchObject({ skippedFonts: 0, svgFallbacks: 0, skippedImages: 0 });
  });

  it('keeps and counts the PNG when the SVG may not be drawn', async () => {
    const { client, src, report } = await run({ svg: '<image href="/etc/x.png"/>' });
    expect(client.uploadImage).not.toHaveBeenCalled();
    expect(src).toMatch(/^data:image\/png;base64,/);
    expect(report).toMatchObject({ svgFallbacks: 1, skippedImages: 0 });
  });

  it('imports without what the server refuses to store', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { stored, src, report } = await run({ ok: false });
    expect(stored?.meta.fonts).toBeUndefined();
    expect(src).toMatch(/^data:/);
    expect(report).toMatchObject({ skippedFonts: 1, svgFallbacks: 1 });
  });

  it('uploads nothing on a dry run, and reports the same', async () => {
    const { client, report } = await run({ dryRun: true });
    expect(client.uploadFont).not.toHaveBeenCalled();
    expect(client.uploadImage).not.toHaveBeenCalled();
    expect(report).toMatchObject({ skippedFonts: 0, svgFallbacks: 0 });
  });

  it('uploads a video, and reads it through the deck to export it', async () => {
    const { client, stored } = await run();
    expect(client.uploadMedia).toHaveBeenCalledWith(new TextEncoder().encode('film'), 'media.mp4', 'video/mp4');
    const image = stored!.slides[0].elements.find((e) => e.type === 'image')!;
    expect(image.data).toMatchObject({ media: { kind: 'video', src: MEDIA_URL } });
    const imageFetcher = vi.fn(async (url: string) => new Blob([(url.includes('/media/') ? 'film' : PNG_1PX) as BlobPart]));
    const zip = await JSZip.loadAsync(await exportPptxCli(stored!, { imageFetcher, mediaBase: 'https://a.test/d1/media' }));
    expect(imageFetcher).toHaveBeenCalledWith(`https://a.test/d1${MEDIA_URL}`);
    const films = Object.keys(zip.files).filter((f) => f.endsWith('.mp4'));
    expect(films).toHaveLength(1);
    expect(await zip.file(films[0])!.async('string')).toBe('film');
  });

  it('posts a font to the workspace with the API key', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ id: 'x', url: FONT_URL }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpClient({
      server: 'https://api.example.test', workspace: 'ws', apiKey: 'wfb_k', authMode: 'api-key',
    });
    expect((await client.uploadFont(sfnt(), 'font.ttf', 'font/ttf')).data.url).toBe(FONT_URL);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('https://api.example.test/api/v1/workspaces/ws/fonts');
    expect((init.body as FormData).get('file')).toBeInstanceOf(Blob);
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer wfb_k');
  });

  it('exports the font again, and survives one it cannot download', async () => {
    const { stored } = await run();
    stored!.slides[0].elements = stored!.slides[0].elements.filter((e) => e.type === 'text');
    const parts = async (imageFetcher: (url: string) => Promise<Blob>) => {
      const zip = await JSZip.loadAsync(await exportPptxCli(stored!, { imageFetcher }));
      return Object.keys(zip.files).filter((f) => f.endsWith('.fntdata'));
    };
    const fetcher = vi.fn(async (_url: string) => new Blob([sfnt() as BlobPart]));
    expect(await parts(fetcher)).toEqual(['ppt/fonts/font1.fntdata']);
    expect(fetcher.mock.calls).toEqual([[FONT_URL]]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await parts(async () => { throw new Error('404'); })).toEqual([]);
    expect(warn).toHaveBeenCalledWith(`Skipping font ${FONT_URL}: 404`);
  });
});
