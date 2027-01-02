# 구성

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

Wafflebase 배포가 읽는 모든 환경 변수를 기능별로 정리했습니다.

**규칙.** 백엔드 변수는 `packages/backend/.env`나 컨테이너 환경에 넣으며, 프로세스가 시작할 때 읽습니다. 프런트엔드 `VITE_*` 변수는 빌드할 때 번들에 포함되므로, 파일을 제공하는 서버에 설정해도 효과가 없습니다. 백엔드는 시작할 때 전체 구성을 검증하지 않습니다. `JWT_SECRET`이 없거나 `AUDIT_LOG_RETENTION_DAYS`가 잘못된 경우에만 시작이 중단됩니다. 다른 값은 대부분 그 값을 읽는 기능이 처음 실행될 때 실패합니다.

## 백엔드: 필수 {#backend-required}

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `DATABASE_URL` | 예 | 없음 | PostgreSQL 연결 문자열 |
| `JWT_SECRET` | 예 | 없음 | 액세스 토큰과 Yorkie 인증 토큰에 서명합니다. `JWT_REFRESH_SECRET`을 설정하지 않으면 갱신 토큰에도 서명합니다. 없으면 백엔드가 `JWT_SECRET is required`와 함께 종료됩니다 |
| `GITHUB_CLIENT_ID` | GitHub 로그인에 필요 | 없음 | GitHub OAuth 앱 클라이언트 ID. 이 값과 시크릿이 없으면 GitHub 로그인이 꺼집니다 |
| `GITHUB_CLIENT_SECRET` | GitHub 로그인에 필요 | 없음 | GitHub OAuth 앱 클라이언트 시크릿 |
| `GITHUB_CALLBACK_URL` | GitHub 로그인에 필요 | 없음 | `https://<backend>/auth/github/callback`. 이 값의 스킴으로 쿠키의 `Secure` 여부도 정합니다. [HTTPS로 로그인 제공하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#serve-sign-in-over-https)를 참고하세요 |
| `FRONTEND_URL` | 예 | 없음 | 프런트엔드의 공개 오리진. CORS 오리진이자 로그인 후 리디렉션할 대상입니다 |

## 백엔드: 비밀번호 계정 {#backend-password-accounts}

OAuth 앱이 없는 인스턴스에 사용합니다. [비밀번호로 로그인하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#sign-in-with-a-password)를 참고하세요.

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `LOCAL_LOGIN_ENABLED` | 아니요 | 꺼짐 | `true`면 이메일과 비밀번호 계정을 켭니다 |
| `LOCAL_ADMIN_EMAIL` | 아니요 | 없음 | 첫 계정의 이메일. 이 주소를 쓰는 사람이 없으면 시작할 때 계정을 만듭니다 |
| `LOCAL_ADMIN_PASSWORD` | `LOCAL_ADMIN_EMAIL`을 쓸 때 | 없음 | 첫 계정의 최초 비밀번호, 10자 이상. 나중에 바꿔도 계정의 비밀번호는 바뀌지 않습니다 |

## 백엔드: 서버와 런타임 {#backend-server-and-runtime}

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `PORT` | 아니요 | `3000` | HTTP 포트 |
| `NODE_ENV` | 아니요 | 설정 안 됨. 이미지에서는 `production` | `production`이면 MinIO 저장소 기본값을 없애며, `Secure` 쿠키를 정할 때 마지막으로 참고하는 값입니다 |
| `LOG_LEVEL` | 아니요 | `info` | Pino 로그 수준 |
| `BACKEND_TRUST_PROXY` | 아니요 | `0` | 클라이언트 IP를 판단할 때 신뢰할 프록시 홉 수. TLS 프록시 하나 뒤에 있으면 `1`로 설정하세요 |
| `BACKEND_JSON_BODY_LIMIT` | 아니요 | `25mb` | JSON, 폼, 텍스트 본문의 요청 크기 제한. 인라인 이미지가 있는 큰 가져오기가 거부되면 늘리세요 |
| `WAFFLEBASE_API_ORIGIN` | 아니요 | `GITHUB_CALLBACK_URL`의 오리진 | `PUBLIC_API_URL`을 설정하지 않은 배포에서 쓰는 백엔드의 공개 오리진 |
| `PDF_FONT_DIR` | 아니요 | `packages/backend/.pdf-fonts`. 이미지에서는 `/app/.pdf-fonts` | 서버에서 PDF로 내보낼 때 쓰는 한글 글꼴의 위치. 이미지에는 들어 있습니다. 이미지를 쓰지 않으면 `pnpm --filter @wafflebase/backend fonts:pdf`를 한 번 실행하세요 |
| `PUBLIC_API_URL` | 아니요 | `WAFFLEBASE_API_ORIGIN` | 끝에 슬래시가 없는 백엔드의 공개 URL. [MCP 서버](https://wafflebase.io/docs/ko/developers/mcp.md) 주소(`<url>/mcp`), 에이전트가 연결하는 OAuth 발급자, PDF 다운로드 링크에 이 값을 씁니다. 프로덕션에서는 `VITE_BACKEND_API_URL`과 같은 오리진으로 직접 설정하세요 |

::: danger 위험
`BACKEND_TRUST_PROXY`는 앞에 실제로 프록시가 있을 때만 설정하세요. 프록시 뒤에서 `0`이면 모든 요청이 속도 제한 버킷 하나를 함께 씁니다. 프록시가 없는데 `0`보다 크면 클라이언트가 `X-Forwarded-For`를 위조해 속도 제한을 피할 수 있습니다.
:::

## 백엔드: 세션과 쿠키 {#backend-sessions-and-cookies}

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `JWT_REFRESH_SECRET` | 아니요 | `JWT_SECRET` | 갱신 토큰에 서명합니다. 별도의 값을 설정하세요 |
| `JWT_ACCESS_EXPIRES_IN` | 아니요 | `1h` | 액세스 토큰 유효 기간 |
| `JWT_REFRESH_EXPIRES_IN` | 아니요 | `7d` | 갱신 토큰 유효 기간 |
| `JWT_ACCESS_COOKIE_MAX_AGE_MS` | 아니요 | `3600000` | 액세스 쿠키 유효 기간. 토큰 유효 기간과 맞추세요 |
| `JWT_REFRESH_COOKIE_MAX_AGE_MS` | 아니요 | `604800000` | 갱신 쿠키 유효 기간 |
| `COOKIE_SECURE` | 아니요 | 자동 결정 | `true`/`1`이나 `false`/`0`은 `Secure` 쿠키를 강제로 켜거나 끕니다. 설정하지 않으면 `GITHUB_CALLBACK_URL`의 스킴을 따르고, 그다음 `NODE_ENV=production`을 따릅니다 |
| `WAFFLEBASE_DESKTOP_WINDOWS_ORIGIN` | 아니요 | 허용 | `false`면 아직 출시되지 않은 Windows용 데스크톱 앱(`http://tauri.localhost`)의 로그인을 받지 않습니다. 다른 값이면 허용합니다. [데스크톱 앱 로그인 허용하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#allow-desktop-app-sign-in)를 참고하세요 |
| `WAFFLEBASE_MOBILE_SIGNIN` | iOS 앱을 쓸 때 | 꺼짐 | `true`(대소문자 무관, 앞뒤 공백 무시)일 때만 [iPhone 및 iPad 앱](https://wafflebase.io/docs/ko/start/ios.md)의 로그인을 켭니다. 설정하지 않은 경우를 포함해 다른 값이면 꺼져 있습니다. CLI 로그인처럼 https 서버도 필요합니다. 켜면 클라이언트 사칭 위험을 감수하게 되므로 [iOS 앱 로그인 허용하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#allow-sign-in-from-the-ios-app)를 읽으세요 |

## 백엔드: GitHub Enterprise {#backend-github-enterprise}

GitHub Enterprise Server 인스턴스로 로그인하려면 네 개를 모두 설정하세요. 설정하지 않으면 github.com으로 로그인합니다. [GitHub Enterprise 사용하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#use-github-enterprise)를 참고하세요.

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `GITHUB_AUTHORIZATION_URL` | 아니요 | github.com | `https://<host>/login/oauth/authorize` |
| `GITHUB_TOKEN_URL` | 아니요 | github.com | `https://<host>/login/oauth/access_token` |
| `GITHUB_USER_PROFILE_URL` | 아니요 | github.com | `https://<host>/api/v3/user` |
| `GITHUB_USER_EMAIL_URL` | 아니요 | github.com | `https://<host>/api/v3/user/emails` |

## 백엔드: Google 로그인 {#backend-google-sign-in}

세 개를 모두 설정하면 **Google로 계속하기**가 표시됩니다. 하나라도 없으면 Google 로그인이 꺼지고 백엔드가 빠진 변수를 로그에 기록합니다. [Google 로그인 설정하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#set-up-google-sign-in)를 참고하세요.

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `GOOGLE_CLIENT_ID` | 아니요 | 없음 | Google OAuth 클라이언트 ID |
| `GOOGLE_CLIENT_SECRET` | 아니요 | 없음 | Google OAuth 클라이언트 시크릿 |
| `GOOGLE_CALLBACK_URL` | 아니요 | 없음 | `https://<backend>/auth/google/callback`. GitHub와 달리 필수입니다 |

## 백엔드: Apple로 로그인 {#backend-sign-in-with-apple}

`https://` 콜백 URL과 함께 다섯 개를 모두 설정하면 **Apple로 계속하기**가 표시됩니다. 그렇지 않으면 `/auth/apple`이 `404`로 응답합니다. 일부만 설정했거나 `http://`를 쓰면 `Sign in with Apple is disabled:`와 함께 문제를 로그에 기록합니다. [Apple로 로그인 설정하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#set-up-sign-in-with-apple)를 참고하세요.

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `APPLE_SIGNIN_CLIENT_ID` | 아니요 | 없음 | Apple Services ID의 식별자 |
| `APPLE_SIGNIN_TEAM_ID` | 아니요 | 없음 | Apple 개발자 팀 ID |
| `APPLE_SIGNIN_KEY_ID` | 아니요 | 없음 | Sign in with Apple 키의 키 ID |
| `APPLE_SIGNIN_PRIVATE_KEY` | 아니요 | 없음 | `.p8` 키의 PEM 텍스트. 한 줄로 쓰는 env 파일을 위해 문자 그대로의 `\n`도 허용합니다 |
| `APPLE_SIGNIN_CALLBACK_URL` | 아니요 | 없음 | `https://<backend>/auth/apple/callback`. Services ID에 반환 URL로 등록합니다. `https://`여야 합니다 |

Apple로 로그인할 때마다 Apple의 갱신 토큰을 `WAFFLEBASE_SECRETS_ENCRYPTION_KEY`(또는 `DATASOURCE_ENCRYPTION_KEY`)로 암호화해 보관합니다. 계정을 삭제할 때 Apple 쪽 로그인을 취소하는 데 씁니다. 두 키가 모두 없으면 아무것도 보관하지 않으므로 계정을 삭제해도 취소할 수 없고, Apple로 로그인할 때마다 경고를 기록합니다.

## 백엔드: OpenID Connect {#backend-openid-connect}

처음 네 개를 설정하면 제공업체 이름이 들어간 **계정으로 계속하기** 버튼이 표시됩니다. 그렇지 않으면 `/auth/oidc`가 `404`로 응답하고, 일부만 설정했으면 `OIDC sign-in is disabled:`와 함께 문제를 로그에 기록합니다. [Single Sign-On 설정하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#set-up-single-sign-on-with-openid-connect)를 참고하세요.

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `OIDC_ISSUER` | 아니요 | 없음 | 제공업체가 알려 주는 값과 정확히 같은 발급자 URL. `localhost`를 제외하면 `https://`여야 합니다 |
| `OIDC_CLIENT_ID` | 아니요 | 없음 | 클라이언트 ID |
| `OIDC_CLIENT_SECRET` | 아니요 | 없음 | 클라이언트 시크릿 |
| `OIDC_CALLBACK_URL` | 아니요 | 없음 | 제공업체에 등록한 `https://<backend>/auth/oidc/callback` |
| `OIDC_PROVIDER_NAME` | 아니요 | `SSO` | 로그인 버튼에 표시할 이름 |
| `OIDC_SCOPES` | 아니요 | `openid email profile` | 요청할 범위. `openid`는 항상 추가됩니다 |
| `OIDC_TRUST_EMAIL` | 아니요 | 꺼짐 | `true`면 제공업체가 인증 여부를 알려 주지 않고 보낸 이메일을 받아들입니다. Microsoft Entra ID에 필요합니다. 사용자가 자기 주소를 직접 정할 수 있으면 안전하지 않습니다 |

## 백엔드: 가입 제한 {#backend-sign-up-limits}

둘 중 하나라도 설정하면 계정을 만들 수 있는 사람이 제한됩니다. 값이 잘못되면 백엔드가 시작되지 않습니다. [가입할 수 있는 사람 제한하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#limit-who-can-sign-up)를 참고하세요.

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `SIGNUP_MODE` | 아니요 | `open` | `invite`면 새 계정을 만들 때 유효한 워크스페이스 초대 링크가 필요합니다 |
| `SIGNUP_ALLOWED_DOMAINS` | 아니요 | 없음 | 쉼표로 구분한 이메일 도메인. 정확히 일치해야 하며, 이 도메인의 인증된 주소는 초대 없이 계정을 만들 수 있습니다 |

## 백엔드: Yorkie {#backend-yorkie}

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `YORKIE_RPC_ADDR` | 아니요 | `http://localhost:8080` | 백엔드가 사용하는 Yorkie 주소. 브라우저는 대신 `VITE_YORKIE_RPC_ADDR`을 사용합니다 |
| `YORKIE_PUBLIC_KEY` | 아니요 | 없음 | 백엔드 클라이언트용 Yorkie 프로젝트 공개 키 |
| `YORKIE_SECRET_KEY` | 프로덕션에 필요 | 없음 | Yorkie 프로젝트 시크릿 키. 인증 웹훅과 이벤트 웹훅을 검증하고, 문서 목록에 누가 편집 중인지 표시합니다. 없으면 두 웹훅을 모두 거부합니다 |
| `YORKIE_WEBHOOK_SIGNING_KEY` | Yorkie 프로젝트에 있을 때 | `YORKIE_SECRET_KEY` | 프로젝트의 웹훅 서명 키. 최신 Yorkie 버전은 이 키로 웹훅에 서명합니다. 그런 버전에서 이 값이 없으면 모든 문서가 열리지 않습니다 |
| `YORKIE_TOKEN_EXPIRES_IN` | 아니요 | `10m` | 브라우저가 Yorkie 인증 웹훅에 제시하는 토큰의 유효 기간 |
| `YORKIE_AUTH_WEBHOOK_ENFORCE` | 아니요 | 설정 안 됨(적용) | `false`(대소문자 무관)일 때만 섀도 모드를 사용합니다. 섀도 모드는 결정을 기록하지만 모든 요청을 허용합니다. 공개 템플릿 갤러리에는 정확히 `true`라는 값이 필요합니다 |

## 백엔드: Blob 저장소 {#backend-blob-storage}

서로 독립된 설정을 쓰는 버킷 두 개입니다. 프로덕션이 아니면 각 값은 로컬 MinIO 컨테이너(`http://localhost:9000`, 리전 `us-east-1`, 키 `minioadmin`)를 기본으로 사용합니다. `NODE_ENV=production`에서는 대체값이 없습니다. [Blob 저장소 설정하기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md#set-up-blob-storage)를 참고하세요.

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `FILE_STORAGE_ENDPOINT` | 프로덕션에서 | MinIO | 업로드한 파일, PDF, 이미지 문서용 S3 엔드포인트 |
| `FILE_STORAGE_BUCKET` | 프로덕션에서 | `wafflebase-files` | 버킷 이름 |
| `FILE_STORAGE_REGION` | 프로덕션에서 | `us-east-1` | 리전 |
| `FILE_STORAGE_ACCESS_KEY` | 프로덕션에서 | `minioadmin` | 액세스 키 |
| `FILE_STORAGE_SECRET_KEY` | 프로덕션에서 | `minioadmin` | 시크릿 키 |
| `FILE_STORAGE_PREFIX` | 아니요 | 비어 있음 | 공유 버킷 안에서 쓰는 객체 키 접두사. 앞뒤의 `/`는 제거합니다. 첫 업로드 뒤에는 바꾸지 마세요 |
| `IMAGE_STORAGE_ENDPOINT` | 프로덕션에서 | MinIO | 스프레드시트, 문서, 프레젠테이션, 보드에 삽입한 이미지용 S3 엔드포인트 |
| `IMAGE_STORAGE_BUCKET` | 프로덕션에서 | `wafflebase-images` | 버킷 이름 |
| `IMAGE_STORAGE_REGION` | 프로덕션에서 | `us-east-1` | 리전 |
| `IMAGE_STORAGE_ACCESS_KEY` | 프로덕션에서 | `minioadmin` | 액세스 키 |
| `IMAGE_STORAGE_SECRET_KEY` | 프로덕션에서 | `minioadmin` | 시크릿 키 |
| `IMAGE_STORAGE_PREFIX` | 아니요 | 비어 있음 | 위와 같은 객체 키 접두사 |

## 백엔드: 데이터 소스와 레이크하우스 {#backend-datasources-and-lakehouse}

범위를 벗어난 정수는 가장 가까운 한계값으로 조정하고, 정수가 아니면 기본값을 유지합니다. 두 경우 모두 시작할 때 경고를 기록합니다. 메모리 제한이 잘못되면 경고 없이 `512MB`를 사용합니다.

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `DATASOURCE_ENCRYPTION_KEY` | 데이터 소스를 쓸 때 | 없음 | 16진수 64자(`openssl rand -hex 32`). 저장된 데이터베이스와 레이크하우스 자격 증명을 암호화합니다. 바꾸면 저장된 자격 증명을 읽을 수 없습니다 |
| `LAKEHOUSE_ALLOWED_ENDPOINTS` | 아니요 | 비어 있음 | 맞춤 S3, Azure, GCS 엔드포인트와 Iceberg REST 카탈로그로 허용할 정확한 HTTP(S) 오리진. 쉼표로 구분합니다. 비어 있으면 아무것도 허용하지 않습니다 |
| `LAKEHOUSE_QUERY_TIMEOUT_MS` | 아니요 | `30000` | 쿼리 제한 시간, `100`–`300000` |
| `LAKEHOUSE_DUCKDB_MEMORY_LIMIT` | 아니요 | `512MB` | 정수 뒤에 `KB`, `MB`, `GB` 중 하나 |
| `LAKEHOUSE_DUCKDB_THREADS` | 아니요 | `2` | `1`–`32` |
| `LAKEHOUSE_DUCKDB_POOL_SIZE` | 아니요 | `2` | `1`–`8`. 작업은 여전히 한 번에 하나씩 실행됩니다 |
| `LAKEHOUSE_DUCKDB_MAX_PENDING` | 아니요 | `64` | 대기열에 넣을 수 있는 작업 수, `1`–`1000` |
| `LAKEHOUSE_DUCKDB_EXTENSION_DIR` | 아니요 | `~/.duckdb`. 이미지에서는 `/app/.duckdb-extensions` | DuckDB가 확장을 불러오는 위치 |
| `LAKEHOUSE_ALLOW_LOCAL_PATHS` | 아니요 | `false` | `true`면 레이크하우스 테이블이 서버 자체의 파일 시스템을 읽을 수 있습니다 |
| `LAKEHOUSE_LOCAL_ROOT` | 로컬 경로를 쓸 때 | 없음 | 로컬 경로가 가리킬 수 있는 유일한 디렉터리 |

## 백엔드: 감사 로그 {#backend-audit-log}

[감사 로그](https://wafflebase.io/docs/ko/collaborate/audit-log.md)는 항상 켜져 있습니다.

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `AUDIT_LOG_RETENTION_DAYS` | 아니요 | `365` | 이벤트를 보관하는 일수, `1`–`36500`. 더 오래된 이벤트는 시작할 때와 매시간 삭제합니다. 다른 값이면 백엔드가 시작되지 않습니다 |

변경을 적용한 뒤 그 이벤트를 저장하지 못하면 백엔드가 `audit row lost`로 시작하는 오류를 기록합니다. 감사 로그에 의존한다면 이 오류를 감시하세요.

`WAFFLEBASE_ADMIN_IDS`에 있는 사람은 로그인한 상태에서 `GET /admin/audit-log`로, 삭제된 워크스페이스처럼 어느 워크스페이스에도 속하지 않는 이벤트를 읽을 수 있습니다. 전용 페이지는 없습니다.

## 백엔드: 웹훅 {#backend-webhooks}

`WAFFLEBASE_WEBHOOKS_ENABLED`가 `true`가 되기 전까지 웹훅은 꺼져 있습니다. 소유자가 하는 설정은 [웹훅](https://wafflebase.io/docs/ko/developers/webhooks.md)을 참고하세요.

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `WAFFLEBASE_WEBHOOKS_ENABLED` | 웹훅을 쓸 때 | 꺼짐 | 정확히 `true`일 때만 웹훅을 켭니다. 꺼져 있으면 아무것도 기록하거나 보내지 않으며 소유자에게는 **웹훅** 섹션이 흐리게 표시됩니다 |
| `WAFFLEBASE_SECRETS_ENCRYPTION_KEY` | 웹훅을 쓰면서 `DATASOURCE_ENCRYPTION_KEY`를 설정하지 않았을 때 | `DATASOURCE_ENCRYPTION_KEY` | 16진수 64자(`openssl rand -hex 32`). 웹훅 서명 시크릿과 [Apple 갱신 토큰](#backend-sign-in-with-apple)을 암호화합니다. 바꾸면 기존 웹훅이 서명할 수 없으므로 삭제하고 다시 만드세요 |
| `WAFFLEBASE_WEBHOOK_ALLOWED_CIDRS` | 아니요 | 비어 있음 | `10.0.4.0/24`처럼 사설 주소지만 웹훅이 접속해도 되는 정확한 CIDR. 쉼표로 구분합니다. 해석할 수 없는 항목은 무시합니다 |
| `WAFFLEBASE_WEBHOOK_ALLOW_HTTP` | 아니요 | 꺼짐 | 정확히 `true`일 때만 `http://` 엔드포인트를 허용합니다 |
| `WAFFLEBASE_WEBHOOK_QUIET_MS` | 아니요 | `60000` | 문서에 이 시간 동안 편집이 없으면 `document.content_updated`를 보냅니다 |
| `WAFFLEBASE_WEBHOOK_MAX_WAIT_MS` | 아니요 | `300000` | 편집이 이어지면 첫 편집 뒤 늦어도 이 시간 안에 보냅니다 |

페이로드의 `url`은 `FRONTEND_URL`에서 가져옵니다. `api_url`은 `PUBLIC_API_URL`에서 가져오며, 없으면 `WAFFLEBASE_API_ORIGIN`, 그다음 `GITHUB_CALLBACK_URL`의 오리진을 사용합니다.

## 백엔드: 템플릿 {#backend-templates}

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `WAFFLEBASE_ADMIN_IDS` | 공개 갤러리와 App Store에 필요 | 비어 있음 | 쉼표로 구분한 관리자의 사용자 ID. 관리자는 `/admin/templates`에서 공개 템플릿을 승인하고, `/admin/reports`에서 신고된 채팅 메시지와 댓글을 검토하고, 각각 알림을 받습니다. `/admin/accounts`에서는 [계정을 정지](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#suspend-an-account)합니다. 세 페이지 모두 계정 메뉴에 있습니다. 비어 있으면 관리자가 없으므로 공개 갤러리는 닫혀 있고 신고가 들어올 때마다 오류를 기록합니다. 양의 정수가 아닌 항목은 무시합니다. 더 이상 읽지 않는 `WAFFLEBASE_TEMPLATE_REVIEWER_IDS`와 `WAFFLEBASE_MODERATOR_IDS`를 대체합니다 |

## 백엔드: 채팅과 푸시 알림 {#backend-chat-and-push-notifications}

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `CHAT_LISTEN_DATABASE_URL` | 트랜잭션 모드 풀러 뒤에 있을 때 | `DATABASE_URL` | 백엔드 레플리카 사이에서 실시간 채팅 메시지, 반응, 접속 상태, 알림 벨 업데이트를 전달하는 PostgreSQL 연결. `DATABASE_URL`이 PgBouncer 같은 트랜잭션 모드 풀러를 거치면 풀러가 이 업데이트를 조용히 버리므로 PostgreSQL을 직접 가리키게 하세요 |
| `WAFFLEBASE_CHAT_UNFURL_ENABLED` | 아니요 | 꺼짐 | `true`로 설정하면 채팅에서 외부 링크의 미리보기를 표시합니다. 서버가 링크된 페이지를 메시지당 최대 세 개까지 가져옵니다 |
| `WAFFLEBASE_CHAT_UNFURL_ALLOW_HTTP` | 아니요 | 꺼짐 | `true`로 설정하면 `http://` 링크도 미리보기를 표시합니다 |
| `APNS_KEY_ID` | iOS 푸시에 필요 | 없음 | Apple Push Notification service 인증 키의 키 ID |
| `APNS_TEAM_ID` | iOS 푸시에 필요 | 없음 | Apple 개발자 팀 ID |
| `APNS_PRIVATE_KEY` | iOS 푸시에 필요 | 없음 | `.p8` 키의 PEM 텍스트. 한 줄로 쓰는 env 파일을 위해 문자 그대로의 `\n`도 허용합니다 |
| `APNS_TOPIC` | 아니요 | `io.wafflebase.app` | 푸시를 받을 iOS 앱의 번들 ID |

iOS 앱에 푸시 알림을 보내려면 `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY` 세 개를 모두 설정하세요. 하나라도 없으면 아무것도 푸시하지 않고 시작 로그에 한 번 기록합니다. 앱 안의 알림 벨은 어느 쪽이든 동작합니다.

::: info 참고
App Store에서 받은 [iOS 앱](https://wafflebase.io/docs/ko/start/ios.md)은 푸시 토큰을 `https://wafflebase.io`에만 전달하므로 직접 호스팅하는 서버는 토큰을 받지 못합니다. 이 변수는 앱을 직접 빌드하고 서명하면서, 빌드할 때 `WAFFLEBASE_PUSH_ORIGINS`에 서버의 오리진을 넣은 경우에만 의미가 있습니다.
:::

## 백엔드: 조회 분석 {#backend-share-link-analytics}

Kafka 브로커와 StarRocks DSN을 설정하면 조회수 집계가 켜집니다. 브로커는 조회 기록을, DSN은 조회수 표시를 켭니다. DSN이 없으면 **분석**의 **개요** 탭과 문서별 분석에 조회수가 나오지 않습니다. 나머지 탭은 PostgreSQL을 읽으므로 항상 작동합니다.

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `WAFFLEBASE_KAFKA_ADDRESSES` | 아니요 | 없음 | 조회 이벤트용 Kafka 브로커. 쉼표로 구분합니다. 설정하지 않으면 조회를 기록하지 않습니다 |
| `WAFFLEBASE_KAFKA_TOPIC` | 아니요 | `wafflebase-view-events` | 조회 이벤트용 Kafka 토픽 |
| `WAFFLEBASE_STARROCKS_DSN` | 아니요 | 없음 | 분석 웨어하우스용 `user:pass@tcp(host:port)/db`. 설정하지 않으면 조회수가 표시되지 않습니다 |
| `ANALYTICS_PSEUDONYM_KEY` | 아니요 | `JWT_SECRET` | 조회 이벤트에서 멤버 ID를 가명으로 바꾸는 키. 32자 이상이어야 하며, 더 짧으면 멤버 조회를 기록하지 않습니다. 키를 바꾸면 모든 멤버가 새 방문자로 집계됩니다 |

## 백엔드: 오류 추적 {#backend-error-tracking}

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `SENTRY_DSN` | 아니요 | 없음 | Sentry 프로젝트 DSN. 설정하지 않으면 오류를 보고하지 않습니다 |
| `SENTRY_ENVIRONMENT` | 아니요 | `NODE_ENV` | 모든 이벤트의 `environment` 태그 |
| `SENTRY_RELEASE` | 아니요 | 백엔드 패키지 버전 | 모든 이벤트의 `release` 태그 |
| `SENTRY_TRACES_SAMPLE_RATE` | 아니요 | `0.1` | 추적 샘플링 비율, `0`–`1`. 잘못된 값이면 `0.1`을 사용합니다 |

## 백엔드: 데모 초기화 {#backend-demo-reset}

선택한 문서를 하루에 한 번 고정된 버전으로 복원합니다. 설정하지 않으면 타이머가 실행되지 않습니다.

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `WAFFLEBASE_DEMO_RESET_TARGETS` | 아니요 | 없음 | 쉼표로 구분한 `<shareToken>:<revisionId>` 쌍. `:<revisionId>`가 없는 항목은 초기화하지 않습니다. 대신 ID를 고를 수 있도록 아래 레이블이 있는 최근 버전을 시작할 때 로그에 기록합니다. 편집자 공유 토큰은 쓰기 자격 증명이므로 시크릿에서 설정하세요 |
| `WAFFLEBASE_DEMO_RESET_LABEL` | 아니요 | `demo-golden` | 시작할 때 기록하는 목록을 거르는 버전 이름 |
| `WAFFLEBASE_DEMO_RESET_HOUR_UTC` | 아니요 | `15` | 초기화를 실행하는 시각(UTC, `0`–`23`시). 잘못된 값이면 `15`를 사용합니다 |

## 프런트엔드: 빌드 시 변수 {#frontend-build-time-variables}

`pnpm frontend build`를 실행할 때 지정하세요. 어디에 넣는지는 [프런트엔드 빌드하기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md#build-the-frontend)를 참고하세요.

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `VITE_BACKEND_API_URL` | 예 | `http://localhost:3000` | 백엔드의 공개 오리진 |
| `VITE_YORKIE_RPC_ADDR` | 예 | `http://localhost:8080` | 브라우저가 Yorkie에 접속하는 주소 |
| `VITE_YORKIE_PUBLIC_KEY` | Yorkie 프로젝트에 있을 때 | 비어 있음 | Yorkie 프로젝트 공개 키. 비밀 값이 아닙니다 |
| `VITE_SAME_ORIGIN` | 아니요 | 꺼짐 | `true`면 위의 세 주소를 무시하고 페이지를 불러올 때 `/config.js`에서 읽습니다. 기본적으로 이 파일은 사이트 자체 오리진의 `/backend` 아래에 백엔드가, 루트에 Yorkie가 있다고 가정합니다 |
| `VITE_FRONTEND_URL` | 아니요 | 없음 | 프런트엔드를 제공하는 공개 URL(예: `https://office.example.com`). Slack, Facebook, X 같은 앱의 링크 미리보기에서 절대 주소인 `og:url`과 미리보기 이미지 `<url>/og-image.png`에 필요합니다. 설정하지 않으면 미리보기에 제목과 설명만 표시됩니다 |
| `VITE_FRONTEND_BASENAME` | 아니요 | `/` | 라우터 기본 경로. 하위 경로에서 제공하려면 이 변수 외에도 설정이 더 필요합니다 |
| `VITE_SERVICE_WORKER` | 아니요 | 켜짐 | `off`면 [데스크톱 앱](https://wafflebase.io/docs/ko/start/desktop.md#use-the-app-offline)이 연결 없이 시작할 때 쓰는 오프라인 앱 셸을 끄고, 이전 빌드가 설치한 앱 셸을 제거합니다 |
| `VITE_GA_ID` | 아니요 | 없음 | Google Analytics 측정 ID. 직접 소유한 속성이 아니면 설정하지 마세요 |
| `VITE_SENTRY_DSN` | 아니요 | 없음 | 브라우저 오류를 보낼 Sentry 프로젝트 DSN |
| `VITE_SENTRY_ENVIRONMENT` | 아니요 | 빌드 모드(`production`) | `environment` 태그 |
| `VITE_SENTRY_TRACES_SAMPLE_RATE` | 아니요 | `0.1` | 추적 샘플링 비율, `0`–`1` |
| `VITE_DEMO_SHARED_TOKEN` | 아니요 | 없음 | 홈페이지의 스프레드시트 데모용 공유 토큰 |
| `VITE_DEMO_DOC_SHARED_TOKEN` | 아니요 | 없음 | 문서 데모용 공유 토큰 |
| `VITE_DEMO_SLIDES_SHARED_TOKEN` | 아니요 | 없음 | 프레젠테이션 데모용 공유 토큰 |

## 프런트엔드: 빌드 환경 {#frontend-build-environment}

빌드 자체를 구성하는 변수이며 번들에는 포함되지 않습니다.

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `SENTRY_AUTH_TOKEN` | 아니요 | 없음 | 설정하면 빌드가 소스 맵을 만들어 Sentry에 업로드하고 `dist`에서 삭제합니다 |
| `SENTRY_ORG` | 토큰을 쓸 때 | `wafflebase` | 업로드할 Sentry 조직. 자신의 조직으로 설정하세요 |
| `SENTRY_PROJECT` | 토큰을 쓸 때 | `wafflebase` | 업로드할 Sentry 프로젝트. 자신의 프로젝트로 설정하세요 |

## 문서 사이트 {#documentation-site}

| 변수 | 필수 | 기본값 | 하는 일 |
|----------|----------|---------|--------------|
| `VITE_GA_ID` | 아니요 | 없음 | `pnpm build:all`로 빌드한 문서 페이지용 Google Analytics. 템플릿: `packages/documentation/.env.production.example` |

## 관련 문서 {#related}

- [프로덕션에 배포하기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md): 이 값을 적용합니다.
- [로그인 제공업체](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md): OAuth 변수를 설정 순서에 맞춰 설명합니다.
- [선택 기능](https://wafflebase.io/docs/ko/developers/self-hosting/optional-features.md): 분석, 레이크하우스, 오류 추적, 템플릿을 다룹니다.
- [`packages/backend/README.md`](https://github.com/wafflebase/wafflebase/blob/main/packages/backend/README.md): 변수마다 이유를 설명합니다.
