import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';

/**
 * Muse (Meta) proves we control the MCP server's host by fetching
 * `https://<host>/.well-known/muse-challenge/<token>` and expecting HTTP 200
 * with exactly `muse-challenge=<token>` as plain text, no sign-in and no
 * redirect (docs/design/remote-mcp.md).
 *
 * Only tokens listed in `MUSE_DOMAIN_CHALLENGES` (comma-separated) answer.
 * Echoing any token would let anyone verify api.wafflebase.io for their own
 * connector. A token is single-purpose and public once published, so it is
 * configuration, not a secret.
 */
@Controller('.well-known/muse-challenge')
@SkipThrottle()
export class MuseChallengeController {
  @Get(':token')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  challenge(@Param('token') token: string): string {
    const allowed = (process.env.MUSE_DOMAIN_CHALLENGES ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    if (!token || !allowed.includes(token)) {
      throw new NotFoundException();
    }
    return `muse-challenge=${token}`;
  }
}
