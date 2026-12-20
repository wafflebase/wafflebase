import { sniffImage } from './image-sniff';
import { gif, jpeg, png, webpLossy } from './test-images';

// Header parsing itself is covered by packages/core/test/image-size.test.ts;
// these check the type sniff and that the core reader's size comes through.
describe('sniffImage', () => {
  it.each([
    ['png', png(640, 480), 'image/png', 640, 480],
    ['gif', gif(32, 16), 'image/gif', 32, 16],
    ['jpeg', jpeg(1200, 630), 'image/jpeg', 1200, 630],
    ['webp', webpLossy(300, 200), 'image/webp', 300, 200],
  ])('reads %s type and size', (_name, bytes, mime, width, height) => {
    expect(sniffImage(bytes)).toEqual({ mime, width, height });
  });

  it('reports a quarter-turn EXIF JPEG as the browser draws it', () => {
    expect(sniffImage(jpeg(4032, 3024, 6))).toEqual({
      mime: 'image/jpeg',
      width: 3024,
      height: 4032,
    });
  });

  it('keeps the type when the size is unreadable', () => {
    expect(sniffImage(png(1, 1).subarray(0, 12))).toEqual({
      mime: 'image/png',
      width: null,
      height: null,
    });
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toEqual({
      mime: 'image/jpeg',
      width: null,
      height: null,
    });
  });

  it.each([
    ['html', Buffer.from('<!doctype html><title>x</title>')],
    ['svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['empty', Buffer.alloc(0)],
    ['riff that is not webp', Buffer.from('RIFF\0\0\0\0WAVEfmt ')],
  ])('refuses %s', (_name, bytes) => {
    expect(sniffImage(bytes)).toBeNull();
  });
});
