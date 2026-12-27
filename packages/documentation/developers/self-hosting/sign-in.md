---
title: Sign-in providers
description: Configure password accounts, GitHub, GitHub Enterprise, Google, and Apple sign-in for a self-hosted Wafflebase, and make cookies, CLI sign-in, and desktop and iOS app sign-in work over HTTPS.
type: how-to
audience: operator
---

# Sign-in providers

Configure who can sign in to your Wafflebase instance: password accounts, GitHub, GitHub Enterprise Server, Google, and Apple. Each is optional; turn on at least one.

With a provider, people sign in with an email address the provider has verified. The first sign-in creates the account and its first workspace. The same email reaches the same account through any provider. Password accounts are separate: see below.

::: info Before you start
- You need the backend's public URL, for example `https://api.example.com`. Locally it is `http://localhost:3000`.
- Changes take effect when you restart the backend.
:::

## Sign in with a password

Use this to run Wafflebase without an OAuth app.

1. Add the first account to the backend configuration:

   ```env
   LOCAL_LOGIN_ENABLED=true
   LOCAL_ADMIN_EMAIL=you@example.com
   LOCAL_ADMIN_PASSWORD=at-least-10-characters
   ```

2. Restart the backend and sign in.
3. To add a teammate, create an invite link in your workspace settings and send it to them. They create an account from the link, then join the workspace.

There is no public registration. Anyone who has a working invite link can create an account, so share links privately and revoke the ones you no longer need. Everyone who joins also gets a workspace of their own and can invite people to it.

**Forgotten password.** Run this in the backend container. It prints a new password:

```bash
node dist/auth/reset-local-password.js teammate@example.com
```

People who are already signed in stay signed in until their session expires.

**Limits.** A password account and a GitHub, Google, or Apple account with the same email are never merged. The desktop app, the iOS app, and `wafflebase login` cannot sign in with a password; use a browser, and an API key for the CLI.

## Set up GitHub sign-in

