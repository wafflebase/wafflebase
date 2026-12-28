---
title: oidc-login
target-version: 0.7.5
---

<!-- Make sure to append document link in design README.md after creating the document. -->

# Account Access: Sign-up Limits, OIDC and Suspension

## Summary

An operator can decide who gets an account on their server and when it stops
working:

- **Sign-up limits.** `SIGNUP_MODE` and `SIGNUP_ALLOWED_DOMAINS` restrict who
  may *create* an account.
- **OpenID Connect.** `OIDC_*` connects the company's identity provider
  (Okta, Keycloak, Microsoft Entra ID, Google Workspace and so on).
- **Suspension.** A server admin suspends an account at `/admin/accounts`. All
  its credentials are refused at once. Nothing is deleted, and it can be
  restored.

### Goals

- One place creates accounts, and that place checks the limits, so a new
  sign-in method cannot forget them.
- An identity at the provider, not an email address, decides whose account an
  OIDC sign-in opens.
- An unreachable provider breaks its own button only.

### Non-Goals

- SAML, SCIM, group or role mapping, and more than one OIDC provider.
- Signing people out when the provider does (back-channel logout). Suspend the
  account instead.
- OIDC in the desktop app, the iOS app and `wafflebase login` (see below).

## Proposal Details

### Sign-up limits

`src/user/sign-up-policy.ts` reads both variables. Setting either one
restricts sign-up. A restricted server creates an account only for:

1. an address the provider **verified**, whose domain is listed. The domain is
   the part after the last `@`, compared in lower case and exactly:
   `example.com` does not cover `sub.example.com`; or
2. someone holding a **live workspace invite**: the row exists, has not
   expired, and was not made by a suspended account.

A value the parser does not understand stops the boot. Falling back to "open"
would leave a server open that its operator believes is closed.

`UserService.createUserWithWorkspace` makes the check, and is the only code
that creates a person's account. It takes a `SignUpAdmission` saying what the
person brought. Its default is nothing, so a caller that omits it is refused on
a restricted server rather than admitted.

| Caller | What it passes |
| --- | --- |
| Browser GitHub, Google, Apple and OIDC callbacks | the invite token from the return-path cookie, when the login began at `/invite/<token>` |
| CLI, desktop and iOS logins | nothing: only the domain can admit them |
| Local sign-up | the invite token from the form. Its address is never verified, so only the invite counts |
| `LOCAL_ADMIN_EMAIL`, `REVIEW_LOGIN_ACCOUNTS` | `operatorConfigured`: the operator named this account |

The return path is a value the browser chose. It is used only to find a token,
which is then looked up. A refusal is reported as `signup_restricted`, at
`/login?error=` or at the native login's callback.

Existing accounts always sign in, whatever the limits say.

### OIDC

`GET /auth/oidc` and `GET /auth/oidc/callback` run the authorization code flow
with PKCE, `state` and `nonce`. `openid-client` does the protocol work and
checks the ID token's signature, issuer, audience, expiry and nonce. The
package is ESM only; Node 22 `require()`s it, and Jest reaches it through
`test/openid-client.cjs`.

**Bound to the browser.** As in the other web logins, a random secret goes out
in an httpOnly cookie and `state` is its hash. The nonce and PKCE verifier are
HMACs of the same secret. A callback in another browser therefore fails three
ways, and nothing is stored on the server, so any replica can finish a login.

**Discovery is lazy.** The provider's metadata is fetched by the first login,
not at boot. A failure is not cached, so the next click retries. A success is
kept for an hour, and stays in use if refreshing it fails. While the provider
is down the button returns to `/login?error=oidc_unavailable`.

**Who signs in** (`OidcSignInService.resolveUser`):

1. `UserIdentity` maps `(issuer, subject)` to a user. When a row exists, that
   is the account, whatever email the token carries now. The stored email is
   not updated.
2. Otherwise the token must carry an address the provider says is verified.
   `findOrCreateUser` then applies the rule every provider has: an existing
   account is opened only if its own address was once proven, and a new account
   passes the sign-up limits. The identity is then linked.

| Case | Result |
| --- | --- |
| Two first sign-ins at once | One account and one identity. The loser of each unique index re-reads the winner's row |
| The address belongs to an account that never proved it | `email_conflict` |
| The address belongs to an account linked to another subject | `oidc_identity_conflict`. A directory gave a leaver's address to somebody new |
| The address differs only in case from a stored one | The stored account. New accounts store lower case |
| The subject's email changed | Same account |
| The account was deleted | Its identities went with it, so this is a new sign-up |
| The account is suspended | `account_suspended` |

