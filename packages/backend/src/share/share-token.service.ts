import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../database/prisma.service';

/** What every share token starts with; `ShareTokenGuard` takes nothing else. */
export const SHARE_TOKEN_PREFIX = 'wfs_';

/** How long a share token lives. The app re-mints well before (7 days). */
export const SHARE_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** The account a valid share token acts for. */
export interface ShareTokenOwner {
  tokenId: string;
  user: { id: number; username: string; email: string };
}

function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

/**
 * The iOS share extension's credential (docs/design/ios-share-extension.md
 * § Credential). Stored as a sha256 like an API key, but user-scoped and
 * bound to one device: minting for a device revokes that user's earlier
 * tokens for it, so a device holds at most one live token per user.
 *
 * Device ids are compared lowercase: the shell's `UUID().uuidString` is
 * uppercase, and the frontend may echo it back either way on sign-out.
 */
@Injectable()
export class ShareTokenService {
  constructor(private readonly prisma: PrismaService) {}

  async mint(
    userId: number,
    deviceId: string,
  ): Promise<{ token: string; expiresAt: string }> {
    const token = SHARE_TOKEN_PREFIX + randomBytes(32).toString('base64url');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SHARE_TOKEN_TTL_MS);
    const device = deviceId.toLowerCase();

    // One transaction, so a concurrent mint never leaves two live tokens on
    // the device without the earlier one revoked.
    await this.prisma.$transaction([
      this.prisma.shareToken.updateMany({
        where: { userId, deviceId: device, revokedAt: null },
        data: { revokedAt: now },
      }),
      this.prisma.shareToken.create({
        data: {
          userId,
          deviceId: device,
          prefix: token.slice(0, 8),
          hashedToken: hashToken(token),
          expiresAt,
        },
      }),
    ]);

    return { token, expiresAt: expiresAt.toISOString() };
  }

  /** Idempotent: a device with no live token is a no-op. */
  async revoke(userId: number, deviceId: string): Promise<void> {
    await this.prisma.shareToken.updateMany({
      where: { userId, deviceId: deviceId.toLowerCase(), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * The owner of a live token, or 401. Unknown, revoked and expired answer
   * the same status with different words, as `ApiKeyService.validateKey`
   * does. A bot never holds one (it has no cookie session to mint from); the
   * check is here so a row that somehow names one grants nothing.
   */
  async validate(raw: string): Promise<ShareTokenOwner> {
    const row = await this.prisma.shareToken.findUnique({
      where: { hashedToken: hashToken(raw) },
      include: {
        user: { select: { id: true, username: true, email: true, kind: true } },
      },
    });

    if (!row || row.user.kind === 'bot') {
      throw new UnauthorizedException('Invalid share token');
    }
    if (row.revokedAt) {
      throw new UnauthorizedException('Share token has been revoked');
    }
    if (row.expiresAt < new Date()) {
      throw new UnauthorizedException('Share token has expired');
    }

    // Update lastUsedAt fire-and-forget
    this.prisma.shareToken
      .update({ where: { id: row.id }, data: { lastUsedAt: new Date() } })
      .catch(() => {});

    const { id, username, email } = row.user;
    return { tokenId: row.id, user: { id, username, email } };
  }
}
