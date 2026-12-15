import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { ShareLinkController } from './share-link.controller';

// A share link outlives its creator's sign-in, and a review account is
// temporary (auth/review-login.ts), so review accounts cannot mint links.
describe('ShareLinkController.create', () => {
  function harness() {
    const shareLinkService = {
      create: jest.fn().mockResolvedValue({ id: 'link-1' }),
    };
    return {
      shareLinkService,
      controller: new ShareLinkController(shareLinkService as never),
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

  it('refuses a review account', async () => {
    const { controller, shareLinkService } = harness();
    const req = {
      user: { id: '7', authProvider: 'review' },
    } as unknown as AuthenticatedRequest;
    await expect(
      controller.create('doc-1', req, { role: 'viewer', expiration: null }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(shareLinkService.create).not.toHaveBeenCalled();
  });
});
