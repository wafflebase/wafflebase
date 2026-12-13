import { BadRequestException } from '@nestjs/common';
import {
  documentBlobIds,
  thumbnailHash,
  thumbnailRendition,
  withThumbnail,
} from './document-thumbnail';

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.alloc(4),
  Buffer.from('WEBP'),
]);
const BLOB = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

function upload(buffer: Buffer, mimetype: string) {
  return { buffer, mimetype, size: buffer.length };
}

describe('thumbnailRendition', () => {
  it.each([
    [PNG, 'image/png', 'thumbnail-sm.png'],
    [JPEG, 'image/jpeg', 'thumbnail-sm.jpg'],
    [WEBP, 'image/webp', 'thumbnail-sm.webp'],
  ])('accepts a %s rendition', (buffer, mimetype, name) => {
    expect(thumbnailRendition('sm', upload(buffer, mimetype))).toEqual({
      buffer,
      mimeType: mimetype,
      name,
    });
  });

  it('caps sm at 64 KB and lg at 512 KB', () => {
    const at = (bytes: number) =>
      upload(
        Buffer.concat([PNG, Buffer.alloc(bytes - PNG.length)]),
        'image/png',
      );
    expect(() => thumbnailRendition('sm', at(64 * 1024))).not.toThrow();
    expect(() => thumbnailRendition('sm', at(64 * 1024 + 1))).toThrow(
      BadRequestException,
    );
    expect(() => thumbnailRendition('lg', at(512 * 1024))).not.toThrow();
    expect(() => thumbnailRendition('lg', at(512 * 1024 + 1))).toThrow(
      BadRequestException,
    );
  });

  it('rejects a missing file, another image type, and mismatched bytes', () => {
    expect(() => thumbnailRendition('sm', undefined)).toThrow(
      BadRequestException,
    );
    expect(() =>
      thumbnailRendition('sm', upload(Buffer.from('GIF89a'), 'image/gif')),
    ).toThrow(BadRequestException);
    expect(() =>
      thumbnailRendition('sm', upload(Buffer.from('<svg/>'), 'image/svg+xml')),
    ).toThrow(BadRequestException);
    expect(() => thumbnailRendition('sm', upload(JPEG, 'image/png'))).toThrow(
      BadRequestException,
    );
  });
});

describe('thumbnailHash', () => {
  it('accepts a base64 ThumbHash', () => {
    expect(thumbnailHash(' 1QcSHQRnh493V4dIh4eXh1h4kJUI ')).toBe(
      '1QcSHQRnh493V4dIh4eXh1h4kJUI',
    );
    expect(thumbnailHash('YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw==')).toBe(
      'YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw==',
    );
  });

  it.each([undefined, '', 'not base64!', 'a'.repeat(65), 42])(
    'rejects %p',
    (value) => {
      expect(() => thumbnailHash(value)).toThrow(BadRequestException);
    },
  );
});

describe('documentBlobIds', () => {
  it('lists the file and both renditions, dropping malformed ids', () => {
    expect(
      documentBlobIds({
        fileId: `${BLOB}.pdf`,
        thumbnailSmId: `${BLOB}.webp`,
        thumbnailLgId: '../escape',
      }),
    ).toEqual([`${BLOB}.pdf`, `${BLOB}.webp`]);
    expect(documentBlobIds({ fileId: null })).toEqual([]);
  });
});

describe('withThumbnail', () => {
  const at = new Date('2026-12-13T00:00:00Z');

  it('replaces the internal columns with version and hash', () => {
    expect(
      withThumbnail({
        id: 'd1',
        thumbnailSmId: `${BLOB}.webp`,
        thumbnailLgId: `${BLOB}.webp`,
        thumbnailHash: 'abcd',
        thumbnailAt: at,
      }),
    ).toEqual({
      id: 'd1',
      thumbnailVersion: at.toISOString(),
      thumbnailHash: 'abcd',
    });
  });

  it('reports no preview when a rendition is missing', () => {
    expect(
      withThumbnail({
        id: 'd1',
        thumbnailSmId: null,
        thumbnailLgId: `${BLOB}.webp`,
        thumbnailHash: 'abcd',
        thumbnailAt: at,
      }),
    ).toEqual({ id: 'd1', thumbnailVersion: null, thumbnailHash: null });
  });
});
