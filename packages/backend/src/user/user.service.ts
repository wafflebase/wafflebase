import { Injectable, Logger } from '@nestjs/common';
import { User, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AuditService } from 'src/audit/audit.service';
import { announceMembershipRaw } from 'src/chat/chat-bus';
import {
  createDefaultChannel,
  joinDefaultChannel,
} from 'src/chat/default-channel';
import { PrismaService } from 'src/database/prisma.service';
import { nextWorkspacePosition } from 'src/workspace/workspace-position';
import { SampleSeedService } from 'src/sample/sample-seed.service';
import { WebhookEventService } from 'src/webhook/webhook-event.service';
import {
  assertSignUpAllowed,
  emailDomain,
  type SignUpAdmission,
  SignUpRestrictedError,
} from './sign-up-policy';

/**
 * A sign-in through one provider that would land in an account created by
 * another, back when the address behind it was never proven.
 *
 * Thrown by `findOrCreateUser` and turned into a refusal by the OAuth
 * callbacks (`?error=email_conflict`), never a 500. See `findOrCreateUser`
 * for why the merge is not simply allowed.
 */
export class EmailProviderConflictError extends Error {
  constructor(readonly existingProvider: string) {
    super(
      `This email already has a Wafflebase account created with ` +
        `${existingProvider}. Sign in with ${existingProvider} once to link ` +
        `it, then this provider will work too.`,
    );
    this.name = 'EmailProviderConflictError';
  }
}

/**
 * A sign-in that matched a bot's row. A bot is driven only by an agent host,
 * through its API key (`docs/design/agent-runner.md`), and never gets a
 * session.
 *
 * Its `.invalid` address cannot be verified by any provider, so this is the
 * second wall, not the first. Turned into a refusal by the OAuth callbacks
 * (`?error=bot_account`), never a 500.
 */
export class BotSignInRefusedError extends Error {
  constructor() {
    super('This is a bot account. Bots cannot sign in.');
    this.name = 'BotSignInRefusedError';
  }
}

/**
 * A sign-in to an account a server admin has suspended (`User.disabledAt`).
 * Turned into a refusal by the callbacks (`?error=account_suspended`).
 */
export class AccountSuspendedError extends Error {
  constructor() {
    super('This account has been suspended.');
    this.name = 'AccountSuspendedError';
  }
}

/** How many times a taken slug is retried before the error is the caller's. */
const SLUG_ATTEMPTS = 5;

/**
 * The slug a new user's first workspace wants, before uniquification.
 *
 * A name with no ASCII alphanumerics (all-CJK, emoji, or an empty
 * `displayName`) reduces to nothing, which would produce the unroutable
 * `-s-workspace` — and produce it for *every* such name, so the second one
 * collides. `workspace` is the same neutral base `WorkspaceService` falls back
 * to.
 */
function workspaceSlugBase(username: string): string {
  const slug = username
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug ? `${slug}-s-workspace` : 'workspace';
}

/** A slug no workspace holds yet. The first attempt may take the base itself. */
async function freeSlug(
  tx: Prisma.TransactionClient,
  base: string,
  attempt: number,
): Promise<string> {
  if (attempt === 0) {
    const taken = await tx.workspace.findUnique({ where: { slug: base } });
    if (!taken) return base;
  }
  return `${base}-${randomBytes(3).toString('hex')}`;
}

/** A unique-constraint violation on a column named like `column`. */
function isConflictOn(error: unknown, column: string): boolean {
  const { code, meta } = (error ?? {}) as {
    code?: unknown;
    meta?: { target?: unknown };
  };
  if (code !== 'P2002') return false;
  const target = meta?.target;
  const fields = Array.isArray(target) ? target : [target];
  return fields.some(
    (field) => typeof field === 'string' && field.includes(column),
  );
}

@Injectable()
export class UserService {
  private readonly logger = new Logger(UserService.name);

