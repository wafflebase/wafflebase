import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { sniffImageType, withSniffedImageType } from './shared-image-type';

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const WEBP = Buffer.from('RIFF\x00\x00\x00\x00WEBPVP8 ', 'latin1');
const GIF = Buffer.from('GIF89a\x01\x00', 'latin1');
const HEIC = Buffer.from('\x00\x00\x00\x18ftypheic', 'latin1');

function multer(
  originalname: string,
  bytes: Buffer,
  mimetype = 'application/octet-stream',
): Express.Multer.File {
  return {
    originalname,
    mimetype,
    buffer: bytes,
    size: bytes.length,
  } as Express.Multer.File;
}

describe('sniffImageType', () => {
  it('names the image types an image document accepts', () => {
    expect(sniffImageType(JPEG)).toBe('image/jpeg');
    expect(sniffImageType(PNG)).toBe('image/png');
    expect(sniffImageType(GIF)).toBe('image/gif');
    expect(sniffImageType(WEBP)).toBe('image/webp');
  });

  it('answers null for anything else, HEIC and short headers included', () => {
    expect(sniffImageType(HEIC)).toBeNull();
    expect(sniffImageType(Buffer.from('%PDF-1.7'))).toBeNull();
    expect(sniffImageType(Buffer.from([0xff, 0xd8]))).toBeNull();
    expect(sniffImageType(Buffer.alloc(0))).toBeNull();
  });
});

describe('withSniffedImageType', () => {
  it('names and types an extension-less image by its bytes', async () => {
    // What a host app's bare `public.image` reaches the server as.
    const file = await withSniffedImageType(multer('image', JPEG));
    expect(file.originalname).toBe('image.jpg');
    expect(file.mimetype).toBe('image/jpeg');
  });

  it('keeps a name that already carries an image extension', async () => {
    const original = multer('photo.png', JPEG, 'image/png');
    expect(await withSniffedImageType(original)).toBe(original);
  });

  it('appends to a name whose extension is not an image one', async () => {
    const file = await withSniffedImageType(multer('scan.bin', PNG));
    expect(file.originalname).toBe('scan.bin.png');
    expect(file.mimetype).toBe('image/png');
  });

  it('leaves a file that is not a recognised image alone', async () => {
    const heic = multer('IMG_0001.heic', HEIC, 'image/heic');
    expect(await withSniffedImageType(heic)).toBe(heic);
    const pdf = multer('report', Buffer.from('%PDF-1.7'));
    expect(await withSniffedImageType(pdf)).toBe(pdf);
  });

  it('reads the header of a file spooled to disk', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'share-sniff-'));
    try {
      const path = join(dir, 'upload');
      await writeFile(path, Buffer.concat([WEBP, Buffer.alloc(64)]));
      const file = await withSniffedImageType({
        originalname: 'image',
        mimetype: 'application/octet-stream',
        path,
        size: 76,
      } as Express.Multer.File);
      expect(file.originalname).toBe('image.webp');
      expect(file.mimetype).toBe('image/webp');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
