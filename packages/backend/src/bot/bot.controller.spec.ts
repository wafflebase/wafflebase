import { ForbiddenException } from '@nestjs/common';
import { BotController, BotPairingController } from './bot.controller';
import type { AuthenticatedRequest } from '../auth/auth.types';

const REQ = { user: { id: '7' } } as unknown as AuthenticatedRequest;

function harness() {
  const botService = {
    list: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockResolvedValue({ id: 50 }),
    remove: jest.fn().mockResolvedValue(undefined),
    createPairingCode: jest
      .fn()
      .mockResolvedValue({ code: 'ABCD-EFGH', expiresAt: 'later' }),
    disconnectHost: jest.fn().mockResolvedValue(undefined),
    pair: jest.fn().mockResolvedValue({ botId: 50 }),
  };
  return {
    botService,
    controller: new BotController(botService as never),
    pairing: new BotPairingController(botService as never),
  };
}

describe('BotController', () => {
  it('passes the caller as a number and the workspace as given', async () => {
    const { controller, botService } = harness();

    await controller.list('team', REQ);
    await controller.create('team', REQ, { name: 'deck-bot' });
    await controller.remove('team', 50, REQ);
    await controller.createPairingCode('team', 50, REQ);
    await controller.disconnectHost('team', 50, 'key-7', REQ);

    expect(botService.list).toHaveBeenCalledWith('team', 7);
    expect(botService.create).toHaveBeenCalledWith('team', 7, 'deck-bot');
    expect(botService.remove).toHaveBeenCalledWith('team', 7, 50);
    expect(botService.createPairingCode).toHaveBeenCalledWith('team', 7, 50);
    expect(botService.disconnectHost).toHaveBeenCalledWith(
      'team',
      7,
      50,
      'key-7',
    );
  });
});

// A bot's key is minted under the bot's own id, so the review-expiry check
// on API keys would never reach the review account that created the bot.
// Review accounts therefore cannot create bots or pairing codes at all.
describe('BotController review accounts', () => {
  const REVIEW = {
    user: { id: '7', authProvider: 'review' },
  } as unknown as AuthenticatedRequest;

  it('refuses to create a bot or a pairing code', async () => {
    const { controller, botService } = harness();
    await expect(
      controller.create('team', REVIEW, { name: 'deck-bot' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      controller.createPairingCode('team', 50, REVIEW),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(botService.create).not.toHaveBeenCalled();
    expect(botService.createPairingCode).not.toHaveBeenCalled();
  });
});

describe('BotPairingController', () => {
  it('exchanges the code for the host', async () => {
    const { pairing, botService } = harness();

    await expect(
      pairing.pair({ code: 'ABCD-EFGH', hostName: 'MacBook' }),
    ).resolves.toEqual({ botId: 50 });
    expect(botService.pair).toHaveBeenCalledWith('ABCD-EFGH', 'MacBook');
  });
});
