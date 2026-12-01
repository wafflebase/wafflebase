import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { UserService } from '../user/user.service';
import { JwtStrategy } from './jwt.strategy';

function makeStrategy(account: { kind: string } | null = { kind: 'person' }) {
  const users = {
    user: jest.fn().mockResolvedValue(account),
  } as unknown as UserService;
  const config = {
    get: jest.fn((k: string) => (k === 'JWT_SECRET' ? 'secret' : undefined)),
  } as unknown as ConfigService;
  return new JwtStrategy(config, users);
}

describe('JwtStrategy.validate', () => {
  const base = {
    sub: 1,
    username: 'alice',
    email: 'alice@example.com',
    photo: null,
  };

  it('accepts an access token', async () => {
    const user = await makeStrategy().validate({
      ...base,
      tokenType: 'access',
    });
    expect(user).toEqual({
      id: 1,
      username: 'alice',
      email: 'alice@example.com',
      photo: null,
    });
  });

  it('rejects a refresh token replayed as a Bearer session', async () => {
    await expect(
      makeStrategy().validate({ ...base, tokenType: 'refresh' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a client-readable Yorkie token replayed as a session', async () => {
    await expect(
      makeStrategy().validate({ typ: 'yorkie', sub: 1 }),
    ).rejects.toThrow(UnauthorizedException);
  });

  // `DELETE /users/me` revokes sessions through this check: the JWT itself
  // stays valid until it expires.
  it('rejects an access token whose account was deleted', async () => {
    await expect(
      makeStrategy(null).validate({ ...base, tokenType: 'access' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects an access token naming a bot', async () => {
    await expect(
      makeStrategy({ kind: 'bot' }).validate({ ...base, tokenType: 'access' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a token with no token type', async () => {
    await expect(makeStrategy().validate(base)).rejects.toThrow(
      UnauthorizedException,
    );
  });
});
