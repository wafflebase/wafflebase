import { Injectable } from '@nestjs/common';
import type { Document } from '@wafflebase/docs';
import { imageNaturalSize } from '@wafflebase/core/image-size';
import { ImageService } from '../image/image.service';
import { MAX_IMAGE_UPLOAD_BYTES } from '../image/image.constants';
import { classifyWorkspaceImageSrc } from '../image/workspace-image-src';
import { configuredPublicApiUrl } from '../oauth/oauth-config';
import { eachBlock } from './doc-blocks';

/** Most images in one PDF, and what they may add up to. */
export const MAX_PDF_IMAGES = 50;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
/** Decoded, a PNG takes four bytes a pixel, whatever its file size. */
const MAX_TOTAL_PIXELS = 100_000_000;

const DATA_URL = /^data:[^,]*;base64,/i;

export interface PdfImages {
  images: Map<string, Uint8Array>;
  problems: string[];
}

/**
 * The images a document's PDF shows, read before the render: the renderer
 * itself has no network. Only our own storage and `data:` URLs are read. An
 * address in a document is never fetched.
 */
@Injectable()
export class PdfImagesService {
  constructor(private readonly imageService: ImageService) {}

  async load(doc: Document, workspaceId: string): Promise<PdfImages> {
    const srcs = new Set<string>();
    eachBlock(doc, (block) => {
      for (const { style } of block.inlines) {
        if (style.image?.src) srcs.add(style.image.src);
      }
    });

    const images = new Map<string, Uint8Array>();
    const publicApi = configuredPublicApiUrl();
    const left = { outside: 0, unreadable: 0, tooMany: 0 };
    let bytes = 0;
    let pixels = 0;
    for (const src of srcs) {
      if (images.size >= MAX_PDF_IMAGES) {
        left.tooMany += 1;
        continue;
      }
      let body: Uint8Array | undefined;
      if (DATA_URL.test(src)) {
        body = decodeDataUrl(src);
      } else {
        const ref = classifyWorkspaceImageSrc(src, workspaceId, publicApi);
        if (ref.kind !== 'stored') {
          left.outside += 1;
          continue;
        }
        body = await this.imageService.getObject(ref.key).then(
          (object) => object.body,
          () => undefined,
        );
      }
      const size = body && isPngOrJpeg(body) ? imageNaturalSize(body) : null;
      if (!body || !size || body.byteLength > MAX_IMAGE_UPLOAD_BYTES) {
        left.unreadable += 1;
        continue;
      }
      if (
        bytes + body.byteLength > MAX_TOTAL_BYTES ||
        pixels + size.w * size.h > MAX_TOTAL_PIXELS
      ) {
        left.tooMany += 1;
        continue;
      }
      bytes += body.byteLength;
      pixels += size.w * size.h;
      images.set(src, body);
    }

    const problems: string[] = [];
    if (left.outside > 0) {
      problems.push(
        `${left.outside} image(s) stored outside this workspace were left out.`,
      );
    }
    if (left.unreadable > 0) {
      problems.push(
        `${left.unreadable} image(s) were left out: missing, too large, or not PNG or JPEG.`,
      );
    }
    if (left.tooMany > 0) {
      problems.push(
        `${left.tooMany} image(s) were left out: the document has too many or they are too large together.`,
      );
    }
    return { images, problems };
  }
}

function decodeDataUrl(src: string): Uint8Array | undefined {
  const base64 = src.slice(src.indexOf(',') + 1);
  if (base64.length > (MAX_IMAGE_UPLOAD_BYTES * 4) / 3 + 4) return undefined;
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

/** What the PDF writer can embed without a browser to convert it. */
function isPngOrJpeg(b: Uint8Array): boolean {
  return (b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0xff && b[1] === 0xd8);
}
