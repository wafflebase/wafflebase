import { MEDIA_TYPES, type UploadFont, type UploadImage, type UploadMedia } from '@wafflebase/slides/node';
import type { CliPptxImportOptions } from './pptx-import.js';
import { inlineBase64SlidesUploader } from './pptx-import.js';
import { createSvgRasterizer } from './svg-rasterizer.js';

type Upload = (
  bytes: Uint8Array,
  fileName: string,
  mimeType: string,
) => Promise<{ ok: boolean; status: number; data: { url: string } }>;

/** The uploads a `.pptx` import makes, as `HttpClient` offers them. */
export interface ImportUploadClient {
  uploadImage: Upload;
  uploadFont: Upload;
  uploadMedia: Upload;
}

/** `src` a dry run reports for a font it did not upload. */
const DRY_RUN_FONT = '/fonts/00000000-0000-0000-0000-000000000000';

const DRY_RUN_MEDIA = '/media/00000000-0000-0000-0000-000000000000';

/**
 * What the importer needs from its host. Fonts, videos and sounds go to the workspace. Pictures
 * of the deck stay inline `data:` URLs, but an SVG raster is uploaded: it is
 * drawn at twice the slide size, and several inlined would outgrow the
 * content request. A dry run draws and validates the same, uploading nothing.
 */
export function importHooks(client: ImportUploadClient, dryRun: boolean): CliPptxImportOptions {
  const fontExt = (mime: string) => (mime === 'font/otf' ? 'otf' : 'ttf');
  const mediaExt = (mime: string) => [...MEDIA_TYPES].find(([, type]) => type === mime)?.[0] ?? 'bin';
  const rasterizeSvg = createSvgRasterizer();
  if (dryRun) {
    return {
      uploadFont: async (_, mime) => `${DRY_RUN_FONT}.${fontExt(mime)}`,
      uploadMedia: async (_, mime) => `${DRY_RUN_MEDIA}.${mediaExt(mime)}`,
      rasterizeSvg,
    };
  }

  const rasters = new WeakSet<Uint8Array>();
  const uploadImage: UploadImage = (bytes, mime) =>
    rasters.has(bytes)
      ? stored(client.uploadImage(bytes, 'image.png', mime))
      : inlineBase64SlidesUploader(bytes, mime);
  const uploadFont: UploadFont = (bytes, mime) =>
    stored(client.uploadFont(bytes, `font.${fontExt(mime)}`, mime));
  const uploadMedia: UploadMedia = (bytes, mime) =>
    stored(client.uploadMedia(bytes, `media.${mediaExt(mime)}`, mime));
  return {
    uploadImage,
    uploadFont,
    uploadMedia,
    rasterizeSvg: async (request) => {
      const raster = await rasterizeSvg(request);
      if (raster) rasters.add(raster.bytes);
      return raster;
    },
  };
}

/** The stored file's URL; rejects on a refused upload, which the importer counts. */
async function stored(response: ReturnType<Upload>): Promise<string> {
  const { ok, status, data } = await response;
  if (!ok || !data?.url) throw new Error(`upload failed: HTTP ${status}`);
  return data.url;
}
