import { OAuthPruneService } from './oauth-prune.service';

const DAY = 24 * 60 * 60 * 1000;

/** The delete filters decide what replay detection still sees; pin them. */
describe('OAuthPruneService.prune', () => {
  function harness() {
    const prisma = {
      oAuthAuthorizationRequest: { deleteMany: jest.fn() },
      oAuthAuthorizationCode: { deleteMany: jest.fn() },
      oAuthToken: { deleteMany: jest.fn() },
      oAuthClient: { deleteMany: jest.fn() },
    };
    return { prisma, service: new OAuthPruneService(prisma as never) };
  }

  const now = new Date('2026-12-14T12:00:00.000Z');
  const dayAgo = new Date(now.getTime() - DAY);
  const monthAgo = new Date(now.getTime() - 30 * DAY);

  it('drops pending authorize requests the moment they expire', async () => {
    const { prisma, service } = harness();
    await service.prune(now);
    expect(prisma.oAuthAuthorizationRequest.deleteMany).toHaveBeenCalledWith({
      where: { expiresAt: { lt: now } },
    });
  });

  it('keeps expired codes and tokens a day so a replay still reads as one', async () => {
    const { prisma, service } = harness();
    await service.prune(now);
    expect(prisma.oAuthAuthorizationCode.deleteMany).toHaveBeenCalledWith({
      where: { expiresAt: { lt: dayAgo } },
    });
    // Only expiry decides: a used or revoked refresh token that is still
    // within its lifetime stays, because its reuse revokes the family.
    expect(prisma.oAuthToken.deleteMany).toHaveBeenCalledWith({
      where: { expiresAt: { lt: dayAgo } },
    });
  });

  it('drops only DCR and metadata-document clients with no grant, unused for 30 days', async () => {
    const { prisma, service } = harness();
    await service.prune(now);
    expect(prisma.oAuthClient.deleteMany).toHaveBeenCalledWith({
      where: {
        kind: { in: ['dcr', 'cimd'] },
        grants: { none: {} },
        OR: [
          { lastUsedAt: null, createdAt: { lt: monthAgo } },
          { lastUsedAt: { lt: monthAgo } },
        ],
      },
    });
  });

  it('does not schedule itself under test, and stops on shutdown', () => {
    const { service } = harness();
    const setIntervalSpy = jest.spyOn(global, 'setInterval');
    service.onApplicationBootstrap();
    expect(setIntervalSpy).not.toHaveBeenCalled();
    service.onModuleDestroy();
    setIntervalSpy.mockRestore();
  });
});
