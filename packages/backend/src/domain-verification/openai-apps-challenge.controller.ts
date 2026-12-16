import { Controller, Get, Header, NotFoundException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';

/**
 * The ChatGPT plugin portal proves we control the MCP server's host by
 * fetching `https://<host>/.well-known/openai-apps-challenge` and expecting
 * exactly the token it issued, as plain text (no JSON, no list).
 *
 * The token comes from `OPENAI_APPS_CHALLENGE`; unset answers 404. Unlike
 * Muse's per-token path, the portal fetches one fixed path, so one value.
 */
@Controller('.well-known/openai-apps-challenge')
@SkipThrottle()
export class OpenAIAppsChallengeController {
  @Get()
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  challenge(): string {
    const token = (process.env.OPENAI_APPS_CHALLENGE ?? '').trim();
    if (!token) throw new NotFoundException();
    return token;
  }
}