`email_verified` must be `true`. A provider that omits the claim, as Entra ID
does, needs `OIDC_TRUST_EMAIL=true`. The setting speaks only for a missing
claim; an explicit `false` is refused. When the ID token lacks the address or
the flag, both are read from the userinfo endpoint, never one from each.

The issuer must be `https`, except on a loopback host for development. The
issuer in the discovery document must equal `OIDC_ISSUER`, which rules out
Entra ID's `common` and `organizations` endpoints.

Log lines carry an error's name and code only. Library messages and causes can
hold the provider's response, which holds tokens.

**Browser only.** The released desktop and iOS apps take over the links to
`/auth/github` and `/auth/apple`. They would open this one in the system
browser and sign in there, not in the app. The login page hides the button in
the apps, and says to use a browser when nothing else is offered. Supporting it
takes an app release and a capability in `GET /auth/providers`. The CLI signs
in with GitHub or an API key.

### Suspension

Every credential check reads `User.disabledAt`. Nothing is revoked, so
restoring an account makes the same credentials work again until they expire.

| Credential | Where it is refused |
| --- | --- |
| GitHub, Google, Apple, OIDC sign-in | `UserService.assertMaySignIn`, before anything is written |
| Apple by linked `sub` | `AuthController.resolveAppleUser` |
| Password and reviewer sign-in, refresh, CLI exchange, desktop and iOS session | `canHoldSession` in `AuthController` |
| Access token | `JwtStrategy.validate` |
| API key, including over MCP | `ApiKeyService.validateKey` |
| OAuth access token, code exchange, refresh | `OAuthTokenService` |
| iOS share token | `ShareTokenService.validate` |
| Bot pairing code made by the account | `BotService.pair` |
| Yorkie token | `YorkieAuthController`: `401` for every method but `DetachDocument` |
| Open chat and notification streams | `AccountSuspensionService.endOf` |
| Push notifications | `PushService` skips the person's devices |

Each check reads the column in a query that already loaded the account. The
Yorkie webhook is the exception: its token carries only an id, so it adds one
primary-key read per webhook call.

**Open streams.** SSE requests are authenticated only when they open.
Suspending an account sends a Postgres `NOTIFY` on `account_suspended`, and
every replica closes that account's streams. A replica that missed it finds out
from a re-read every minute.

**Bots.** A suspended person's bots stop too. A bot runs on its owner's
machine, with the owner's credentials, and works only on the owner's authority
([agent-runner.md](agent-runner.md)). Its key therefore checks `botOwner` in the
same query, and a poll that was already waiting claims no task. A bot cannot be
suspended by itself: suspend the owner or delete the bot.

**Webhooks.** The active webhooks the person created are turned off
(`creator_suspended`), or workspace events would keep going to an address they
chose. Their owners see why and can take one over by enabling it. Restoring
the account turns the rest back on, without sending what was missed.

**Who may.** `/admin/accounts` uses the same allowlist as the other admin pages
([admin-role.md](admin-role.md)). An admin cannot suspend themself, so one
mistake cannot lock out the only admin.

### API

```
GET    /auth/oidc?returnTo=               → 302 to the provider; 404 unless configured
GET    /auth/oidc/callback                → session cookies, 302 to the app
GET    /auth/providers                    adds oidc: { name } | null
GET    /admin/accounts?q=                 up to 50 people; suspended ones without q
POST   /admin/accounts/:id/suspend        400 self or bot, 404 unknown
POST   /admin/accounts/:id/restore
```

### Risks and Mitigation

- **A changed client or issuer changes every subject.** Entra ID issues a
  different `sub` per application. People then get `oidc_identity_conflict`.
  Delete the old issuer's `UserIdentity` rows; the next sign-in links by
  verified email again.
- **`OIDC_TRUST_EMAIL` with a provider where people set their own address**
  lets one person claim another's account. It is off by default, and the
  documentation limits it to directories whose administrators assign
  addresses. There, linking by address is the point: without it, everyone who
  signed in with GitHub or Google before would be refused.
- **A document already open stays open for a moment.** Yorkie caches webhook
  answers for a few seconds. With `YORKIE_AUTH_WEBHOOK_ENFORCE=false`, or with
  the webhook not registered, Yorkie enforces no suspension at all.
- **What a suspended person shared stays shared.** Their share links keep
  working, and they can still open a public link without signing in. Their
  workspace invites still let existing users join, but create no accounts on a
  restricted server.
- **Two admins can suspend each other.** Remove an id from
  `WAFFLEBASE_ADMIN_IDS` to settle it. If nobody can sign in, clear
  `disabledAt` in the database.
