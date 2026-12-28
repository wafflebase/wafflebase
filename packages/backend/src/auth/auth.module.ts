import {
  Logger,
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
} from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { SampleModule } from '../sample/sample.module';
import { UserModule } from '../user/user.module';
import { ConfigModule, ConfigService } from '@nestjs/config';
import type ms from 'ms';
import { PrismaService } from '../database/prisma.service';
import { OnboardingController } from '../onboarding/onboarding.controller';
import { OnboardingService } from '../onboarding/onboarding.service';
import { AccountController } from './account.controller';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { CliAuthStore } from './cli-auth.store';
import {
  AppleLoginConfirmMiddleware,
  CliLoginConfirmMiddleware,
} from './cli-login-confirm.middleware';
import { AppleAuthGuard } from './apple-auth.guard';
import { AppleSignInService } from './apple-signin';
import { GitHubAuthGuard } from './github-auth.guard';
import { GitHubStrategy } from './github.strategy';
import { GoogleStrategy } from './google.strategy';
import { JwtStrategy } from './jwt.strategy';
import {
  appleAuthConfigured,
  appleAuthMisconfigured,
  appleAuthProblems,
  githubAuthConfigured,
  githubAuthPartiallyConfigured,
  googleAuthConfigured,
  googleAuthPartiallyConfigured,
  missingGitHubAuthVars,
  missingGoogleAuthVars,
  oidcAuthConfigured,
  oidcAuthMisconfigured,
  oidcAuthProblems,
} from './oauth-providers';
import { localLoginEnabled, LocalLoginService } from './local-login.service';
import { OidcSignInService } from './oidc-signin';

/**
 * Google is registered only where it is configured.
 *
 * `passport-google-oauth20` throws `OAuth2Strategy requires a clientID
 * option` from its constructor, so providing `GoogleStrategy`
 * unconditionally would stop every deployment without a Google OAuth client
 * from booting at all — a new provider is not allowed to be an outage for
 * the installs that do not want it. `GoogleAuthGuard` answers `404` on the
 * routes in that case, and `GET /auth/providers` keeps the button off the
 * login page.
 *
 * A **factory**, not a `googleAuthConfigured() ? [GoogleStrategy] : []` at
 * module scope. That expression is evaluated when this file is imported,
 * which is strictly before `ConfigModule.forRoot()` below it — and before
 * `AppModule`'s global one — has read `packages/backend/.env` into
 * `process.env`. So on the documented `.env`-based setup the module saw no
 * Google vars and registered nothing, while `GET /auth/providers` and
 * `GoogleAuthGuard` answered the same question per request, *after* dotenv,
 * and happily offered the button: the login then died in passport with
 * `Unknown authentication strategy "google"`. A factory runs at injector
 * instantiation, by which time every source of configuration has loaded, so
 * all three answers come from one state of the environment.
 *
 * `null` rather than omitting the provider: a factory has to return
 * something, nothing injects `GoogleStrategy` by token (the routes use
 * `AuthGuard('google')`, which reads passport's own registry, and passport
 * only learns the strategy exists if this constructor runs), and an
 * unconstructed strategy registers nothing.
 */
const googleStrategyProvider = {
  provide: GoogleStrategy,
  useFactory: (configService: ConfigService): GoogleStrategy | null =>
    googleAuthConfigured() ? new GoogleStrategy(configService) : null,
  inject: [ConfigService],
};

/** The same factory, for the same reason: GitHub is optional too. */
const githubStrategyProvider = {
  provide: GitHubStrategy,
  useFactory: (configService: ConfigService): GitHubStrategy | null =>
    githubAuthConfigured() ? new GitHubStrategy(configService) : null,
  inject: [ConfigService],
};

@Module({
  imports: [
    ConfigModule.forRoot(),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
        signOptions: {
          expiresIn: (configService.get<string>('JWT_ACCESS_EXPIRES_IN') ??
            '1h') as ms.StringValue,
        },
      }),
      inject: [ConfigService],
    }),
    SampleModule,
    UserModule,
  ],
  // Onboarding sits here with the other `users/me` routes
  // (docs/design/onboarding.md §4).
  controllers: [AuthController, AccountController, OnboardingController],
  providers: [
    AuthService,
    OnboardingService,
    PrismaService,
    CliAuthStore,
    GitHubAuthGuard,
    AppleAuthGuard,
    AppleSignInService,
    JwtStrategy,
    githubStrategyProvider,
    googleStrategyProvider,
    LocalLoginService,
    OidcSignInService,
  ],
  exports: [AuthService],
})
export class AuthModule implements NestModule {
  /**
   * Say so when a provider is *half* configured, or when nobody can sign in.
   *
   * The symptom otherwise is a button that never appears and a route that
   * answers 404, with nothing anywhere saying which variable is missing —
   * the one failure mode of making the provider optional.
   */
  constructor() {
    if (githubAuthPartiallyConfigured()) {
      new Logger(AuthModule.name).warn(
        `GitHub sign-in is disabled: ${missingGitHubAuthVars().join(', ')} ` +
          'not set. Set both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET to ' +
          'enable it.',
      );
    }
    if (
      !githubAuthConfigured() &&
      !googleAuthConfigured() &&
      !appleAuthConfigured() &&
      !oidcAuthConfigured() &&
      !localLoginEnabled()
    ) {
      new Logger(AuthModule.name).warn(
        'Nobody can sign in: no OAuth provider is configured and local ' +
          'accounts are off. Set LOCAL_LOGIN_ENABLED=true with ' +
          'LOCAL_ADMIN_EMAIL and LOCAL_ADMIN_PASSWORD, or configure GitHub.',
      );
    }
    if (googleAuthPartiallyConfigured()) {
      new Logger(AuthModule.name).warn(
        `Google sign-in is disabled: ${missingGoogleAuthVars().join(', ')} ` +
          'not set. Set all of GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and ' +
          'GOOGLE_CALLBACK_URL to enable it.',
      );
    }
    if (oidcAuthMisconfigured()) {
      new Logger(AuthModule.name).warn(
        `OIDC sign-in is disabled: ${oidcAuthProblems().join(', ')}. Set ` +
          'OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET and ' +
          'OIDC_CALLBACK_URL to enable it.',
      );
    }
    if (appleAuthMisconfigured()) {
      new Logger(AuthModule.name).warn(
        `Sign in with Apple is disabled: ${appleAuthProblems().join(', ')}. ` +
          'Set all of APPLE_SIGNIN_CLIENT_ID, APPLE_SIGNIN_TEAM_ID, ' +
          'APPLE_SIGNIN_KEY_ID, APPLE_SIGNIN_PRIVATE_KEY and an https ' +
          'APPLE_SIGNIN_CALLBACK_URL to enable it.',
      );
    }
  }

  /**
   * The CLI confirmation page has to answer `GET /auth/github` *before*
   * the OAuth redirect is issued, and middleware is the only layer that
   * runs ahead of the guard, so it lives here rather than in the guard.
   */
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(CliLoginConfirmMiddleware)
      .forRoutes({ path: 'auth/github', method: RequestMethod.GET });
    // The same consent page in front of a native Apple start.
    consumer
      .apply(AppleLoginConfirmMiddleware)
      .forRoutes({ path: 'auth/apple', method: RequestMethod.GET });
  }
}
