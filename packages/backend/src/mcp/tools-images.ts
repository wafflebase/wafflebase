import { z } from 'zod';
import type { ToolDef } from './tools';
import { json } from './render';
import { sniffImage } from '../chat/unfurl/image-sniff';
import { MAX_IMAGE_UPLOAD_BYTES } from '../image/image.constants';

/**
 * Image upload for the MCP server: the model hands over base64 bytes, the
 * tool posts them as the same multipart upload the editors use
 * (`POST /api/v1/workspaces/:ws/images`), and answers the workspace image
 * URL that docs Markdown `![alt](url)`, slides image elements and
 * `sheets_insert_image` take.
 */

function tool<S extends z.ZodObject>(def: ToolDef<S>): ToolDef {
  return def as unknown as ToolDef;
}

const MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
] as const;

const EXTENSIONS: Record<(typeof MIME_TYPES)[number], string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/** Base64 of the largest accepted image, plus a data: prefix and line breaks. */
const MAX_BASE64_CHARS = Math.ceil(MAX_IMAGE_UPLOAD_BYTES / 3) * 4 + 1024;

const MAX_MB = MAX_IMAGE_UPLOAD_BYTES / (1024 * 1024);

/**
 * The raw bytes of `data`: base64 (or base64url), optionally behind a
 * `data:<mime>;base64,` prefix, whitespace ignored.
 */
export function decodeImageData(data: string): Buffer {
  let b64 = data.trim();
  const prefix = /^data:([^;,]*)(;[^,]*)?,/i.exec(b64);
  if (prefix) {
    if (!/;base64/i.test(prefix[2] ?? '')) {
      throw new Error('A data: URL must be base64-encoded (";base64,").');
    }
    b64 = b64.slice(prefix[0].length);
  }
  b64 = b64.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 === 1) {
    throw new Error("'data' is not valid base64.");
  }
  return Buffer.from(b64, 'base64');
}

export const IMAGE_TOOLS: ToolDef[] = [
  tool({
    name: 'upload_image',
    title: 'Upload image',
    class: 'write',
    description:
      'Upload an image to the workspace so documents can show it. Use it ' +
      'before placing any picture: put the returned url in docs Markdown ' +
      '(`![Chart](url "640x360")`), a slides image element, or ' +
      'sheets_insert_image. data is the file as base64 (a data: URL is ' +
      'accepted); PNG, JPEG, WebP or GIF, at most 10 MB. Returns ' +
      '{ imageId, url, width, height } with the size in pixels, so you can ' +
      'keep the aspect ratio. Example: { data: "iVBORw0KGgo…", mime_type: ' +
      '"image/png", filename: "roadmap.png" }.',
    inputSchema: z.object({
      data: z
        .string()
        .min(1)
        .max(MAX_BASE64_CHARS)
        .describe('The image file, base64-encoded (data: prefix optional)'),
      mime_type: z
        .enum(MIME_TYPES)
        .describe('The image type; must match the bytes'),
      filename: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe('File name to record, e.g. "roadmap.png"'),
    }),
    async handler({ data, mime_type, filename }, { v1 }) {
      const bytes = decodeImageData(data);
      if (bytes.length === 0) throw new Error("'data' holds no bytes.");
      if (bytes.length > MAX_IMAGE_UPLOAD_BYTES) {
        throw new Error(
          `The image is ${(bytes.length / (1024 * 1024)).toFixed(1)} MB; ` +
            `the limit is ${MAX_MB} MB. Downscale or compress it first.`,
        );
      }
      // The same magic-number sniff and header size read the chat link
      // previews use (`@wafflebase/core/image-size`, EXIF-oriented).
      const header = sniffImage(bytes);
      if (header && header.mime !== mime_type) {
        throw new Error(
          `The bytes are ${header.mime}, not ${mime_type}; pass ` +
            `mime_type "${header.mime}".`,
        );
      }
      if (!header || header.width === null || header.height === null) {
        throw new Error(
          `The bytes are not a readable ${mime_type} image (PNG, JPEG, ` +
            'WebP and GIF are accepted). Check the base64 is the whole file.',
        );
      }

      const form = new FormData();
      form.append(
        'file',
        new Blob([new Uint8Array(bytes)], { type: mime_type }),
        filename ?? `image.${EXTENSIONS[mime_type]}`,
      );
      const res = await v1.request<{ id?: string; url?: string }>(
        'POST',
        'images',
        { form },
      );
      const out = {
        imageId: res?.id,
        url: res?.url,
        width: header.width,
        height: header.height,
      };
      return { text: json(out), structured: out };
    },
  }),
];
