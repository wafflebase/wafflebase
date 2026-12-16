import { NotFoundException } from '@nestjs/common';
import { OpenAIAppsChallengeController } from './openai-apps-challenge.controller';

const TOKEN = 'oaic_9f2b6c1e7d4a';

describe('OpenAIAppsChallengeController', () => {
  const env = process.env.OPENAI_APPS_CHALLENGE;
  afterEach(() => {
    if (env === undefined) delete process.env.OPENAI_APPS_CHALLENGE;
    else process.env.OPENAI_APPS_CHALLENGE = env;
  });

  // The ChatGPT plugin portal fetches this path on the MCP host and expects
  // exactly the token it issued, as plain text.
  it('serves exactly the configured token', () => {
    process.env.OPENAI_APPS_CHALLENGE = `  ${TOKEN}  `;
    expect(new OpenAIAppsChallengeController().challenge()).toBe(TOKEN);
  });

  it('404s while no token is configured', () => {
    delete process.env.OPENAI_APPS_CHALLENGE;
    expect(() => new OpenAIAppsChallengeController().challenge()).toThrow(
      NotFoundException,
    );
    process.env.OPENAI_APPS_CHALLENGE = '   ';
    expect(() => new OpenAIAppsChallengeController().challenge()).toThrow(
      NotFoundException,
    );
  });
});