  constructor(
    private prisma: PrismaService,
    private readonly webhookEvents: WebhookEventService,
    private readonly samples: SampleSeedService,
    private readonly audit: AuditService,
  ) {}

  async user(
    userWhereUniqueInput: Prisma.UserWhereUniqueInput,
  ): Promise<User | null> {
    return this.prisma.user.findUnique({
      where: userWhereUniqueInput,
    });
  }

  async users(params: {
    skip?: number;
    take?: number;
    cursor?: Prisma.UserWhereUniqueInput;
    where?: Prisma.UserWhereInput;
    orderBy?: Prisma.UserOrderByWithRelationInput;
  }): Promise<User[]> {
    const { skip, take, cursor, where, orderBy } = params;
    return this.prisma.user.findMany({
      skip,
      take,
      cursor,
      where,
      orderBy,
    });
  }

  /**
   * Sign in the user this verified email address belongs to, creating them
   * (and their first workspace) on first sight.
   *
   * **The caller must have verified the address with the provider.** The email
   * is the whole identity here — it is matched on alone, so the same person
   * signing in through GitHub and through Google reaches one account rather
   * than two — and a provider that hands over an address it never checked
   * would therefore be handing over somebody else's account.
   *
   * Both strategies check that now, but rows created *before* they did carry
   * no such proof: a GitHub primary address may be unverified, and by default
   * is, so an account squatted under an address its creator never owned is a
   * shape this database can already contain. `emailVerifiedAt` is what
   * separates the two populations — null means "created before the check, or
   * never re-proven since". A **cross-provider** sign-in into such a row is
   * refused rather than merged into: the legitimate owner signs in once with
   * the provider the row was created under, which stamps the column and opens
   * the merge, while a squatter who never owned the address cannot (the
   * verified-email check now stands in their way on that provider too).
   * Same-provider sign-in is unaffected, so nobody is locked out of their own
   * account.
   *
   * Creating the account is subject to the server's sign-up limits
   * (`createUserWithWorkspace`); finding an existing one never is.
   */
  async findOrCreateUser(
    data: Prisma.UserCreateInput,
    admission: SignUpAdmission = {},
  ): Promise<User> {
    const existing = await this.signInByEmail(data);
    if (existing) return existing;
    try {
      return await this.createUserWithWorkspace(data, admission);
    } catch (error) {
      if (!isConflictOn(error, 'email')) throw error;
      // Another sign-in for the address created it first. What it made is
      // now an existing account, under the same rules as any other.
      const winner = await this.signInByEmail(data);
      if (!winner) throw error;
      return winner;
    }
  }

  /** Throws for an account no sign-in may open: a bot's, or a suspended one. */
  assertMaySignIn(user: Pick<User, 'kind' | 'disabledAt'>): void {
    if (user.kind === 'bot') throw new BotSignInRefusedError();
    if (user.disabledAt) throw new AccountSuspendedError();
  }

  /** The existing-account half of {@link findOrCreateUser}. */
  private async signInByEmail(
    data: Prisma.UserCreateInput,
  ): Promise<User | null> {
    const user = await this.prisma.user.findUnique({
      where: {
        email: data.email,
      },
    });
    if (user) {
      this.assertMaySignIn(user);
      if (user.emailVerifiedAt) return user;
      if (user.authProvider !== data.authProvider) {
        throw new EmailProviderConflictError(user.authProvider);
      }
      // The provider that created the row has now proven the address, so the
      // row joins the population a cross-provider sign-in may merge into.
      return this.prisma.user.update({
        where: { id: user.id },
        data: { emailVerifiedAt: new Date() },
      });
    }

    return null;
  }

