import { Module } from '@nestjs/common';
import { MuseChallengeController } from './muse-challenge.controller';

/** Host-ownership challenges third parties fetch from `/.well-known`. */
@Module({ controllers: [MuseChallengeController] })
export class DomainVerificationModule {}
