# 로그인 제공업체

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

Wafflebase 인스턴스에 누가 로그인할 수 있는지 구성하세요. 비밀번호 계정, 회사의 OpenID Connect 제공업체, GitHub, GitHub Enterprise Server, Google, Apple을 쓸 수 있습니다. 모두 선택 사항이며 하나 이상 켜야 합니다.

제공업체를 쓰면 사용자는 제공업체가 인증한 이메일 주소로 로그인합니다. 처음 로그인하면 계정과 첫 워크스페이스가 만들어집니다. 이메일이 같으면 어느 제공업체로 로그인해도 같은 계정으로 연결됩니다. 비밀번호 계정은 별개이며 아래에서 설명합니다.

::: info 시작하기 전에
- 백엔드의 공개 URL이 필요합니다(예: `https://api.example.com`). 로컬에서는 `http://localhost:3000`입니다.
- 변경 사항은 백엔드를 다시 시작하면 적용됩니다.
:::

## 비밀번호로 로그인하기 {#sign-in-with-a-password}

OAuth 앱 없이 Wafflebase를 운영할 때 사용하세요.

1. 백엔드 구성에 첫 계정을 추가하세요.

   ```env
   LOCAL_LOGIN_ENABLED=true
   LOCAL_ADMIN_EMAIL=you@example.com
   LOCAL_ADMIN_PASSWORD=at-least-10-characters
   ```

2. 백엔드를 다시 시작하고 로그인하세요.
3. 팀원을 추가하려면 워크스페이스 설정에서 초대 링크를 만들어 보내세요. 팀원은 링크에서 계정을 만든 다음 워크스페이스에 참여합니다.

공개 가입은 없습니다. 유효한 초대 링크가 있는 사람은 누구나 계정을 만들 수 있으므로, 링크를 비공개로 공유하고 더 이상 필요 없는 링크는 취소하세요. 참여한 사람은 모두 자기 워크스페이스도 받으며, 그 워크스페이스에 다른 사람을 초대할 수 있습니다.

**비밀번호를 잊었을 때.** 백엔드 컨테이너에서 다음 명령을 실행하세요. 새 비밀번호를 출력합니다.

```bash
node dist/auth/reset-local-password.js teammate@example.com
```

이미 로그인한 사람은 세션이 만료될 때까지 로그인 상태를 유지합니다.

**제한 사항.** 비밀번호 계정의 주소는 아무도 증명하지 않았으므로, 이메일이 같아도 OpenID Connect, GitHub, Google, Apple 계정과 합치지 않습니다. 비밀번호 계정이 있는 사람이 제공업체로 로그인하면 그 사실을 알려 주며, 계속 비밀번호를 사용해야 합니다. 데스크톱 앱, iOS 앱, `wafflebase login`은 비밀번호로 로그인할 수 없습니다. 브라우저를 사용하고, CLI에서는 API 키를 사용하세요.

## OpenID Connect로 Single Sign-On 설정하기 {#set-up-single-sign-on-with-openid-connect}

Okta, Keycloak, Microsoft Entra ID, Google Workspace 같은 회사의 ID 제공업체로 로그인하게 할 때 사용하세요. 서버마다 하나만 설정할 수 있습니다.

1. 제공업체에 기밀(confidential) **web application**을 등록하세요. 리디렉션 URI를 `https://api.example.com/auth/oidc/callback`으로 설정하세요. Docker Compose나 Helm 패키지에서는 `https://<your domain>/backend/auth/oidc/callback`입니다.
2. 백엔드 구성에 값을 추가하세요.

   ```env
   OIDC_ISSUER=https://id.example.com
   OIDC_CLIENT_ID=your_client_id
   OIDC_CLIENT_SECRET=your_client_secret
   OIDC_CALLBACK_URL=https://api.example.com/auth/oidc/callback
   OIDC_PROVIDER_NAME=Example ID
   ```

   Docker Compose에서는 `backend.env`에 넣으세요. Helm에서는 `backend.extraEnv`와 `backend.extraEnvFrom`을 사용하세요.

3. 백엔드를 다시 시작하세요.

