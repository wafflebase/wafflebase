# 문제 해결

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

Wafflebase를 직접 운영할 때 가장 흔히 만나는 오류를 고치세요. 메시지나 증상을 찾은 다음 해결 방법을 순서대로 시도하세요.

## `JWT_SECRET is required` {#jwt-secret-is-required}

**의미:** `JWT_SECRET`을 설정하지 않아 백엔드가 시작할 때 종료됩니다.

**해결 방법:**

1. `packages/backend/.env`나 컨테이너 환경에 `JWT_SECRET`을 설정하세요.
2. 백엔드를 다시 시작하세요.

## 백엔드 로그에 `Nobody can sign in`이 표시됩니다 {#the-backend-logs-nobody-can-sign-in}

**의미:** 구성된 로그인 방법이 없습니다. 0.7.4 이전 버전에서는 백엔드가 `OAuth2Strategy requires a clientID option`과 함께 여기서 멈췄습니다.

**해결 방법:**

1. [비밀번호 계정](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#sign-in-with-a-password)을 켜거나 [GitHub 로그인을 설정](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#set-up-github-sign-in)하세요.
2. 백엔드를 다시 시작하세요.

## 앱은 열리지만 다른 사람은 로그인과 동기화에 실패합니다 {#the-app-loads-but-sign-in-and-sync-fail-for-everyone-else}

**의미:** 자체 URL 없이 프런트엔드를 빌드해서, 브라우저가 각자의 컴퓨터에 있는 `http://localhost:3000`과 `http://localhost:8080`을 호출합니다.

**해결 방법:**

1. 앱 빌드에서 `localhost:3000`을 검색하세요: `grep -rl --exclude-dir=docs 'localhost:3000' packages/frontend/dist`. 결과가 하나라도 나오면 기본값으로 빌드한 것입니다.
2. `packages/frontend/.env.production.local`이나 빌드 명령에 `VITE_BACKEND_API_URL`과 `VITE_YORKIE_RPC_ADDR`을 설정하세요. `.env.local`은 사용하지 마세요.
3. 다시 빌드하고 배포하세요. [프런트엔드 빌드하기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md#build-the-frontend)를 참고하세요.

## "로그인 링크가 만료되었거나…"와 함께 로그인 페이지로 돌아옵니다 {#sign-in-returns-to-the-login-page-with-that-sign-in-link-expired}

**의미:** 브라우저가 로그인 상태 쿠키를 버렸습니다. 일반 `http` 오리진에서 `Secure` 쿠키를 쓰거나 다른 탭에서 로그인을 시작한 경우가 대부분입니다.

**해결 방법:**

1. 탭 하나에서 다시 로그인하세요.
2. `GITHUB_CALLBACK_URL`이 사용자가 실제로 접속하는 스킴을 쓰는지 확인하세요. 일반 `http`라면 `http://`로 시작해야 합니다.
3. `COOKIE_SECURE=true`를 설정했다면 사이트를 실제로 `https`로 제공하는지 확인하세요.
4. `FRONTEND_URL`이 프런트엔드 오리진과 정확히 일치하는지 확인하세요.

## 세션 쿠키가 `Secure` 없이 발급된다고 로그에 표시됩니다 {#the-log-says-session-cookies-are-issued-without-secure}

**의미:** `NODE_ENV=production`인데 `GITHUB_CALLBACK_URL`이 루프백이 아닌 `http://`입니다. 세션 쿠키가 보호되지 않은 채 전송됩니다.

**해결 방법:**

1. `GITHUB_CALLBACK_URL`을 사용자가 접속하는 `https://` URL로 설정하세요.
2. TLS가 프록시에서 끝나고 URL을 바꿀 수 없으면 `COOKIE_SECURE=true`를 설정하세요.

## `Command-line sign-in requires an https server` {#command-line-sign-in-requires-an-https-server}

**의미:** 백엔드가 HTTPS로 제공되는지 알 수 없어 `wafflebase login`을 거부합니다.

**해결 방법:**

1. `GITHUB_CALLBACK_URL`을 `https://` URL로 설정하거나, TLS 프록시 뒤라면 `COOKIE_SECURE=true`를 설정하세요.
2. 또는 API 키로 CLI에 로그인하세요. [CLI](https://wafflebase.io/docs/ko/developers/cli/index.md)를 참고하세요.

## GitHub Enterprise 로그인이 `Bad credentials`로 실패합니다 {#github-enterprise-sign-in-fails-with-bad-credentials}

**의미:** 이메일 조회 요청이 자체 인스턴스가 아니라 github.com으로 갔습니다.

**해결 방법:**

1. `GITHUB_USER_EMAIL_URL`을 포함해 GitHub Enterprise URL 네 개를 모두 설정하세요. [GitHub Enterprise 사용하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#use-github-enterprise)를 참고하세요.
2. 백엔드를 다시 시작하세요.

## Google 버튼이 나타나지 않습니다 {#the-google-button-does-not-appear}

**의미:** Google 로그인에는 `GOOGLE_*` 변수 세 개가 모두 필요합니다. 백엔드가 `Google sign-in is disabled:`와 빠진 이름을 로그에 기록합니다.

**해결 방법:**

1. `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`을 설정하세요.
2. 백엔드를 다시 시작하고 로그인 페이지를 새로고침하세요.

## Single Sign-On이 오류와 함께 로그인 페이지로 돌아옵니다 {#single-sign-on-returns-to-the-login-page-with-an-error}

**의미:** 페이지의 메시지로 어느 단계가 실패했는지 알 수 있습니다. 백엔드는 `OIDC sign-in could not start:`나 `OIDC sign-in failed:`를 오류 코드와 함께 기록합니다.

**해결 방법:**

1. "지금은 로그인 서비스에 연결할 수 없습니다": 백엔드가 `<OIDC_ISSUER>/.well-known/openid-configuration`을 열 수 있는지, 그 안의 `issuer`가 `OIDC_ISSUER`와 같은지 확인하세요. 제공업체가 복구되면 다시 시작할 필요가 없습니다.
2. "로그인을 확인하지 못했습니다": 클라이언트 시크릿이 맞는지, 제공업체에 `OIDC_CALLBACK_URL`이 정확히 등록되어 있는지, 서버 시계가 맞는지 확인하세요.
3. "이 계정에는 인증된 이메일 주소가 없습니다": 제공업체에서 주소를 인증하세요. Microsoft Entra ID라면 [`OIDC_TRUST_EMAIL`](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#set-up-single-sign-on-with-openid-connect)을 참고하세요.

## Google 로그인이 `redirect_uri_mismatch`로 실패합니다 {#google-sign-in-fails-with-redirect-uri-mismatch}

**의미:** `GOOGLE_CALLBACK_URL`이 Google OAuth 클라이언트의 승인된 리디렉션 URI와 정확히 일치하지 않습니다.

**해결 방법:**

1. 스킴과 경로를 포함해 `GOOGLE_CALLBACK_URL`을 클라이언트의 승인된 리디렉션 URI에 복사하세요.
2. Google이 변경 사항을 저장한 뒤 다시 시도하세요.

## Apple 버튼이 나타나지 않습니다 {#the-apple-button-does-not-appear}

**의미:** Apple로 로그인에는 `APPLE_SIGNIN_*` 변수 다섯 개와 `https://` 콜백 URL이 모두 필요합니다. 백엔드가 `Sign in with Apple is disabled:`와 문제를 로그에 기록합니다.

**해결 방법:**

1. `APPLE_SIGNIN_CLIENT_ID`, `APPLE_SIGNIN_TEAM_ID`, `APPLE_SIGNIN_KEY_ID`, `APPLE_SIGNIN_PRIVATE_KEY`, `APPLE_SIGNIN_CALLBACK_URL`을 설정하세요. [Apple로 로그인 설정하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#set-up-sign-in-with-apple)를 참고하세요.
2. `APPLE_SIGNIN_CALLBACK_URL`이 `https://`로 시작하는지 확인하세요.
3. 백엔드를 다시 시작하고 로그인 페이지를 새로고침하세요.

## iOS 앱에 Wafflebase 앱 로그인이 꺼져 있다고 표시됩니다 {#the-ios-app-says-sign-in-from-the-wafflebase-app-is-turned-off}

**의미:** [iOS 앱](https://wafflebase.io/docs/ko/start/ios.md)에 `This server has sign-in from the Wafflebase app turned off`가 표시됩니다. 백엔드에 `WAFFLEBASE_MOBILE_SIGNIN=true`를 설정하지 않았거나, 백엔드가 HTTPS로 제공되는지 알 수 없습니다.

**해결 방법:**

1. `WAFFLEBASE_MOBILE_SIGNIN=true`를 설정하세요. 먼저 [iOS 앱 로그인 허용하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#allow-sign-in-from-the-ios-app)의 보안 설명을 읽으세요.
2. `GITHUB_CALLBACK_URL`을 `https://` URL로 설정하거나, TLS 프록시 뒤라면 `COOKIE_SECURE=true`를 설정하세요.
3. 백엔드를 다시 시작한 다음 앱에서 다시 로그인하세요.

## iOS 앱에 서버가 Apple로 로그인을 제공하지 않는다고 표시됩니다 {#the-ios-app-says-the-server-does-not-offer-sign-in-with-apple}

**의미:** 앱에 `This server does not offer Sign in with Apple to the Wafflebase app`이 표시됩니다. Apple로 로그인을 설정하지 않았거나 iOS 앱 로그인이 꺼져 있습니다.

**해결 방법:**

1. [Apple로 로그인을 설정](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#set-up-sign-in-with-apple)하세요.
2. 위 항목의 방법으로 iOS 앱 로그인을 고치세요.
3. 백엔드를 다시 시작하세요. 그동안 사용자는 GitHub로 로그인할 수 있습니다.

## iOS 앱에 서버가 너무 오래되어 모바일 로그인을 할 수 없다고 표시됩니다 {#the-ios-app-says-the-server-is-too-old-for-mobile-sign-in}

**의미:** 앱에 `This server is too old for mobile sign-in`이 표시됩니다. 백엔드가 iOS 앱 로그인을 지원하기 전 버전입니다.

**해결 방법:**

1. 백엔드를 현재 릴리스로 업그레이드하세요. [프로덕션에 배포하기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md)를 참고하세요.
2. `WAFFLEBASE_MOBILE_SIGNIN=true`를 설정하고 백엔드를 다시 시작하세요.

## 새 배포에서 업로드가 실패합니다 {#uploads-fail-on-a-new-deployment}

**의미:** `NODE_ENV=production`에서는 저장소 기본값이 없으므로 백엔드에 엔드포인트, 버킷, 키가 없습니다. 시작 로그에 버킷 경고가 표시됩니다.

**해결 방법:**

1. `FILE_STORAGE_*` 연결 변수 다섯 개와 `IMAGE_STORAGE_*` 연결 변수 다섯 개를 모두 설정하세요. [Blob 저장소 설정하기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md#set-up-blob-storage)를 참고하세요.
2. 버킷을 만들거나 자격 증명에 `s3:CreateBucket`을 주세요.
3. 백엔드를 다시 시작하고 로그에 버킷 경고가 있는지 확인하세요.

## 큰 업로드가 `413`이나 `File too large`로 실패합니다 {#large-uploads-fail-with-413-or-file-too-large}

**의미:** 파일이 제한(파일 100MB, 이미지 파일 25MB, 문서에 삽입한 이미지 10MB)을 넘었거나 프록시의 본문 제한이 더 낮습니다. 백엔드는 `413`으로 응답하며, 25MB에서 100MB 사이의 이미지 파일에는 `400 File too large (max 25 MB)`로 응답합니다.

**해결 방법:**

1. 파일 크기를 [제한](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md#set-up-blob-storage)과 비교하세요.
2. 프록시의 요청 본문 제한을 100MB 이상으로 늘리세요.
3. API로 인라인 이미지가 있는 큰 파일을 가져온다면 `BACKEND_JSON_BODY_LIMIT`을 늘리세요.

## 데이터베이스 연결 저장이 서버 오류로 실패합니다 {#saving-a-database-connection-fails-with-a-server-error}

**의미:** `DATASOURCE_ENCRYPTION_KEY`가 없거나 올바르지 않습니다. 백엔드 로그에 `DATASOURCE_ENCRYPTION_KEY environment variable is required`가 표시되며, 길이나 문자가 잘못되었으면 `DATASOURCE_ENCRYPTION_KEY must be a 64-character hex string (32 bytes)`가 표시됩니다. 앱의 나머지 부분은 동작합니다.

**해결 방법:**

1. `openssl rand -hex 32`로 키를 생성해 설정하세요.
2. 백엔드를 다시 시작하세요.

## 인터넷에 연결되지 않은 서버에서 레이크하우스 읽기가 실패합니다 {#lakehouse-reads-fail-on-a-server-without-internet-access}

**의미:** DuckDB가 확장을 다운로드하지 못했습니다.

**해결 방법:**

1. 확장이 이미 들어 있는 프로덕션 이미지를 사용하세요.
2. 또는 확장을 디렉터리에 복사하고 `LAKEHOUSE_DUCKDB_EXTENSION_DIR`을 설정하세요. [인터넷 없이 레이크하우스 실행하기](https://wafflebase.io/docs/ko/developers/self-hosting/optional-features.md#run-the-lakehouse-without-internet-access)를 참고하세요.

## 레이크하우스 연결에 엔드포인트가 `is not allowed by the server`라고 표시됩니다 {#a-lakehouse-connection-says-the-endpoint-is-not-allowed-by-the-server}

**의미:** 맞춤 엔드포인트나 카탈로그가 `LAKEHOUSE_ALLOWED_ENDPOINTS`에 없습니다.

**해결 방법:**

1. `https://s3.example.com` 같은 정확한 오리진을 `LAKEHOUSE_ALLOWED_ENDPOINTS`에 추가하세요.
2. 백엔드를 다시 시작하세요.

## 로그에 `SHADOW mode`가 표시됩니다 {#the-log-says-shadow-mode}

**의미:** `YORKIE_AUTH_WEBHOOK_ENFORCE=false`가 설정되어 있습니다. 액세스 결정을 기록하지만 모든 요청을 허용합니다.

**해결 방법:**

1. `YORKIE_AUTH_WEBHOOK_ENFORCE` 설정을 해제하세요.
2. 백엔드를 다시 시작하고 로그에 `enforcing per-document access`가 있는지 확인하세요.

## 뷰어가 문서를 편집할 수 있습니다 {#viewers-can-edit-documents}

**의미:** Yorkie 인증 웹훅을 등록하지 않았거나 백엔드가 섀도 모드입니다.

**해결 방법:**

1. 웹훅 메서드를 등록하세요. [문서별 액세스 제어 켜기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md#turn-on-per-document-access-control)를 참고하세요.
2. `YORKIE_SECRET_KEY`가 설정되어 있고 로그에 `SHADOW mode`가 없는지 확인하세요.

## 아무도 버전 이름을 지정할 수 없습니다 {#naming-a-version-fails-for-everyone}

**의미:** Yorkie 인증 웹훅에 `CreateRevision`이 등록되어 있습니다.

**해결 방법:**

1. 등록을 제거하세요: `yorkie project update <project> --auth-webhook-method-rm CreateRevision`.

## 문서 목록이 마지막 편집순으로 정렬되지 않습니다 {#the-documents-list-does-not-sort-by-last-edit}

**의미:** Yorkie 이벤트 웹훅을 등록하지 않았거나, `YORKIE_SECRET_KEY`가 없어 백엔드가 웹훅을 거부합니다.

**해결 방법:**

1. `YORKIE_SECRET_KEY`를 설정하세요.
2. 이벤트 웹훅을 등록하세요. [문서 목록을 마지막 편집순으로 유지하기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md#keep-the-documents-list-in-edit-order)를 참고하세요.

## 공개 템플릿 갤러리가 열리지 않습니다 {#the-public-template-gallery-stays-closed}

**의미:** 공개 갤러리에 제출하려면 관리자와 `YORKIE_AUTH_WEBHOOK_ENFORCE=true`가 필요합니다.

**해결 방법:**

1. `WAFFLEBASE_ADMIN_IDS`에 사용자 ID를 하나 이상 설정하세요. 이전의 `WAFFLEBASE_TEMPLATE_REVIEWER_IDS`는 더 이상 읽지 않습니다.
2. 정확히 `YORKIE_AUTH_WEBHOOK_ENFORCE=true`로 설정하세요.
3. 백엔드를 다시 시작하세요. [공개 템플릿 갤러리 열기](https://wafflebase.io/docs/ko/developers/self-hosting/optional-features.md#open-the-public-template-gallery)를 참고하세요.

## 새로고침해야 채팅 메시지가 나타납니다 {#chat-messages-appear-only-after-a-refresh}

**의미:** 실시간 채팅과 알림 벨 업데이트가 브라우저에 도달하지 않습니다. 프록시가 이벤트 스트림을 버퍼링하거나, 백엔드의 `LISTEN` 연결이 트랜잭션 모드 풀러를 거치고 있습니다. 풀러는 레플리카 사이의 업데이트를 버립니다. 풀러가 원인이면 백엔드 로그에 `chat LISTEN probe did not round-trip`이 표시됩니다.

**해결 방법:**

1. 프록시에서 `/chat/stream`과 `/notifications/stream`의 응답 버퍼링을 끄고 읽기 제한 시간을 늘리세요. [TLS 프록시 뒤에서 실행하기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md#run-behind-a-tls-proxy)를 참고하세요.
2. `DATABASE_URL`이 PgBouncer나 다른 트랜잭션 모드 풀러를 거치면 `CHAT_LISTEN_DATABASE_URL`을 직접 PostgreSQL 연결로 설정하세요.
3. 백엔드를 다시 시작하세요.

## 그래도 해결되지 않으면 {#still-stuck}

백엔드 로그에서 시작한 뒤 처음 나온 오류를 확인한 다음 [GitHub](https://github.com/wafflebase/wafflebase/issues)에서 이슈를 검색하거나 새로 만드세요. 메시지, 배포 방법, 켜 둔 선택 기능을 함께 적으세요.

## 관련 문서 {#related}

- [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md): 모든 변수와 기본값을 확인합니다.
- [프로덕션에 배포하기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md): 전체 설정을 설명합니다.
- [로그인 제공업체](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md): OAuth와 쿠키 설정을 다룹니다.
