import { BadRequestException, ValidationPipe } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { ShareLinkController } from './share-link.controller';
import { RevokeShareLinksDto } from './share-link.dto';

// Review accounts are refused in ShareLinkService.create, the one place
// every link is minted (share-link.service.spec.ts).
describe('ShareLinkController.create', () => {
  function harness() {
    const shareLinkService = {
      create: jest.fn().mockResolvedValue({ id: 'link-1' }),
    };
    return {
      shareLinkService,
      controller: new ShareLinkController(
        shareLinkService as never,
        {} as never,
      ),
    };
  }

  it('mints a link for an ordinary user', async () => {
    const { controller, shareLinkService } = harness();
    const req = { user: { id: '7' } } as unknown as AuthenticatedRequest;
    await controller.create('doc-1', req, { role: 'viewer', expiration: null });
    expect(shareLinkService.create).toHaveBeenCalledWith(
      'doc-1',
      'viewer',
      7,
      null,
    );
  });
});

/** Runs the global ValidationPipe's settings over a bulk-revoke body. */
async function validateRevokeBody(body: unknown): Promise<unknown> {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: { enableImplicitConversion: false },
  });
  return pipe.transform(body, { type: 'body', metatype: RevokeShareLinksDto });
}

describe('ShareLinkController.revokeInWorkspace', () => {
  function harness() {
    const shareLinkService = {
      revokeInWorkspace: jest.fn().mockResolvedValue({ revoked: 2 }),
    };
    const workspaceService = {
      resolveId: jest.fn().mockResolvedValue('ws-uuid'),
    };
    return {
      shareLinkService,
      workspaceService,
      controller: new ShareLinkController(
        shareLinkService as never,
        workspaceService as never,
      ),
    };
  }

  it('resolves a slug and forwards the ids and caller', async () => {
    const { controller, shareLinkService, workspaceService } = harness();
    const req = { user: { id: '7' } } as unknown as AuthenticatedRequest;
    await expect(
      controller.revokeInWorkspace('acme', req, { ids: ['a', 'b'] }),
    ).resolves.toEqual({ revoked: 2 });
    expect(workspaceService.resolveId).toHaveBeenCalledWith('acme');
    expect(shareLinkService.revokeInWorkspace).toHaveBeenCalledWith(
      'ws-uuid',
      ['a', 'b'],
      7,
    );
  });

  it('accepts 1 to 100 unique non-empty ids', async () => {
    await expect(validateRevokeBody({ ids: ['a'] })).resolves.toEqual({
      ids: ['a'],
    });
    const hundred = Array.from({ length: 100 }, (_, i) => `id-${i}`);
    await expect(validateRevokeBody({ ids: hundred })).resolves.toEqual({
      ids: hundred,
    });
  });

  it.each([
    ['a missing body', undefined],
    ['missing ids', {}],
    ['a non-array', { ids: 'a' }],
    ['an empty list', { ids: [] }],
    ['more than 100', { ids: Array.from({ length: 101 }, (_, i) => `${i}`) }],
    ['a non-string', { ids: ['a', 1] }],
    ['an empty string', { ids: ['a', ''] }],
    ['an over-long id', { ids: ['a'.repeat(65)] }],
    ['duplicates', { ids: ['a', 'a'] }],
    ['an unknown field', { ids: ['a'], all: true }],
  ])('rejects %s with 400', async (_label, body) => {
    await expect(validateRevokeBody(body)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
