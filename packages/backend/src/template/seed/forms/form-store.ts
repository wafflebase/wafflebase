import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { fileConfig } from '../../../file/file.config';

/** The objects of the form catalogue, by key. */
export interface FormStore {
  /** `null` when there is no such object. */
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, bytes: Uint8Array): Promise<void>;
  /** Every key under `prefix`, sorted. */
  list(prefix: string): Promise<string[]>;
}

/**
 * The bucket and prefix uploaded files use (`FILE_STORAGE_*`), so a deployment
 * has nothing more to set. No HTTP route can reach these keys: every route
 * takes a UUID.
 *
 * Not `FileService`: it stores blobs under ids it makes up, and the authoring
 * commands run without Nest.
 */
export function createFormStore(
  config: ReturnType<typeof fileConfig>,
): FormStore {
  const s3 = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    credentials: {
      accessKeyId: config.accessKey,
      secretAccessKey: config.secretKey,
    },
    forcePathStyle: true,
  });
  const base = config.prefix.replace(/^\/+|\/+$/g, '');
  const root = base ? `${base}/` : '';
  const Bucket = config.bucket;

  // A refused connection has an empty message, and the others name no bucket.
  const failed = (err: unknown): never => {
    const { name, code, message } = err as Error & { code?: string };
    throw new Error(
      `Object storage (${config.endpoint}, bucket ${Bucket}): ` +
        [code ?? name, message].filter(Boolean).join(': '),
      { cause: err },
    );
  };

  return {
    async get(key) {
      try {
        const { Body } = await s3.send(
          new GetObjectCommand({ Bucket, Key: root + key }),
        );
        return (await Body?.transformToByteArray()) ?? null;
      } catch (err) {
        if ((err as { name?: string }).name === 'NoSuchKey') return null;
        return failed(err);
      }
    },
    async put(key, bytes) {
      await s3
        .send(
          new PutObjectCommand({
            Bucket,
            Key: root + key,
            Body: bytes,
            ContentType: 'application/json',
          }),
        )
        .catch(failed);
    },
    async list(prefix) {
      const keys: string[] = [];
      let ContinuationToken: string | undefined;
      do {
        const page = await s3
          .send(
            new ListObjectsV2Command({
              Bucket,
              Prefix: root + prefix,
              ContinuationToken,
            }),
          )
          .catch(failed);
        for (const { Key } of page.Contents ?? []) {
          if (Key) keys.push(Key.slice(root.length));
        }
        ContinuationToken = page.NextContinuationToken;
      } while (ContinuationToken);
      return keys.sort();
    },
  };
}
