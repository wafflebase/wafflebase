import {
  HttpException,
  HttpStatus,
  Injectable,
  BadRequestException,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  PutObjectCommand,
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  CreateBucketCommand,
  HeadBucketCommand,
} from '@aws-sdk/client-s3';
import { randomUUID } from 'crypto';
import { Readable } from 'stream';
import {
  MAX_FILE_UPLOAD_BYTES,
  MAX_IMAGE_UPLOAD_BYTES,
} from './file.constants';
import { safeExtension } from './file-extension.util';

/**
 * Extensions that make a blob an image for cap purposes, mirroring
 * `FILE_ID_EXT.image` in document/document-file-id.util.ts — the guard that
 * decides whether the blob may back an `image` document.
 */
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);

/**
 * Why a blob of `bytes` cannot be stored, or null when it can: the per-kind
 * cap `upload` enforces, for a caller that checks a batch before storing any
 * of it (the share extension's uploads).
 *
 * The image cap keys off BOTH signals on purpose. Keying off the MIME alone
 * let a client upload `photo.png` as `application/octet-stream`, collect the
 * 100 MB cap, and then attach that blob to an `image` document —
 * `assertFileIdAllowed` only checks the extension — landing a 100 MB image
 * and bypassing the 25 MB limit entirely.
 */
export function uploadSizeError(
  bytes: number,
  mimeType: string,
  originalName: string,
  maxFileSize: number = MAX_FILE_UPLOAD_BYTES,
): string | null {
  const ext = safeExtension(originalName);
  const isImage =
    mimeType.startsWith('image/') ||
    (ext !== null && IMAGE_EXTENSIONS.has(ext));
  const cap = isImage ? MAX_IMAGE_UPLOAD_BYTES : maxFileSize;
  return bytes > cap ? `File too large (max ${cap / 1024 / 1024} MB)` : null;
}

/**
 * Whether `err` is S3 saying the key does not exist. Both spellings are
 * checked because the SDK reports a missing key as `NoSuchKey` on
 * `GetObject` and as a bare 404 on some other paths.
 */
function isMissingObject(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404;
}

@Injectable()
export class FileService implements OnModuleInit {
  private s3: S3Client;
  private bucket: string;
  private prefix: string;
  private maxFileSize: number;

  constructor(private config: ConfigService) {
    const endpoint = this.config.get<string>('file.endpoint')!;
    const region = this.config.get<string>('file.region')!;
    const accessKey = this.config.get<string>('file.accessKey')!;
    const secretKey = this.config.get<string>('file.secretKey')!;
    this.bucket = this.config.get<string>('file.bucket')!;
    // Trim surrounding separators so `wafflebase`, `wafflebase/` and
    // `/wafflebase/` all name the same namespace instead of producing keys
    // with an empty segment (`wafflebase//<id>`).
    this.prefix = (this.config.get<string>('file.prefix') ?? '').replace(
      /^\/+|\/+$/g,
      '',
    );
    this.maxFileSize = this.config.get<number>('file.maxFileSizeBytes')!;

    this.s3 = new S3Client({
      endpoint,
      region,
      credentials: { accessKeyId: accessKey, secretAccessKey: secretKey },
      forcePathStyle: true, // Required for MinIO
    });
  }

