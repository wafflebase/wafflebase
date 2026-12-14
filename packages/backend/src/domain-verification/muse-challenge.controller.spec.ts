import { NotFoundException } from '@nestjs/common';
import { MuseChallengeController } from './muse-challenge.controller';

const TOKEN =
  '58aebb98c4b5337c235727e8b88d0fee6e8bcbcc3df0cd75ad747d0473f6b36d';

describe('MuseChallengeController', () => {
  const env = process.env.MUSE_DOMAIN_CHALLENGES;
  afterEach(() => {
    if (env === undefined) delete process.env.MUSE_DOMAIN_CHALLENGES;
    else process.env.MUSE_DOMAIN_CHALLENGES = env;
  });

  it('serves exactly `muse-challenge=<token>` for a configured token', () => {
    process.env.MUSE_DOMAIN_CHALLENGES = ` other , ${TOKEN} `;
    expect(new MuseChallengeController().challenge(TOKEN)).toBe(
      `muse-challenge=${TOKEN}`,
    );
  });

  // Serving any token would let anyone prove they control api.wafflebase.io
  // for their own Muse connector, so only configured tokens answer.
  it('404s a token that is not configured', () => {
    process.env.MUSE_DOMAIN_CHALLENGES = TOKEN;
    expect(() => new MuseChallengeController().challenge('f00d')).toThrow(
      NotFoundException,
    );
  });

  it('404s everything when nothing is configured', () => {
    delete process.env.MUSE_DOMAIN_CHALLENGES;
    expect(() => new MuseChallengeController().challenge(TOKEN)).toThrow(
      NotFoundException,
    );
    process.env.MUSE_DOMAIN_CHALLENGES = '';
    expect(() => new MuseChallengeController().challenge('')).toThrow(
      NotFoundException,
    );
  });
});
