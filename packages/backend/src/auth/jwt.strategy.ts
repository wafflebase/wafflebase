import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { isLocale } from '@wafflebase/core/i18n';
import { UserService } from '../user/user.service';
import { sessionCookieName } from './oauth-state';
import { reviewAccessAllowed } from './review-login';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly users: UserService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (request: Request) => {
          // Only the name this deployment mints, never an unprefixed
          // leftover: accepting `wafflebase_session` where
          // `__Host-wafflebase_session` is what gets written would hand back
          // the sibling-subdomain session planting the prefix exists to stop
          // (`oauth-state.ts`).
          return request?.cookies?.[sessionCookieName()];
        },
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('JWT_SECRET')!,
    });
  }

  async validate(payload: any) {
    // Only an access token grants an API session. Other JWTs signed with the
    // same secret — the refresh token (`tokenType: 'refresh'`, which shares
    // JWT_SECRET when JWT_REFRESH_SECRET is unset) and the client-readable
    // Yorkie auth-webhook token (`typ: 'yorkie'`) — must not be replayable as a
    // Bearer session. The Yorkie token in particular is exposed to client JS
    // (unlike the httpOnly session cookie), so accepting it here would be a
    // privilege escalation.
    if (payload?.tokenType !== 'access') {
      throw new UnauthorizedException('Invalid token type');
    }
    // A JWT outlives nothing on its own: it stays valid until it expires.
    // Checking the account still exists is what revokes every session of a
    // deleted account (`DELETE /users/me`) at once, rather than an hour
    // later. One primary-key read per request.
    const account = await this.users.user({ id: payload.sub });
    if (!account || account.kind === 'bot') {
      throw new UnauthorizedException('Account not found');
    }
    // Suspending an account ends its sessions the same way, at once.
    if (account.disabledAt) {
      throw new UnauthorizedException('Account suspended');
    }
    // A review account lives only as long as its `REVIEW_LOGIN_ACCOUNTS`
    // entry: expiring or removing the entry ends its sessions here.
    if (!reviewAccessAllowed(account)) {
      throw new UnauthorizedException('Review account expired');
    }
    return {
      id: payload.sub,
      username: payload.username,
      email: payload.email,
      photo: payload.photo,
      // Lets a route refuse review accounts (`assertNotReviewAccount`).
      authProvider: account.authProvider,
      // The UI language saved from Settings, read from the row (not the
      // token) so a change on one device reaches the next `GET /auth/me`.
      locale: isLocale(account.locale) ? account.locale : null,
    };
  }
}