  /**
   * Prepend the configured storage prefix so a deployment can namespace its
   * objects inside a shared bucket. The prefix is a storage-layout concern:
   * the id persisted in the DB stays bare, and every S3 call re-derives the
   * key through here, so retrieval and deletion stay symmetric with upload.
   *
   * Like the bucket and endpoint it sits beside, the prefix describes where a
   * deployment's objects live and is fixed for that deployment's lifetime:
   * changing it after uploads orphans the objects written under the old one.
   */
  private storageKey(id: string): string {
    return this.prefix ? `${this.prefix}/${id}` : id;
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      try {
        await this.s3.send(new CreateBucketCommand({ Bucket: this.bucket }));
      } catch (err) {
        console.warn(
          `[FileService] Failed to ensure bucket "${this.bucket}":`,
          err instanceof Error ? err.message : err,
        );
      }
    }
  }

  /**
   * Store a blob. Accepts any content — the safety rule lives on the serving
   * side (see document/file-response.util.ts), not here, because an upload-time
   * extension blacklist is defeated by renaming.
   *
   * Both `mimeType` and `originalName` are client-supplied and untrusted.
   * Neither is a security decision: the MIME is stored as data, and the
   * extension only reaches the object key through `safeExtension`.
   */
  async upload(
    file: Buffer,
    mimeType: string,
    originalName: string,
  ): Promise<{ id: string; size: number; mimeType: string }> {
    const tooLarge = uploadSizeError(
      file.length,
      mimeType,
      originalName,
      this.maxFileSize,
    );
    if (tooLarge) throw new BadRequestException(tooLarge);
    const ext = safeExtension(originalName);
    const contentType = mimeType || 'application/octet-stream';
    const id = ext ? `${randomUUID()}.${ext}` : randomUUID();
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.storageKey(id),
        Body: file,
        ContentType: contentType,
      }),
    );
    return { id, size: file.length, mimeType: contentType };
  }

  /**
   * Duplicate a stored blob under a fresh id, returning that id. Used by
   * "Make a copy" so a duplicated pdf/image/file document owns its own object
   * and survives the source document (and its blob) being deleted.
   *
   * Server-side `CopyObject`: the bytes never pass through this process, so a
   * 100 MB blob costs no backend memory. The new id keeps the source's
   * extension, which is what the serving rule in `file-response.util.ts` and
   * `assertFileIdAllowed` key off — a copy must stay the same document type.
   * No size check: these bytes already passed the cap on upload.
   *
   * `CopySource` is `<bucket>/<key>` with each path *segment* URL-encoded and
   * the separators left literal, per the `x-amz-copy-source` contract. Encoding
   * the whole string instead would turn the bucket/key separator (and any
   * separator inside a configured storage prefix) into `%2F` and the reference
   * would not resolve.
   */
  async copy(id: string): Promise<string> {
    const ext = safeExtension(id);
    const newId = ext ? `${randomUUID()}.${ext}` : randomUUID();
    await this.s3.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        Key: this.storageKey(newId),
        CopySource: `${this.bucket}/${this.storageKey(id)}`
          .split('/')
          .map(encodeURIComponent)
          .join('/'),
      }),
    );
    return newId;
  }

  /**
   * Read a stored blob. A key that does not exist is a 404, not the 500 an
   * unhandled S3 `NoSuchKey` becomes: a row can point at a blob that is
   * already gone (a preview replaced by a concurrent upload between reading
   * the row and reading the object), and that is an ordinary outcome, not a
   * server fault to log with a stack trace. Any other failure stays itself.
   */
  async getObject(
    id: string,
  ): Promise<{ body: Uint8Array; contentType: string }> {
    const response = await this.s3
      .send(
        new GetObjectCommand({ Bucket: this.bucket, Key: this.storageKey(id) }),
      )
      .catch((err: unknown) => {
        if (isMissingObject(err)) throw new NotFoundException('File not found');
        throw err;
      });
    const body = response.Body
      ? await (
          response.Body as { transformToByteArray: () => Promise<Uint8Array> }
        ).transformToByteArray()
      : new Uint8Array();
    return {
      body,
      contentType: response.ContentType || 'application/octet-stream',
    };
  }

  /**
   * Open a stored blob, or the one byte range of it a `Range` header asks for,
   * as a stream: a player asks for many ranges of a large file.
   */
  async openObject(
    id: string,
    range?: string,
  ): Promise<{
    body: Readable;
    contentLength?: number;
    contentRange?: string;
  }> {
    // Anything but a single range may be ignored (RFC 9110 14.2).
    const one = range && /^bytes=(\d{1,15}-\d{0,15}|-\d{1,15})$/.test(range);
    const response = await this.s3
      .send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: this.storageKey(id),
          ...(one && { Range: range }),
        }),
      )
      .catch((err: unknown) => {
        if (isMissingObject(err)) throw new NotFoundException('File not found');
        if ((err as { name?: string })?.name === 'InvalidRange') {
          throw new HttpException(
            'Range not satisfiable',
            HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
          );
        }
        throw err;
      });
    return {
      body: (response.Body as Readable | undefined) ?? Readable.from([]),
      contentLength: response.ContentLength,
      contentRange: response.ContentRange,
    };
  }

  async delete(id: string): Promise<void> {
    await this.s3.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: this.storageKey(id),
      }),
    );
  }
}