1. Open [GitHub Developer Settings](https://github.com/settings/developers) and click **New OAuth App**.
2. Set **Homepage URL** to your frontend URL, for example `https://app.example.com`.
3. Set **Authorization callback URL** to `https://api.example.com/auth/github/callback`.
4. Register the app, then generate a client secret.
5. Add the values to the backend configuration:

   ```env
   GITHUB_CLIENT_ID=your_client_id
   GITHUB_CLIENT_SECRET=your_client_secret
   GITHUB_CALLBACK_URL=https://api.example.com/auth/github/callback
   FRONTEND_URL=https://app.example.com
   ```

6. Restart the backend.

The sign-in page shows **Continue with GitHub**. Use a separate OAuth app for local development, with the callback `http://localhost:3000/auth/github/callback`.

## Use GitHub Enterprise

1. Create the OAuth app on your GitHub Enterprise Server instance, with the same callback URL as above.
2. Set the client ID, secret, and callback URL as for github.com.
3. Point all four endpoints at your instance:

   ```env
   GITHUB_AUTHORIZATION_URL=https://ghe.example.com/login/oauth/authorize
   GITHUB_TOKEN_URL=https://ghe.example.com/login/oauth/access_token
   GITHUB_USER_PROFILE_URL=https://ghe.example.com/api/v3/user
   GITHUB_USER_EMAIL_URL=https://ghe.example.com/api/v3/user/emails
   ```

4. Restart the backend.

Set all four. If `GITHUB_USER_EMAIL_URL` is missing, sign-in fails with `Bad credentials`; see [troubleshooting](/developers/self-hosting/troubleshooting#github-enterprise-sign-in-fails-with-bad-credentials).

## Set up Google sign-in

1. In the Google Cloud console, create an OAuth client ID of type **Web application**.
2. Add `https://api.example.com/auth/google/callback` as an authorized redirect URI.
3. Add the three values to the backend configuration:

   ```env
   GOOGLE_CLIENT_ID=your_client_id.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=your_client_secret
   GOOGLE_CALLBACK_URL=https://api.example.com/auth/google/callback
   ```

4. Restart the backend.

The sign-in page shows **Continue with Google** first, above Apple and GitHub. The desktop and iOS apps leave it out. All three variables are required. With one missing, the button does not appear and the backend logs `Google sign-in is disabled:` followed by the missing names.

![Sign-in page with Continue with GitHub and Continue with Google buttons](/images/developers/self-hosting/sign-in-providers.png)

## Set up Sign in with Apple

Sign in with Apple needs a paid Apple Developer account and an `https://` backend. Apple does not redirect to `http://`, so test locally through an HTTPS tunnel.

1. In [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/identifiers/list), register an App ID with the **Sign in with Apple** capability, or use one you have.
2. Create a **Services ID**. Turn on **Sign in with Apple**, choose that App ID as the primary App ID, add your backend domain (`api.example.com`), and add the return URL `https://api.example.com/auth/apple/callback`.
3. Under **Keys**, create a key with **Sign in with Apple** turned on for the same App ID. Download the `.p8` file; Apple lets you download it only once.
4. Add the five values to the backend configuration. The client ID is the Services ID's identifier, and the team ID is shown under **Membership details**:

   ```env
   APPLE_SIGNIN_CLIENT_ID=com.example.wafflebase.signin
   APPLE_SIGNIN_TEAM_ID=ABCDE12345
   APPLE_SIGNIN_KEY_ID=FGHIJ67890
   APPLE_SIGNIN_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"
   APPLE_SIGNIN_CALLBACK_URL=https://api.example.com/auth/apple/callback
   ```

5. Set `WAFFLEBASE_SECRETS_ENCRYPTION_KEY` (or `DATASOURCE_ENCRYPTION_KEY`) if you have not, so deleting an account can revoke its Apple sign-in. See [Configuration](/developers/self-hosting/configuration#backend-sign-in-with-apple).
6. Restart the backend.

The sign-in page shows **Continue with Apple**. All five variables are required, and the callback URL must be `https://`. Otherwise the button does not appear and the backend logs `Sign in with Apple is disabled:` followed by what is wrong.

## Serve sign-in over HTTPS

The backend decides whether its cookies are `Secure` (and use the `__Host-` prefix) in this order:

1. `COOKIE_SECURE`: `true`/`1` means secure, `false`/`0` means not secure.
2. The scheme of `GITHUB_CALLBACK_URL`: `https://` means secure.
3. With no callback URL set: secure when `NODE_ENV=production`.

To get this right:

1. Set `GITHUB_CALLBACK_URL` to the `https://` URL your users reach, even when TLS ends at a proxy.
2. If you cannot, set `COOKIE_SECURE=true`.

`GOOGLE_CALLBACK_URL` does not affect this. An HTTPS deployment that leaves `GITHUB_CALLBACK_URL` unset and uses only Google should set `COOKIE_SECURE=true`. With `NODE_ENV=production` and a non-loopback `http://` callback URL, the backend logs a warning at the first sign-in that cookies are issued without `Secure`.

## Allow CLI sign-in

`wafflebase login` signs in through the browser with GitHub. Point the CLI at your backend:

```bash
wafflebase --server https://api.example.com login
```

The backend allows CLI sign-in only when its cookies are `Secure` (an `https://` callback URL or `COOKIE_SECURE=true`) or the callback URL is loopback (`localhost`, `127.0.0.1`, `[::1]`, or a `*.localhost` name). Otherwise the backend answers `400 Command-line sign-in requires an https server`. Browser sign-in and API keys (`--api-key`) work either way; see [CLI](/developers/cli/).

## Allow desktop app sign-in

The [desktop app](/start/desktop) signs in through the system browser with GitHub, or with Apple if you [set it up](#set-up-sign-in-with-apple). It needs:

1. A Wafflebase server recent enough to offer desktop sign-in. An older server makes the app show `This server is too old for desktop sign-in`.
2. The same conditions as CLI sign-in above. Otherwise the app shows `This server has desktop sign-in turned off`.
3. A backend origin (`VITE_BACKEND_API_URL`) on `https://`, or on `http://` only at a loopback address. The app won't sign in against a plain `http://` backend elsewhere.
4. Users who enter `FRONTEND_URL` as the server address in the app. The backend redirects there after sign-in, so an alias or a `www.` variant ends the sign-in in the browser instead of the app.

The desktop app is released for macOS only for now. The server already accepts sign-in from the Windows build, which isn't released yet and finishes sign-in from the origin `http://tauri.localhost`. To refuse it ahead of time, set `WAFFLEBASE_DESKTOP_WINDOWS_ORIGIN=false`. A Windows app would then show that the server doesn't accept its sign-in; the Mac app is unaffected.

## Allow sign-in from the iOS app

The [iPhone and iPad app](/start/ios) signs in through Safari with GitHub, or with Apple if you [set it up](#set-up-sign-in-with-apple). It is off until you turn it on:

1. Meet the conditions for [CLI sign-in](#allow-cli-sign-in): an `https://` callback URL or `COOKIE_SECURE=true`.
2. Add the opt-in to the backend configuration:

   ```env
   WAFFLEBASE_MOBILE_SIGNIN=true
   ```

3. Restart the backend.

Users then choose **Change server…** in the app and enter your server's address. Until you turn it on, the app shows `This server has sign-in from the Wafflebase app turned off`; see [troubleshooting](/developers/self-hosting/troubleshooting#the-ios-app-says-sign-in-from-the-wafflebase-app-is-turned-off).

::: danger
The app receives its sign-in on the `wafflebase://` link scheme, which any app on the device can also claim. A malicious app on a user's phone could start its own sign-in and, if the user taps **Continue** on the confirmation page, receive their session. Turn this on only if your users run the iOS app.
:::

## Known limitations

- Turning `Secure` on renames the session cookies, so everyone signed in is signed out once.
- Google sign-in is browser-only. The CLI signs in with GitHub or an API key, and the desktop and iOS apps with GitHub or Apple.
- An Apple account that hides its email signs in with a relay address, which creates a separate account from the person's GitHub or Google account.
- An account created before email verification was required can be reached only through its original provider until its owner signs in with that provider once. Until then, the other provider shows "An account already exists for that email address under the other sign-in provider."

## Related

- [Configuration](/developers/self-hosting/configuration#backend-sessions-and-cookies) for token and cookie lifetimes.
- [Deploy to production](/developers/self-hosting/deploy#run-behind-a-tls-proxy) for the rest of the proxy setup.
- [Troubleshooting](/developers/self-hosting/troubleshooting) for sign-in errors.