로그인 페이지 맨 위에 **Example ID 계정으로 계속하기**가 표시됩니다. `OIDC_ISSUER`는 `https://`여야 하고, 제공업체의 `/.well-known/openid-configuration`에 있는 발급자와 정확히 같아야 합니다. 값이 없거나 잘못되면 버튼이 나타나지 않고 백엔드가 `OIDC sign-in is disabled:`와 이유를 로그에 기록합니다.

계정은 제공업체에 있는 그 사람의 ID에 연결되므로 이메일이 바뀌어도 계정이 유지됩니다. 처음 로그인할 때는 제공업체가 인증된 이메일이라고 알려 준 경우에만 기존 계정이 열립니다.

**Microsoft Entra ID.** 테넌트 자체의 발급자 `https://login.microsoftonline.com/<tenant-id>/v2.0`을 사용하세요. `common`과 `organizations` 엔드포인트는 동작하지 않습니다. Entra ID는 이메일 인증 여부를 알려 주지 않으므로 다음도 설정하세요.

```env
OIDC_TRUST_EMAIL=true
```

::: danger 위험
`OIDC_TRUST_EMAIL`은 관리자가 이메일 주소를 지정하는 경우에만 설정하세요. 사용자가 주소를 직접 정할 수 있으면 누군가 동료의 주소를 입력해 그 계정을 열 수 있습니다. 또한 `SIGNUP_ALLOWED_DOMAINS`에서도 이 주소를 인증된 주소로 취급합니다.
:::

**제한 사항.** 브라우저에서만 동작합니다. 데스크톱 앱, iOS 앱, `wafflebase login`에서는 쓸 수 없으므로 CLI에서는 API 키를 사용하세요. 클라이언트나 발급자를 바꾸면 제공업체에 있는 모든 사람의 ID가 바뀔 수 있습니다. 그 뒤 "이 이메일 주소의 계정은 다른 사용자에게 연결되어 있습니다"가 표시되면 `UserIdentity` 테이블에서 이전 발급자의 행을 삭제하고 다시 로그인하게 하세요.

## 가입할 수 있는 사람 제한하기 {#limit-who-can-sign-up}

기본적으로 설정한 제공업체로 로그인할 수 있는 사람은 누구나 계정을 받습니다. 제한하려면 하나 또는 둘 다 설정하세요.

```env
SIGNUP_ALLOWED_DOMAINS=example.com,example.org
SIGNUP_MODE=invite
```

| 설정 | 계정을 만들 수 있는 사람 |
|---------|---------------------------|
| `SIGNUP_ALLOWED_DOMAINS` | 나열한 도메인의 인증된 이메일이 있는 사람과 유효한 초대 링크가 있는 사람 |
| `SIGNUP_MODE=invite` | 유효한 초대 링크가 있는 사람만 |
| 둘 다 | `SIGNUP_ALLOWED_DOMAINS`만 설정했을 때와 같음 |

- 도메인은 정확히 일치해야 합니다. `example.com`에는 `sub.example.com`이 포함되지 않습니다.
- 이미 계정이 있는 사람은 언제나 로그인할 수 있습니다.
- 초대 링크가 있으면 브라우저에서 먼저 링크를 열고 거기에서 로그인하세요. 데스크톱 앱, iOS 앱, `wafflebase login`으로 처음 로그인할 때는 초대를 쓸 수 없습니다.
- 값이 올바르지 않으면 백엔드가 시작되지 않습니다.

그 밖의 사람에게는 "이 서버에서는 계정을 만들 수 있는 사람이 제한되어 있습니다."가 표시됩니다.

## 계정 정지하기 {#suspend-an-account}

누군가 조직을 떠나면 계정을 정지하세요. 바로 적용되며 아무것도 삭제되지 않습니다.

