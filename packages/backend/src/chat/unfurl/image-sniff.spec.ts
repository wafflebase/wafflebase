import { sniffImage } from './image-sniff';
import {
  gif,
  jpeg,
  png,
  webpExtended,
  webpLossless,
  webpLossy,
} from './test-images';

describe('sniffImage', () => {
  it.each([
    ['png', png(640, 480), 'image/png', 640, 480],
    ['gif', gif(32, 16), 'image/gif', 32, 16],
    ['jpeg (SOF2 after APP0)', jpeg(1200, 630), 'image/jpeg', 1200, 630],
    ['webp lossy', webpLossy(300, 200), 'image/webp', 300, 200],
    ['webp lossless', webpLossless(5000, 3001), 'image/webp', 5000, 3001],
    ['webp extended', webpExtended(4096, 2160), 'image/webp', 4096, 2160],
  ])('reads %s type and size', (_name, bytes, mime, width, height) => {
    expect(sniffImage(bytes)).toEqual({ mime, width, height });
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
