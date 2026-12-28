import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { PrismaService } from 'src/database/prisma.service';
import { SampleSeedService } from 'src/sample/sample-seed.service';
import {
  isLiveInvite,
  type SignUpAdmission,
  SignUpRestrictedError,
} from 'src/user/sign-up-policy';
import { UserService } from 'src/user/user.service';
import {
  hashPassword,
  MAX_PASSWORD_LENGTH,
  verifyPassword,
} from './password-hash';

/** The `authProvider` of an account that signs in with its own password. */
export const LOCAL_AUTH_PROVIDER = 'local';

/** The login page's form mirrors this as `minLength`. */
export const MIN_PASSWORD_LENGTH = 10;

const MAX_NAME_LENGTH = 100;

/** Together, two minutes for the backend to become reachable. */
const SAMPLE_ATTEMPTS = 24;
const SAMPLE_RETRY_DELAY_MS = 5000;
const EMAIL = /^[^\s@]+@[^\s@]+$/;

/** `?error=` codes the login page explains (`login-form.tsx`). */
export type LocalSignUpError =
  | 'local_invite_invalid'
  | 'local_signup_invalid'
  | 'local_email_taken';

export type LocalSignUpResult = { user: User } | { error: LocalSignUpError };

/**
 * Whether email and password accounts are on (`LOCAL_LOGIN_ENABLED=true`).
 * Off by default: a deployment that signs people in through a provider should
 * not grow a password form unasked.
 */
export function localLoginEnabled(): boolean {
  return (
    (process.env.LOCAL_LOGIN_ENABLED ?? '').trim().toLowerCase() === 'true'
  );
}

function normalizeEmail(email: unknown): string | null {
  if (typeof email !== 'string') return null;
  const normalized = email.trim().toLowerCase();
  return EMAIL.test(normalized) && normalized.length <= 254 ? normalized : null;
}

function isUsablePassword(password: unknown): password is string {
  return (
    typeof password === 'string' &&
    password.length >= MIN_PASSWORD_LENGTH &&
    password.length <= MAX_PASSWORD_LENGTH
  );
}

/** A concurrent request created the account between the check and the insert. */
function isEmailConflict(error: unknown): boolean {
  const { code, meta } = (error ?? {}) as {
    code?: unknown;
    meta?: { target?: unknown };
  };
  return code === 'P2002' && String(meta?.target).includes('email');
}

/**
 * Accounts with their own password, for an install with no OAuth app
 * (`docs/design/self-hosting.md` § Sign-in without OAuth). They come from
 * exactly two places: the administrator the operator configures, and people
 * holding a workspace invite link. There is no open registration.
 */
@Injectable()
export class LocalLoginService implements OnApplicationBootstrap {
  private readonly logger = new Logger(LocalLoginService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly userService: UserService,
    private readonly samples: SampleSeedService,
  ) {}

  /**
   * Create the administrator named by `LOCAL_ADMIN_EMAIL` when nobody holds
   * that address. An existing account is never touched, so a changed
   * `LOCAL_ADMIN_PASSWORD` is not a reset (`reset-local-password.ts` is).
   *
   * A password too short to use stops the boot: started anyway, the install
   * would come up healthy with no way in.
   */
  async onApplicationBootstrap(): Promise<void> {
    if (!localLoginEnabled()) return;
    const configured = (process.env.LOCAL_ADMIN_EMAIL ?? '').trim();
    if (!configured) return;
    const email = normalizeEmail(configured);
    if (!email) throw new Error('LOCAL_ADMIN_EMAIL is not an email address');
    if (await this.findByEmail(email)) return;

    const password = process.env.LOCAL_ADMIN_PASSWORD;
    if (!isUsablePassword(password)) {
      throw new Error(
        `LOCAL_ADMIN_PASSWORD must be ${MIN_PASSWORD_LENGTH} to ` +
          `${MAX_PASSWORD_LENGTH} characters`,
      );
    }
    try {
      const admin = await this.createUser(
        email,
        email.slice(0, email.indexOf('@')),
        password,
        { operatorConfigured: true },
      );
      void this.seedSampleOnceReachable(admin.id);
      this.logger.log('created the administrator from LOCAL_ADMIN_EMAIL');
    } catch (error) {
      // Another replica booting at the same time won.
      if (!isEmailConflict(error)) throw error;
    }
  }

