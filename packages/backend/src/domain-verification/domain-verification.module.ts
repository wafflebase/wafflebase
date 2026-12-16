import { Module } from '@nestjs/common';
import { MuseChallengeController } from './muse-challenge.controller';
import { OpenAIAppsChallengeController } from './openai-apps-challenge.controller';

/** Host-ownership challenges third parties fetch from `/.well-known`. */
@Module({
  controllers: [MuseChallengeController, OpenAIAppsChallengeController],
})
export class DomainVerificationModule {}
