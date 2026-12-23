// @vitest-environment dom-free
import { describe, expect, it } from 'vitest';

import type { DroppedFolder } from '@/app/documents/dropped-tree';
import {
  uploadFolderTree,
  type UploadFolderTreeDeps,
} from '@/app/documents/upload-folder-tree';

function file(name: string): File {
  return new File(['x'], name);
}

function folder(
  name: string,
  files: File[] = [],
  folders: DroppedFolder[] = [],
): DroppedFolder {
  return { name, files, folders };
}

type CreateCall = { name: string; parentId: string | null };
type EnqueueCall = {
  names: string[];
  workspaceId: string;
  folderId: string | null;
};

/** Fake deps that resolve each folder to `id:<name>`, failing names in `fail`. */
function fakeDeps(fail: string[] = []) {
  const creates: CreateCall[] = [];
  const enqueues: EnqueueCall[] = [];
  const deps: UploadFolderTreeDeps = {
    createFolder: async (_ws, payload) => {
      creates.push(payload);
      if (fail.includes(payload.name)) throw new Error('boom');
      return { id: `id:${payload.name}` };
    },
    enqueue: (files, workspaceId, folderId) => {
      enqueues.push({ names: files.map((f) => f.name), workspaceId, folderId });
    },
  };
  return { deps, creates, enqueues };
}

describe('uploadFolderTree', () => {
  it('creates parents before children with the right parent ids', async () => {
    const { deps, creates } = fakeDeps();
    await uploadFolderTree(
      [folder('Q4', [], [folder('raw', [], [folder('deep')]), folder('out')])],
      'ws',
      'root',
      deps,
    );

    expect(creates).toContainEqual({ name: 'Q4', parentId: 'root' });
    expect(creates).toContainEqual({ name: 'raw', parentId: 'id:Q4' });
    expect(creates).toContainEqual({ name: 'out', parentId: 'id:Q4' });
    expect(creates).toContainEqual({ name: 'deep', parentId: 'id:raw' });
    const order = creates.map((c) => c.name);
    expect(order.indexOf('Q4')).toBeLessThan(order.indexOf('raw'));
    expect(order.indexOf('raw')).toBeLessThan(order.indexOf('deep'));
  });

  it("enqueues each folder's files once with that folder's id", async () => {
    const { deps, enqueues } = fakeDeps();
    await uploadFolderTree(
      [folder('A', [file('a1'), file('a2')], [folder('B', [file('b1')])])],
      'ws',
      null,
      deps,
    );

    expect(enqueues).toHaveLength(2);
    expect(enqueues).toContainEqual({
      names: ['a1', 'a2'],
      workspaceId: 'ws',
      folderId: 'id:A',
    });
    expect(enqueues).toContainEqual({
      names: ['b1'],
      workspaceId: 'ws',
      folderId: 'id:B',
    });
  });

  it('creates empty folders without an enqueue call', async () => {
    const { deps, creates, enqueues } = fakeDeps();
    const result = await uploadFolderTree([folder('empty')], 'ws', null, deps);

    expect(creates).toEqual([{ name: 'empty', parentId: null }]);
    expect(enqueues).toEqual([]);
    expect(result).toEqual({
      foldersCreated: 1,
      filesEnqueued: 0,
      failedFolders: [],
      skippedFiles: 0,
    });
  });

  it("skips a failed folder's subtree, counts its files, and carries on", async () => {
    const { deps, creates, enqueues } = fakeDeps(['raw']);
    const result = await uploadFolderTree(
      [
        folder(
          'Q4',
          [file('q')],
          [
            folder(
              'raw',
              [file('r1'), file('r2')],
              [folder('deep', [file('d')])],
            ),
            folder('out', [file('o')]),
          ],
        ),
        folder('Other', [file('x')]),
      ],
      'ws',
      null,
      deps,
    );

    expect(creates.map((c) => c.name)).not.toContain('deep');
    expect(enqueues.map((e) => e.folderId).sort()).toEqual([
      'id:Other',
      'id:Q4',
      'id:out',
    ]);
    expect(result).toEqual({
      foldersCreated: 3,
      filesEnqueued: 3,
      failedFolders: ['Q4/raw'],
      skippedFiles: 3,
    });
  });

  it('never throws when every top-level folder fails', async () => {
    const { deps } = fakeDeps(['A', 'B']);
    const result = await uploadFolderTree(
      [folder('A', [file('a')]), folder('B')],
      'ws',
      null,
      deps,
    );
    expect(result.failedFolders.sort()).toEqual(['A', 'B']);
    expect(result.skippedFiles).toBe(1);
    expect(result.foldersCreated).toBe(0);
  });

  it('keeps at most 4 createFolder calls in flight', async () => {
    let inFlight = 0;
    let peak = 0;
    const pending: Array<() => void> = [];
    const deps: UploadFolderTreeDeps = {
      createFolder: (_ws, payload) => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        return new Promise((resolve) => {
          pending.push(() => {
            inFlight--;
            resolve({ id: `id:${payload.name}` });
          });
        });
      },
      enqueue: () => {},
    };

    const wide = Array.from({ length: 6 }, (_, i) =>
      folder(`top${i}`, [], [folder(`child${i}a`), folder(`child${i}b`)]),
    );
    const done = uploadFolderTree(wide, 'ws', null, deps);

    const flush = () => new Promise((r) => setTimeout(r, 0));
    let resolved = 0;
    await flush();
    while (pending.length > 0) {
      expect(inFlight).toBeLessThanOrEqual(4);
      pending.shift()!();
      resolved++;
      await flush();
    }

    const result = await done;
    expect(peak).toBe(4);
    expect(resolved).toBe(18);
    expect(result.foldersCreated).toBe(18);
  });

  it('retries a rate-limited create, honouring Retry-After', async () => {
    const waits: number[] = [];
    let calls = 0;
    const enqueued: (string | null)[] = [];
    const result = await uploadFolderTree(
      [folder('Q4', [file('a.csv')])],
      'ws',
      null,
      {
        createFolder: async () => {
          calls++;
          if (calls === 1)
            throw Object.assign(new Error('slow down'), {
              status: 429,
              retryAfterMs: 2500,
            });
          if (calls === 2)
            throw Object.assign(new Error('slow down'), { status: 429 });
          return { id: 'id:Q4' };
        },
        enqueue: (_files, _ws, folderId) => enqueued.push(folderId),
        sleep: async (ms) => {
          waits.push(ms);
        },
      },
    );
    expect(waits).toEqual([2500, 2000]);
    expect(enqueued).toEqual(['id:Q4']);
    expect(result).toEqual({
      foldersCreated: 1,
      filesEnqueued: 1,
      failedFolders: [],
      skippedFiles: 0,
    });
  });

  it('gives up on a folder after the retry budget', async () => {
    let calls = 0;
    const result = await uploadFolderTree(
      [folder('Q4', [file('a.csv')])],
      'ws',
      null,
      {
        createFolder: async () => {
          calls++;
          throw Object.assign(new Error('slow down'), { status: 429 });
        },
        enqueue: () => {},
        sleep: async () => {},
      },
    );
    expect(calls).toBe(7);
    expect(result.failedFolders).toEqual(['Q4']);
    expect(result.skippedFiles).toBe(1);
  });
});