1. 내 사용자 ID가 [`WAFFLEBASE_ADMIN_IDS`](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md#backend-templates)에 있는지 확인하세요.
2. 계정 메뉴를 열고 **계정**을 선택하거나 `/admin/accounts`로 이동하세요.
3. 해당 사용자를 검색한 다음 **정지**를 클릭하고 확정하세요.

그 사용자는 모든 곳에서 로그아웃되고 다시 로그인할 수 없습니다. API 키, 연결된 앱, 봇도 동작을 멈춥니다. 소유한 문서와 공유한 링크는 그대로 유지됩니다. 되돌리려면 같은 페이지에서 **복원**을 클릭하세요.

자기 자신은 정지할 수 없습니다. 열려 있던 문서는 멈추기까지 몇 초 걸릴 수 있으며, [Yorkie 인증 웹훅](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md#turn-on-per-document-access-control)을 등록하고 적용한 경우에만 멈춥니다.

## GitHub 로그인 설정하기 {#set-up-github-sign-in}

1. [GitHub Developer Settings](https://github.com/settings/developers)를 열고 **New OAuth App**을 클릭하세요.
2. **Homepage URL**을 프런트엔드 URL로 설정하세요(예: `https://app.example.com`).
3. **Authorization callback URL**을 `https://api.example.com/auth/github/callback`으로 설정하세요.
4. 앱을 등록한 다음 클라이언트 시크릿을 생성하세요.
5. 백엔드 구성에 값을 추가하세요.

   ```env
   GITHUB_CLIENT_ID=your_client_id
   GITHUB_CLIENT_SECRET=your_client_secret
   GITHUB_CALLBACK_URL=https://api.example.com/auth/github/callback
   FRONTEND_URL=https://app.example.com
   ```

6. 백엔드를 다시 시작하세요.

로그인 페이지에 **GitHub로 계속하기**가 표시됩니다. 로컬 개발에는 콜백이 `http://localhost:3000/auth/github/callback`인 별도 OAuth 앱을 사용하세요.

## GitHub Enterprise 사용하기 {#use-github-enterprise}

1. GitHub Enterprise Server 인스턴스에서 위와 같은 콜백 URL로 OAuth 앱을 만드세요.
2. github.com과 같은 방법으로 클라이언트 ID, 시크릿, 콜백 URL을 설정하세요.
3. 엔드포인트 네 개가 모두 인스턴스를 가리키게 하세요.

   ```env
   GITHUB_AUTHORIZATION_URL=https://ghe.example.com/login/oauth/authorize
   GITHUB_TOKEN_URL=https://ghe.example.com/login/oauth/access_token
   GITHUB_USER_PROFILE_URL=https://ghe.example.com/api/v3/user
   GITHUB_USER_EMAIL_URL=https://ghe.example.com/api/v3/user/emails
   ```

4. 백엔드를 다시 시작하세요.

네 개를 모두 설정하세요. `GITHUB_USER_EMAIL_URL`이 없으면 `Bad credentials`와 함께 로그인에 실패합니다. [문제 해결](https://wafflebase.io/docs/ko/developers/self-hosting/troubleshooting.md#github-enterprise-sign-in-fails-with-bad-credentials)을 참고하세요.

## Google 로그인 설정하기 {#set-up-google-sign-in}

1. Google Cloud 콘솔에서 **Web application** 유형의 OAuth 클라이언트 ID를 만드세요.
2. `https://api.example.com/auth/google/callback`을 승인된 리디렉션 URI로 추가하세요.
3. 백엔드 구성에 값 세 개를 추가하세요.

   ```env
   GOOGLE_CLIENT_ID=your_client_id.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=your_client_secret
   GOOGLE_CALLBACK_URL=https://api.example.com/auth/google/callback
   ```

4. 백엔드를 다시 시작하세요.

로그인 페이지에서 **Google로 계속하기**가 Apple과 GitHub보다 위에 먼저 표시됩니다. 데스크톱 앱과 iOS 앱에는 표시되지 않습니다. 변수 세 개가 모두 필요합니다. 하나라도 없으면 버튼이 나타나지 않고 백엔드가 `Google sign-in is disabled:`와 빠진 이름을 로그에 기록합니다.

![Google로 계속하기 버튼이 GitHub로 계속하기 버튼 위에 있는 로그인 페이지](https://wafflebase.io/docs/images/developers/self-hosting/sign-in-providers.png)

## Apple로 로그인 설정하기 {#set-up-sign-in-with-apple}

Apple로 로그인을 쓰려면 유료 Apple Developer 계정과 `https://` 백엔드가 필요합니다. Apple은 `http://`로 리디렉션하지 않으므로 로컬에서는 HTTPS 터널로 테스트하세요.

1. [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/identifiers/list)에서 **Sign in with Apple** 기능이 있는 App ID를 등록하거나 기존 App ID를 사용하세요.
2. **Services ID**를 만드세요. **Sign in with Apple**을 켜고, 그 App ID를 기본 App ID로 선택하고, 백엔드 도메인(`api.example.com`)과 반환 URL `https://api.example.com/auth/apple/callback`을 추가하세요.
3. **Keys**에서 같은 App ID에 **Sign in with Apple**을 켠 키를 만드세요. `.p8` 파일을 다운로드하세요. Apple에서는 한 번만 다운로드할 수 있습니다.
4. 백엔드 구성에 값 다섯 개를 추가하세요. 클라이언트 ID는 Services ID의 식별자이고, 팀 ID는 **Membership details**에 표시됩니다.

   ```env
   APPLE_SIGNIN_CLIENT_ID=com.example.wafflebase.signin
   APPLE_SIGNIN_TEAM_ID=ABCDE12345
   APPLE_SIGNIN_KEY_ID=FGHIJ67890
   APPLE_SIGNIN_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"
   APPLE_SIGNIN_CALLBACK_URL=https://api.example.com/auth/apple/callback
   ```

5. 아직 설정하지 않았다면 `WAFFLEBASE_SECRETS_ENCRYPTION_KEY`(또는 `DATASOURCE_ENCRYPTION_KEY`)를 설정하세요. 계정을 삭제할 때 Apple 로그인을 취소하는 데 필요합니다. [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md#backend-sign-in-with-apple)을 참고하세요.
6. 백엔드를 다시 시작하세요.

로그인 페이지에 **Apple로 계속하기**가 표시됩니다. 변수 다섯 개가 모두 필요하고 콜백 URL은 `https://`여야 합니다. 그렇지 않으면 버튼이 나타나지 않고 백엔드가 `Sign in with Apple is disabled:`와 문제를 로그에 기록합니다.

## HTTPS로 로그인 제공하기 {#serve-sign-in-over-https}

백엔드는 다음 순서로 쿠키를 `Secure`로 만들지(그리고 `__Host-` 접두사를 쓸지) 정합니다.

1. `COOKIE_SECURE`: `true`/`1`이면 보안, `false`/`0`이면 비보안입니다.
2. `GITHUB_CALLBACK_URL`의 스킴: `https://`면 보안입니다.
3. 콜백 URL이 없을 때: `NODE_ENV=production`이면 보안입니다.

올바르게 설정하려면 다음과 같이 하세요.

1. TLS가 프록시에서 끝나더라도 `GITHUB_CALLBACK_URL`을 사용자가 접속하는 `https://` URL로 설정하세요.
2. 그럴 수 없으면 `COOKIE_SECURE=true`를 설정하세요.

`GOOGLE_CALLBACK_URL`은 여기에 영향을 주지 않습니다. `GITHUB_CALLBACK_URL`을 설정하지 않고 Google만 쓰는 HTTPS 배포에서는 `COOKIE_SECURE=true`를 설정하세요. `NODE_ENV=production`인데 콜백 URL이 루프백이 아닌 `http://`면, 첫 로그인 때 백엔드가 쿠키를 `Secure` 없이 발급한다는 경고를 기록합니다.

## CLI 로그인 허용하기 {#allow-cli-sign-in}

`wafflebase login`은 브라우저에서 GitHub로 로그인합니다. CLI가 백엔드를 가리키게 하세요.

```bash
wafflebase --server https://api.example.com login
```

백엔드는 쿠키가 `Secure`이거나(`https://` 콜백 URL 또는 `COOKIE_SECURE=true`) 콜백 URL이 루프백(`localhost`, `127.0.0.1`, `[::1]`, `*.localhost` 이름)일 때만 CLI 로그인을 허용합니다. 그렇지 않으면 백엔드가 `400 Command-line sign-in requires an https server`로 응답합니다. 브라우저 로그인과 API 키(`--api-key`)는 어느 쪽이든 동작합니다. [CLI](https://wafflebase.io/docs/ko/developers/cli/index.md)를 참고하세요.

## 데스크톱 앱 로그인 허용하기 {#allow-desktop-app-sign-in}

[데스크톱 앱](https://wafflebase.io/docs/ko/start/desktop.md)은 시스템 브라우저에서 GitHub로 로그인하며, [설정했다면](#set-up-sign-in-with-apple) Apple로도 로그인합니다. 다음이 필요합니다.

1. 데스크톱 로그인을 지원하는 최신 Wafflebase 서버. 이전 서버에서는 앱에 `This server is too old for desktop sign-in`이 표시됩니다.
2. 위의 CLI 로그인과 같은 조건. 충족하지 않으면 앱에 `This server has desktop sign-in turned off`가 표시됩니다.
3. `https://`인 백엔드 오리진(`VITE_BACKEND_API_URL`). `http://`는 루프백 주소에서만 됩니다. 그 밖의 일반 `http://` 백엔드에는 앱이 로그인하지 않습니다.
4. 앱에서 서버 주소로 `FRONTEND_URL`을 입력하는 사용자. 백엔드가 로그인 후 그 주소로 리디렉션하므로, 별칭이나 `www.`가 붙은 주소를 쓰면 로그인이 앱이 아니라 브라우저에서 끝납니다.

데스크톱 앱은 지금은 macOS용만 출시되어 있습니다. 서버는 아직 출시되지 않은 Windows 빌드의 로그인을 이미 받으며, 이 빌드는 `http://tauri.localhost` 오리진에서 로그인을 마칩니다. 미리 거부하려면 `WAFFLEBASE_DESKTOP_WINDOWS_ORIGIN=false`를 설정하세요. 이때 Windows 앱에는 서버가 로그인을 받지 않는다고 표시되며, Mac 앱은 영향을 받지 않습니다.

## iOS 앱 로그인 허용하기 {#allow-sign-in-from-the-ios-app}

[iPhone 및 iPad 앱](https://wafflebase.io/docs/ko/start/ios.md)은 Safari에서 GitHub로 로그인하며, [설정했다면](#set-up-sign-in-with-apple) Apple로도 로그인합니다. 직접 켜기 전까지 꺼져 있습니다.

1. `https://` 콜백 URL이나 `COOKIE_SECURE=true`로 [CLI 로그인](#allow-cli-sign-in) 조건을 충족하세요.
2. 백엔드 구성에 사용 설정을 추가하세요.

   ```env
   WAFFLEBASE_MOBILE_SIGNIN=true
   ```

3. 백엔드를 다시 시작하세요.

이제 사용자가 앱에서 **서버 변경…** 메뉴를 선택하고 서버 주소를 입력합니다. 켜기 전에는 앱에 `This server has sign-in from the Wafflebase app turned off`가 표시됩니다. [문제 해결](https://wafflebase.io/docs/ko/developers/self-hosting/troubleshooting.md#the-ios-app-says-sign-in-from-the-wafflebase-app-is-turned-off)을 참고하세요.

::: danger 위험
앱은 `wafflebase://` 링크 스킴으로 로그인 결과를 받는데, 기기의 다른 앱도 이 스킴을 등록할 수 있습니다. 사용자 휴대폰의 악성 앱이 자체 로그인을 시작하고 사용자가 확인 페이지에서 **Continue**를 탭하면, 그 앱이 사용자의 세션을 받을 수 있습니다. 사용자가 iOS 앱을 쓰는 경우에만 켜세요.
:::

## 알려진 제한 사항 {#known-limitations}

- `Secure`를 켜면 세션 쿠키 이름이 바뀌므로, 로그인한 모든 사람이 한 번 로그아웃됩니다.
- Google과 OpenID Connect 로그인은 브라우저 전용입니다. CLI는 GitHub나 API 키로, 데스크톱 앱과 iOS 앱은 GitHub나 Apple로 로그인합니다.
- 이메일을 숨긴 Apple 계정은 릴레이 주소로 로그인하므로 그 사람의 GitHub나 Google 계정과 별개의 계정이 만들어집니다.
- 이메일 인증이 필수가 되기 전에 만든 계정은 소유자가 원래 제공업체로 한 번 로그인할 때까지 그 제공업체로만 접근할 수 있습니다. 그 전에는 다른 제공업체를 쓰면 "이 이메일 주소로 다른 로그인 제공업체에 가입된 계정이 이미 있습니다."가 표시됩니다.

## 관련 문서 {#related}

- [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md#backend-sessions-and-cookies): 토큰과 쿠키 유효 기간을 설정합니다.
- [프로덕션에 배포하기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md#run-behind-a-tls-proxy): 나머지 프록시 설정을 설명합니다.
- [문제 해결](https://wafflebase.io/docs/ko/developers/self-hosting/troubleshooting.md): 로그인 오류를 고칩니다.