  /**
   * Create the user and their first workspace as one unit.
   *
   * The workspace slug is `@unique`, and it used to be derived straight from
   * the username with no collision handling at all — which was survivable
   * while usernames came from GitHub (themselves unique) and is not now that
   * Google supplies a `displayName`: two people called "Ada Lovelace" produce
   * the same slug, and any name with no ASCII alphanumerics (all-CJK, emoji)
   * produces the *same empty base* as every other such name. The second one
   * through hit a P2002 on the workspace insert after the user row had
   * already been written, so the login 500'd and left a user with no
   * workspace behind — permanently, since the next attempt finds that row and
   * returns it without ever retrying the workspace.
   *
   * So the two writes share a transaction (nothing survives a failure) and
   * the slug is uniquified the way `WorkspaceService.generateUniqueSlug`
   * already does it, retried on the unique-constraint race between the check
   * and the insert.
   *
   * The sample welcome note is seeded only after the transaction commits: it
   * writes a Yorkie document, which no Prisma transaction can hold, and it
   * never throws, so it cannot fail the sign-in (docs/design/onboarding.md).
   *
   * `emailVerifiedAt` defaults to now, since every OAuth caller has verified
   * the address. Passing `null` explicitly creates a row outside the
   * mergeable population — the reviewer sign-in does, so no provider can
   * ever merge into a review account (`auth/review-login.ts`).
   *
   * This is the only place a person's account is created, so it is where the
   * sign-up limits are checked (`sign-up-policy.ts`): throws
   * `SignUpRestrictedError` when they refuse.
   */
  async createUserWithWorkspace(
    data: Prisma.UserCreateInput,
    admission: SignUpAdmission = {},
  ): Promise<User> {
    try {
      await assertSignUpAllowed(
        this.prisma,
        { email: data.email, emailVerified: data.emailVerifiedAt !== null },
        admission,
      );
    } catch (error) {
      if (error instanceof SignUpRestrictedError) {
        await this.audit.record({
          action: 'signup.refused',
          actorUserId: null,
          workspaceId: null,
          targetType: 'user',
          targetId: null,
          // The domain only: this person has no account, so nothing would
          // ever delete their address from the log.
          metadata: {
            authProvider: data.authProvider,
            domain: emailDomain(data.email),
          },
        });
      }
      throw error;
    }
    const { user, workspaceId } = await this.insertUserWithWorkspace(data);
    try {
      await this.samples.seedWelcome(workspaceId);
    } catch (error) {
      // `seedWelcome` swallows its own errors; this is the second wall.
      this.logger.warn(`welcome sample seed threw: ${String(error)}`);
    }
    return user;
  }