  /**
   * Give the administrator the welcome sample every new account gets. Writing
   * it needs Yorkie, whose auth webhook calls back into this server, and this
   * account is made before the server listens: the seed that came with it
   * could not succeed.
   */
  private async seedSampleOnceReachable(userId: number): Promise<void> {
    try {
      const membership = await this.prisma.workspaceMember.findFirst({
        where: { userId },
        select: { workspaceId: true },
      });
      if (!membership) return;
      for (let attempt = 0; attempt < SAMPLE_ATTEMPTS; attempt++) {
        await new Promise((resolve) =>
          setTimeout(resolve, SAMPLE_RETRY_DELAY_MS).unref(),
        );
        if (await this.samples.seedWelcome(membership.workspaceId)) return;
      }
    } catch (error) {
      this.logger.warn(`welcome sample retry stopped: ${String(error)}`);
    }
  }

  /**
   * The local account this pair signs in as, or `null`. The caller gives one
   * answer for every `null`, and each costs the same one scrypt.
   */
  async verify(email: unknown, password: unknown): Promise<User | null> {
    if (typeof password !== 'string' || password.length > MAX_PASSWORD_LENGTH) {
      return null;
    }
    const address = normalizeEmail(email);
    // An address can also be, in another case, an OAuth account's.
    const found = address
      ? await this.findByEmail(address, { authProvider: LOCAL_AUTH_PROVIDER })
      : null;
    const user = found?.authProvider === LOCAL_AUTH_PROVIDER ? found : null;
    const credential = user
      ? await this.prisma.localCredential.findUnique({
          where: { userId: user.id },
        })
      : null;
    const matches = await verifyPassword(
      password,
      credential?.passwordHash ?? null,
    );
    return matches ? user : null;
  }

  /**
   * Create an account for somebody holding a live invite link. It does not
   * join the workspace: the browser goes on to `/invite/<token>`, where
   * joining is a click, as it is after every other sign-in.
   */
  async signUp(input: {
    inviteToken: unknown;
    name: unknown;
    email: unknown;
    password: unknown;
  }): Promise<LocalSignUpResult> {
    if (!(await isLiveInvite(this.prisma, input.inviteToken))) {
      return { error: 'local_invite_invalid' };
    }
    const email = normalizeEmail(input.email);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (
      !email ||
      !name ||
      name.length > MAX_NAME_LENGTH ||
      !isUsablePassword(input.password)
    ) {
      return { error: 'local_signup_invalid' };
    }
    if (await this.findByEmail(email)) return { error: 'local_email_taken' };
    try {
      return {
        user: await this.createUser(email, name, input.password, {
          inviteToken: input.inviteToken as string,
        }),
      };
    } catch (error) {
      if (isEmailConflict(error)) return { error: 'local_email_taken' };
      // The invite ended since it was checked above.
      if (error instanceof SignUpRestrictedError) {
        return { error: 'local_invite_invalid' };
      }
      throw error;
    }
  }

  /** Case-insensitive: an address stored as `Ada@x` is also `ada@x`'s. */
  private async findByEmail(
    email: string,
    also: Prisma.UserWhereInput = {},
  ): Promise<User | null> {
    const [user] = await this.userService.users({
      where: { ...also, email: { equals: email, mode: 'insensitive' } },
      take: 1,
    });
    return user ?? null;
  }

  private async createUser(
    email: string,
    username: string,
    password: string,
    admission: SignUpAdmission,
  ): Promise<User> {
    return this.userService.createUserWithWorkspace(
      {
        authProvider: LOCAL_AUTH_PROVIDER,
        username,
        email,
        // Nobody proved the address, so no OAuth sign-in may merge into the
        // account (`UserService.findOrCreateUser`).
        emailVerifiedAt: null,
        localCredential: {
          create: { passwordHash: await hashPassword(password) },
        },
      },
      admission,
    );
  }
}
