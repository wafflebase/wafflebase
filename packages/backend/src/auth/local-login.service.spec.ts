import { hashPassword } from './password-hash';
import { LocalLoginService } from './local-login.service';
import type { PrismaService } from 'src/database/prisma.service';
import type { SampleSeedService } from 'src/sample/sample-seed.service';
import type { UserService } from 'src/user/user.service';

const PASSWORD = 'correct-horse-battery';

describe('LocalLoginService', () => {
  const saved = { ...process.env };
  const prisma = {
    localCredential: { findUnique: jest.fn() },
    workspaceInvite: { findUnique: jest.fn() },
    workspaceMember: { findFirst: jest.fn() },
  };
  const userService = {
    users: jest.fn(),
    createUserWithWorkspace: jest.fn(),
  };
  const samples = { seedWelcome: jest.fn() };
  const service = new LocalLoginService(
    prisma as unknown as PrismaService,
    userService as unknown as UserService,
    samples as unknown as SampleSeedService,
  );
  const localUser = {
    id: 5,
    kind: 'human',
    authProvider: 'local',
    username: 'Ada',
    email: 'ada@example.com',
  };

  /** What the service asked to be created, read without `any`. */
  function created() {
    const calls = userService.createUserWithWorkspace.mock.calls as [
      {
        email: string;
        username: string;
        authProvider: string;
        emailVerifiedAt: Date | null;
        localCredential: { create: { passwordHash: string } };
      },
    ][];
    return calls[0][0];
  }

  beforeEach(() => {
    jest.resetAllMocks();
    process.env.LOCAL_LOGIN_ENABLED = 'true';
    delete process.env.LOCAL_ADMIN_EMAIL;
    delete process.env.LOCAL_ADMIN_PASSWORD;
    userService.users.mockResolvedValue([]);
    userService.createUserWithWorkspace.mockResolvedValue(localUser);
  });

  afterEach(() => {
    process.env = { ...saved };
  });

  it('retries the administrator sample until the server is reachable', async () => {
    jest.useFakeTimers();
    try {
      process.env.LOCAL_ADMIN_EMAIL = 'ada@example.com';
      process.env.LOCAL_ADMIN_PASSWORD = PASSWORD;
      prisma.workspaceMember.findFirst.mockResolvedValue({ workspaceId: 'w1' });
      samples.seedWelcome
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);
      // The boot does not wait for it.
      await service.onApplicationBootstrap();
      expect(samples.seedWelcome).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(60_000);
      expect(samples.seedWelcome.mock.calls).toEqual([['w1'], ['w1']]);
    } finally {
      jest.useRealTimers();
    }
  });

  describe('verify', () => {
    beforeEach(async () => {
      prisma.localCredential.findUnique.mockResolvedValue({
        passwordHash: await hashPassword(PASSWORD),
      });
      userService.users.mockResolvedValue([localUser]);
    });

    it('returns the user for the right password, whatever the case', async () => {
      await expect(service.verify(' ADA@example.com', PASSWORD)).resolves.toBe(
        localUser,
      );
    });

    it('refuses a wrong password and a non-string one', async () => {
      await expect(
        service.verify('ada@example.com', 'wrong-password'),
      ).resolves.toBeNull();
      await expect(
        service.verify('ada@example.com', { $ne: '' }),
      ).resolves.toBeNull();
    });

    it('refuses an unknown address', async () => {
      userService.users.mockResolvedValue([]);
      await expect(
        service.verify('nobody@example.com', PASSWORD),
      ).resolves.toBeNull();
    });

    it('never signs into an account another provider owns', async () => {
      userService.users.mockResolvedValue([
        { ...localUser, authProvider: 'github' },
      ]);
      await expect(
        service.verify('ada@example.com', PASSWORD),
      ).resolves.toBeNull();
    });
  });

  describe('signUp', () => {
    const input = {
      inviteToken: 'tok',
      name: ' Ada ',
      email: 'Ada@Example.com',
      password: PASSWORD,
    };

    beforeEach(() => {
      prisma.workspaceInvite.findUnique.mockResolvedValue({
        expiresAt: null,
        creator: { disabledAt: null },
      });
    });

    it('creates an unverified local user holding only a hash', async () => {
      await expect(service.signUp(input)).resolves.toEqual({ user: localUser });
      expect(created()).toMatchObject({
        authProvider: 'local',
        username: 'Ada',
        email: 'ada@example.com',
        // Nobody proved the address, so no OAuth sign-in may merge into it.
        emailVerifiedAt: null,
      });
      expect(created().localCredential.create.passwordHash).toMatch(
        /^scrypt\$/,
      );
    });

    it.each([
      ['an unknown invite', null],
      ['an expired invite', { expiresAt: new Date(0) }],
    ])('refuses %s', async (_label, invite) => {
      prisma.workspaceInvite.findUnique.mockResolvedValue(invite);
      await expect(service.signUp(input)).resolves.toEqual({
        error: 'local_invite_invalid',
      });
      expect(userService.createUserWithWorkspace).not.toHaveBeenCalled();
    });

    it('refuses a missing invite without asking the database', async () => {
      await expect(
        service.signUp({ ...input, inviteToken: undefined }),
      ).resolves.toEqual({ error: 'local_invite_invalid' });
      expect(prisma.workspaceInvite.findUnique).not.toHaveBeenCalled();
    });

    it.each([
      ['a short password', { password: 'short' }],
      ['no name', { name: '  ' }],
      ['a malformed address', { email: 'ada' }],
    ])('refuses %s', async (_label, patch) => {
      await expect(service.signUp({ ...input, ...patch })).resolves.toEqual({
        error: 'local_signup_invalid',
      });
    });

    it('refuses an address that already has an account', async () => {
      userService.users.mockResolvedValue([localUser]);
      await expect(service.signUp(input)).resolves.toEqual({
        error: 'local_email_taken',
      });
    });

    it('reports a lost race on the address the same way', async () => {
      userService.createUserWithWorkspace.mockRejectedValue({
        code: 'P2002',
        meta: { target: ['email'] },
      });
      await expect(service.signUp(input)).resolves.toEqual({
        error: 'local_email_taken',
      });
    });
  });

  describe('administrator', () => {
    beforeEach(() => {
      process.env.LOCAL_ADMIN_EMAIL = 'Admin@Example.com';
      process.env.LOCAL_ADMIN_PASSWORD = PASSWORD;
    });

    it('is created at boot when nobody holds the address', async () => {
      await service.onApplicationBootstrap();
      expect(created()).toMatchObject({
        authProvider: 'local',
        username: 'admin',
        email: 'admin@example.com',
      });
    });

    it('is left alone once it exists', async () => {
      userService.users.mockResolvedValue([localUser]);
      await service.onApplicationBootstrap();
      expect(userService.createUserWithWorkspace).not.toHaveBeenCalled();
    });

    it('is not created while local sign-in is off', async () => {
      delete process.env.LOCAL_LOGIN_ENABLED;
      await service.onApplicationBootstrap();
      expect(userService.createUserWithWorkspace).not.toHaveBeenCalled();
    });

    it('stops the boot on a password too short to use', async () => {
      process.env.LOCAL_ADMIN_PASSWORD = 'admin';
      await expect(service.onApplicationBootstrap()).rejects.toThrow(
        /LOCAL_ADMIN_PASSWORD/,
      );
    });

    it('tolerates another replica creating it first', async () => {
      userService.createUserWithWorkspace.mockRejectedValue({
        code: 'P2002',
        meta: { target: ['email'] },
      });
      await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
    });
  });
});
