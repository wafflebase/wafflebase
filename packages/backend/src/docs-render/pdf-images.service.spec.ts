import { createBlock, createTableBlock, type Document } from '@wafflebase/docs';
import { MAX_IMAGE_UPLOAD_BYTES } from '../image/image.constants';
import { MAX_PDF_IMAGES, PdfImagesService } from './pdf-images.service';

const WS = 'ws-1';
const ID = '0b0e8a52-3c1f-4c8e-9a51-6f2d7c1e9b10.png';

/** A PNG header; nothing here decodes further. */
function png(w = 1, h = 1): Uint8Array {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return new Uint8Array(b);
}

function paragraph(...srcs: string[]) {
  const block = createBlock('paragraph');
  block.inlines = srcs.map((src) => ({
    text: '\uFFFC',
    style: { image: { src, width: 10, height: 10 } },
  }));
  return block;
}

const docOf = (...srcs: string[]): Document => ({
  blocks: [paragraph(...srcs)],
});

function service(body: Uint8Array | Error = png()) {
  const getObject = jest.fn(() =>
    body instanceof Error
      ? Promise.reject(body)
      : Promise.resolve({ body, contentType: 'image/png' }),
  );
  return { getObject, images: new PdfImagesService({ getObject } as never) };
}

describe('PdfImagesService', () => {
  it('reads images of this workspace, wherever they are in the document', async () => {
    const { images, getObject } = service();
    const own = `/api/v1/workspaces/${WS}/images/${ID}`;
    const table = createTableBlock(1, 1);
    table.tableData!.rows[0].cells[0].blocks = [paragraph(`/images/${ID}`)];
    const { images: found, problems } = await images.load(
      {
        blocks: [table],
        header: { blocks: [paragraph(own, own)], marginFromEdge: 0 },
      },
      WS,
    );
    expect([...found.keys()].sort()).toEqual([own, `/images/${ID}`].sort());
    expect(getObject.mock.calls).toEqual(
      expect.arrayContaining([[`${WS}/${ID}`], [ID]]),
    );
    expect(getObject).toHaveBeenCalledTimes(2);
    expect(problems).toEqual([]);
  });

  it('never fetches an address, nor another workspace’s image', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const { images, getObject } = service();
    const { images: found, problems } = await images.load(
      docOf(
        'https://example.com/a.png',
        'http://169.254.169.254/latest/meta-data',
        `/api/v1/workspaces/other/images/${ID}`,
      ),
      WS,
    );
    expect(found.size).toBe(0);
    expect(problems).toEqual([
      '3 image(s) stored outside this workspace were left out.',
    ]);
    expect(getObject).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('decodes data: URLs', async () => {
    const src = `data:image/png;base64,${Buffer.from(png()).toString('base64')}`;
    const { images: found } = await service().images.load(docOf(src), WS);
    expect(found.get(src)).toEqual(png());
  });

  it.each([
    ['missing', new Error('NoSuchKey')],
    ['a GIF', new Uint8Array(Buffer.from('GIF89a\x01\x00\x01\x00'))],
    ['truncated', new Uint8Array([0x89, 0x50])],
  ])('leaves out one that is %s, and says so', async (_label, body) => {
    const { images: found, problems } = await service(body).images.load(
      docOf(`/images/${ID}`),
      WS,
    );
    expect(found.size).toBe(0);
    expect(problems).toEqual([expect.stringContaining('1 image(s)')]);
  });

  it('caps the size of one image and of all together', async () => {
    const big = Buffer.concat([png(), Buffer.alloc(9 * 1024 * 1024)]);
    const four = Array.from({ length: 4 }, (_, i) => `/images/${ID}?${i}`);
    const total = await service(new Uint8Array(big)).images.load(
      docOf(...four),
      WS,
    );
    expect(total.images.size).toBe(3);
    expect(total.problems).toEqual([expect.stringContaining('1 image(s)')]);

    const huge = new Uint8Array(MAX_IMAGE_UPLOAD_BYTES + 1);
    huge.set(png());
    const one = await service(huge).images.load(docOf(`/images/${ID}`), WS);
    expect(one.images.size).toBe(0);
  });

  it('caps the count and the decoded size', async () => {
    const many = Array.from(
      { length: MAX_PDF_IMAGES + 2 },
      (_, i) => `/images/${ID}?${i}`,
    );
    const counted = await service().images.load(docOf(...many), WS);
    expect(counted.images.size).toBe(MAX_PDF_IMAGES);
    expect(counted.problems).toEqual([expect.stringContaining('2 image(s)')]);

    const bomb = await service(png(50_000, 50_000)).images.load(
      docOf(`/images/${ID}`),
      WS,
    );
    expect(bomb.images.size).toBe(0);
    expect(bomb.problems).toEqual([expect.stringContaining('1 image(s)')]);
  });
});