  /** The transactional half of {@link createUserWithWorkspace}. */
  private async insertUserWithWorkspace(
    data: Prisma.UserCreateInput,
  ): Promise<{ user: User; workspaceId: string }> {
    const base = workspaceSlugBase(data.username);

    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const newUser = await tx.user.create({
            // Every OAuth caller has verified the address (see
            // `findOrCreateUser`), so the row starts out in the mergeable
            // population — unless the caller says `null` explicitly.
            data: {
              ...data,
              emailVerifiedAt:
                data.emailVerifiedAt === undefined
                  ? new Date()
                  : data.emailVerifiedAt,
            },
          });
          await this.audit.record(
            {
              action: 'account.created',
              actorUserId: newUser.id,
              workspaceId: null,
              targetType: 'user',
              targetId: newUser.id,
              targetName: newUser.username,
              metadata: {
                email: newUser.email,
                authProvider: newUser.authProvider,
              },
            },
            tx,
          );
          const slug = await freeSlug(tx, base, attempt);
          const workspace = await tx.workspace.create({
            data: { name: `${newUser.username}'s Workspace`, slug },
          });
          // A user created this instant has no other membership, so the
          // default `position` 0 is already last.
          await tx.workspaceMember.create({
            data: {
              workspaceId: workspace.id,
              userId: newUser.id,
              role: 'owner',
            },
          });
          await createDefaultChannel(tx, workspace.id, newUser.id);
          // Reaches nobody today (the workspace is seconds old); emitted so
          // that every membership path emits — docs/design/webhooks.md.
          await this.webhookEvents.emitMemberEvent(tx, {
            type: 'member.joined',
            workspaceId: workspace.id,
            actor: newUser.id,
            userId: newUser.id,
            role: 'owner',
          });
          await this.audit.recordMember(tx, {
            action: 'member.joined',
            workspaceId: workspace.id,
            actorUserId: newUser.id,
            userId: newUser.id,
            metadata: { role: 'owner', reason: 'workspace_created' },
          });
          return { user: newUser, workspaceId: workspace.id };
        });
      } catch (error) {
        // A slug taken between the lookup and the insert: retry with a fresh
        // suffix. Anything else — including a duplicate email, which means a
        // concurrent sign-in already created this user — is the caller's.
        if (!isConflictOn(error, 'slug') || attempt >= SLUG_ATTEMPTS)
          throw error;
      }
    }
  }

  async updateUser(params: {
    where: Prisma.UserWhereUniqueInput;
    data: Prisma.UserUpdateInput;
  }): Promise<User> {
    const { where, data } = params;
    return this.prisma.user.update({
      data,
      where,
    });
  }

  async deleteUser(where: Prisma.UserWhereUniqueInput): Promise<User> {
    return this.prisma.user.delete({
      where,
    });
  }

  /**
   * Hand the caller every workspace waiting for their GitHub account.
   *
   * Called after a GitHub sign-in with the numeric account id the OAuth
   * exchange just proved, so it can only ever give a workspace to the person
   * it was set aside for (see `WorkspaceClaim`). Each claim is taken inside
   * its own transaction behind a `claimedAt: null` guard, so two concurrent
   * sign-ins of the same person cannot both become owner twice, and one bad
   * claim does not stop the rest. Documents in the workspace that have no
   * author are attributed to the new owner, which is what lets them delete
   * or move what was migrated for them. Returns how many were claimed.
   */
  async claimGithubWorkspaces(
    userId: number,
    githubId: string,
  ): Promise<number> {
    const claims = await this.prisma.workspaceClaim.findMany({
      where: { githubId, claimedAt: null },
      select: { id: true, workspaceId: true },
    });

    let claimed = 0;
    for (const claim of claims) {
      const took = await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.workspaceClaim.updateMany({
          where: { id: claim.id, claimedAt: null },
          data: { claimedAt: new Date(), claimedBy: userId },
        });
        if (count === 0) return null;

        // Read first so only a membership this claim *created* is a join; a
        // claimer who was already a member is promoted, not joined.
        const existing = await tx.workspaceMember.findUnique({
          where: {
            workspaceId_userId: { workspaceId: claim.workspaceId, userId },
          },
          select: { role: true },
        });
        await tx.workspaceMember.upsert({
          where: {
            workspaceId_userId: { workspaceId: claim.workspaceId, userId },
          },
          create: {
            workspaceId: claim.workspaceId,
            userId,
            role: 'owner',
            position: await nextWorkspacePosition(tx, userId),
          },
          update: { role: 'owner' },
        });
        if (!existing) {
          await this.webhookEvents.emitMemberEvent(tx, {
            type: 'member.joined',
            workspaceId: claim.workspaceId,
            actor: userId,
            userId,
            role: 'owner',
          });
        }
        if (existing?.role !== 'owner') {
          await this.audit.recordMember(tx, {
            action: existing ? 'member.role_changed' : 'member.joined',
            workspaceId: claim.workspaceId,
            actorUserId: userId,
            userId,
            metadata: existing
              ? {
                  from: existing.role,
                  to: 'owner',
                  reason: 'workspace_claimed',
                }
              : { role: 'owner', reason: 'workspace_claimed' },
          });
        }
        await tx.document.updateMany({
          where: { workspaceId: claim.workspaceId, authorID: null },
          data: { authorID: userId },
        });
        // Every member is in #general, the claimer included.
        const channelId = await joinDefaultChannel(
          tx,
          claim.workspaceId,
          userId,
        );
        return { channelId };
      });
      if (!took) continue;
      claimed++;
      if (took.channelId) {
        await announceMembershipRaw(this.prisma, [took.channelId], this.logger);
      }
    }
    return claimed;
  }
}
