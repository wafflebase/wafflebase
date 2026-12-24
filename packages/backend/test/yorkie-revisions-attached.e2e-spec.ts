/**
 * `YorkieService.withRevisions` speaks Yorkie's Connect JSON protocol itself,
 * so only a real server can tell whether the requests are shaped right.
 *
 * Gated like `docs-tree-attached.e2e-spec.ts`; CI's integration job sets it:
 *   RUN_YORKIE_INTEGRATION_TESTS=true \
 *     pnpm --filter @wafflebase/backend test:e2e -- yorkie-revisions-attached
 */
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { Document } from '@yorkie-js/sdk';
import { YorkieService } from 'src/yorkie/yorkie.service';

const describeAttached =
  process.env.RUN_YORKIE_INTEGRATION_TESTS === 'true'
    ? describe
    : describe.skip;

type Root = { text?: string };

describeAttached('YorkieService.withRevisions (attached)', () => {
  const service = new YorkieService({
    get: (key: string): string | undefined => process.env[key],
  } as unknown as ConfigService);
  const id = randomUUID();
  const write = (text: string) =>
    service.withDocument(id, (doc: Document<Root>) =>
      doc.update((root) => {
        root.text = text;
      }),
    );
  const read = () =>
    service.withDocument(id, (doc: Document<Root>) => doc.getRoot().text, {
      syncMode: 'readonly',
    });

  it('creates, lists and restores a revision', async () => {
    await write('good');
    const created = await service.withRevisions(id, (r) =>
      r.createRevision('golden', 'a note'),
    );
    expect(created).toMatchObject({ label: 'golden', description: 'a note' });
    expect(Number.isNaN(Date.parse(created.createdAt))).toBe(false);

    await write('graffiti');
    const listed = await service.withRevisions(id, (r) =>
      r.listRevisions({ pageSize: 10, offset: 0 }),
    );
    expect(listed).toEqual([created]);

    await service.withRevisions(id, (r) => r.restoreRevision(created.id));
    expect(await read()).toBe('good');
  });

  it('answers an unknown revision id with a Connect code', async () => {
    await write('good');
    await expect(
      service.withRevisions(id, (r) =>
        r.restoreRevision('000000000000000000000000'),
      ),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});
