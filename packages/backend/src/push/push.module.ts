import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { APNS_ENV_VARS, ApnsClient, apnsConfigFromEnv } from './apns.client';
import { PushController } from './push.controller';
import { APNS_CLIENT, PushService } from './push.service';

/**
 * Builds the APNs sender from the environment, or null — and says which,
 * once, at boot. Unset is the normal case for a self-hosted install with no
 * iOS app, so it is a plain log line; half-set or unparseable is a mistake,
 * so it is a warning that names what to fix.
 */
export function createApnsClient(config: ConfigService): ApnsClient | null {
  const logger = new Logger('PushModule');
  const env = Object.fromEntries(
    [...APNS_ENV_VARS, 'APNS_TOPIC'].map((name) => [
      name,
      config.get<string>(name),
    ]),
  );
  const result = apnsConfigFromEnv(env);
  if (result.config) {
    logger.log(`APNs push enabled for topic ${result.config.topic}`);
    return new ApnsClient(result.config);
  }
  if ('invalid' in result) {
    logger.warn(`APNs push is disabled: ${result.invalid}`);
  } else if (result.missing.length < APNS_ENV_VARS.length) {
    logger.warn(
      `APNs push is disabled: ${result.missing.join(', ')} not set. Set ` +
        `all of ${APNS_ENV_VARS.join(', ')} to enable it.`,
    );
  } else {
    logger.log('APNs push is disabled (APNS_* not set)');
  }
  return null;
}

/**
 * Imports no module, so `NotificationModule` can import this one without a
 * cycle: the notification service calls into `PushService` after it writes
 * rows, never the other way round.
 */
@Module({
  controllers: [PushController],
  providers: [
    PushService,
    PrismaService,
    {
      provide: APNS_CLIENT,
      useFactory: createApnsClient,
      inject: [ConfigService],
    },
  ],
  exports: [PushService],
})
export class PushModule {}
