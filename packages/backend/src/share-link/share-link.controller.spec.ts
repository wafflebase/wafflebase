import type { AuthenticatedRequest } from '../auth/auth.types';
import { ShareLinkController } from './share-link.controller';

// Review accounts are refused in ShareLinkService.create, the one place
// every link is minted (share-link.service.spec.ts).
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
});
