import { Prisma } from '@prisma/client';
import { documentBlobIds, lockWorkspaceBlobIds } from './document-blobs';

const BLOB = '11111111-1111-1111-1111-111111111111';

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

describe('lockWorkspaceBlobIds', () => {
  it('reads the blobs of the workspaces’ documents with the rows locked', async () => {
    let query: Prisma.Sql | undefined;
    const tx = {
      $queryRaw: jest.fn(
        (strings: TemplateStringsArray, ...values: unknown[]) => {
          query = Prisma.sql(strings, ...values);
          return Promise.resolve([
            {
              fileId: `${BLOB}.pdf`,
              thumbnailSmId: `${BLOB}.webp`,
              thumbnailLgId: null,
            },
            { fileId: null, thumbnailSmId: null, thumbnailLgId: `${BLOB}.png` },
          ]);
        },
      ),
    } as unknown as Prisma.TransactionClient;

    await expect(lockWorkspaceBlobIds(tx, ['ws-a', 'ws-b'])).resolves.toEqual([
      `${BLOB}.pdf`,
      `${BLOB}.webp`,
      `${BLOB}.png`,
    ]);
    expect(query!.sql.replace(/\s+/g, ' ').trim()).toBe(
      'SELECT "fileId", "thumbnailSmId", "thumbnailLgId" FROM "Document" ' +
        'WHERE "workspaceId" IN (?,?) FOR UPDATE',
    );
    expect(query!.values).toEqual(['ws-a', 'ws-b']);
  });

  it('reads nothing for no workspaces', async () => {
    const tx = { $queryRaw: jest.fn() } as unknown as Prisma.TransactionClient;
    await expect(lockWorkspaceBlobIds(tx, [])).resolves.toEqual([]);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
});
