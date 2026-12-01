import { IsIn, IsString, Matches } from 'class-validator';
import type { ApnsEnvironment } from './apns.client';
import {
  PUSH_ENVIRONMENTS,
  PUSH_PLATFORMS,
  type PushPlatform,
} from './push.service';

/**
 * An APNs device token as the shell hands it over: lowercase hex. Today's
 * tokens are 32 bytes, but Apple documents the length as variable, so this
 * accepts any whole number of bytes up to 100 rather than exactly 64 digits.
 */
export const DEVICE_TOKEN_PATTERN = /^(?:[0-9a-f]{2}){8,100}$/;

export class RegisterPushDeviceDto {
  @IsString()
  @Matches(DEVICE_TOKEN_PATTERN, { message: 'token must be lowercase hex' })
  token!: string;

  @IsIn(PUSH_PLATFORMS)
  platform!: PushPlatform;

  @IsIn(PUSH_ENVIRONMENTS)
  environment!: ApnsEnvironment;
}
