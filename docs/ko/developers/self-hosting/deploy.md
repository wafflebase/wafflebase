# 프로덕션에 배포하기

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

백엔드 이미지와 프런트엔드를 자체 URL로 빌드하고, 마이그레이션을 실행하고, 저장소를 연결하고, 문서별 액세스 제어를 켜세요.

::: info 시작하기 전에
- PostgreSQL, Wafflebase용 프로젝트가 있는 Yorkie 서버, S3 호환 객체 저장소를 직접 운영하세요. 이미지에는 백엔드만 들어 있습니다.
- TLS를 적용한 프런트엔드 도메인과 백엔드 도메인, GitHub OAuth 앱을 준비하세요. [로그인 제공업체](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md)를 참고하세요.
- 웹훅을 등록할 Yorkie 관리 CLI(`yorkie`)를 준비하세요.
:::

## 백엔드 이미지 빌드하고 실행하기 {#build-and-run-the-backend-image}

1. 저장소 루트에서 이미지를 빌드하세요.

   ```bash
   docker build -t wafflebase-backend .
   ```

2. 구성을 지정해 실행하세요.

   ```bash
   docker run --env-file backend.env -p 3000:3000 wafflebase-backend
   ```

이미지는 포트 `3000`에서 `node dist/main`을 실행하고 `NODE_ENV=production`을 설정합니다. 레이크하우스 커넥터에 필요한 DuckDB 확장이 들어 있어 확장을 받으려고 인터넷에 접속할 필요가 없습니다. Alpine이 아니라 Debian(`node:22-bookworm-slim`) 기반입니다. `backend.env`에 넣을 변수는 [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md)을 참고하세요.

## 데이터베이스 마이그레이션 실행하기 {#run-database-migrations}

1. 새 이미지가 트래픽을 받기 전에 대기 중인 마이그레이션을 적용하세요. 체크아웃에서는 다음을 실행합니다.

   ```bash
   pnpm --filter @wafflebase/backend exec prisma migrate deploy
   ```

   또는 이미지를 사용하는 일회성 작업이나 init 컨테이너에서 실행하세요.

   ```bash
   cd /app/packages/backend && npx prisma@6.6.0 migrate deploy
   ```

::: danger 위험
프로덕션에서 `pnpm backend migrate`를 실행하지 마세요. 이 명령은 `prisma migrate dev`를 실행하며, 마이그레이션 파일을 만들거나 데이터베이스를 초기화하겠냐고 물을 수 있습니다.
:::

## 프런트엔드 빌드하기 {#build-the-frontend}

프런트엔드가 사용하는 백엔드와 Yorkie 주소는 빌드할 때 포함됩니다. 아무것도 구성하지 않고 빌드하면 모든 브라우저가 `http://localhost:3000`을 가리킵니다.

1. 템플릿 `packages/frontend/.env.production.example`로 `packages/frontend/.env.production.local`을 만들고 값을 채우세요.

   ```env
   VITE_BACKEND_API_URL=https://api.example.com
   VITE_YORKIE_RPC_ADDR=https://yorkie.example.com
   VITE_YORKIE_PUBLIC_KEY=your_yorkie_public_key
   ```

   CI에서는 같은 변수를 빌드 명령에 전달하세요. 명령에 전달한 값이 모든 파일보다 우선합니다.

2. 앱과 앱 내 문서를 함께 빌드하세요.

   ```bash
   pnpm build:all
   ```

   결과물은 `packages/frontend/dist`에 있고, 문서는 `dist/docs`에 있습니다. 앱만 빌드하려면 `pnpm core build`를 실행한 다음 `pnpm frontend build`를 실행하세요.

3. 앱 빌드에 백엔드 호스트가 들어 있는지 확인하세요. 이 문서에 예시 호스트가 나오므로 `docs` 디렉터리는 건너뜁니다.

   ```bash
   grep -rl --exclude-dir=docs 'api.example.com' packages/frontend/dist
   ```

   파일이 하나 이상 출력되어야 합니다. `grep -rl --exclude-dir=docs 'api.wafflebase.io' packages/frontend/dist`는 아무것도 출력하지 않는지도 확인하세요.

4. 정적 호스트나 CDN에서 `packages/frontend/dist`를 제공하고, 알 수 없는 경로는 `index.html`로 대체하도록 설정하세요.

`.env.local`이 아니라 `.env.production.local`을 사용하세요. `.env.local`은 `.env.production`보다 우선순위가 낮습니다. 빌드 결과물에 있는 `api.yorkie.dev`는 무시하세요. Yorkie SDK의 자체 기본값이라 항상 들어 있습니다. 전체 변수 목록은 [프런트엔드: 빌드 시 변수](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md#frontend-build-time-variables)를 참고하세요.

## Blob 저장소 설정하기 {#set-up-blob-storage}

Wafflebase는 S3 호환 버킷 두 개에 Blob을 저장합니다. 하나는 업로드한 파일용(`FILE_STORAGE_*`)이고 다른 하나는 문서에 삽입한 이미지용(`IMAGE_STORAGE_*`)입니다.

1. `wafflebase-files`와 `wafflebase-images` 같은 이름으로 버킷 두 개를 만드세요.
2. 백엔드의 자격 증명에 두 버킷의 객체 읽기와 쓰기 권한을 주세요. 1단계를 건너뛰면 자격 증명에 `s3:CreateBucket`도 필요합니다.
3. 버킷마다 변수 다섯 개(엔드포인트, 버킷, 리전, 액세스 키, 시크릿 키)를 모두 설정하세요. 프로덕션에서는 MinIO로 대체되는 값이 없으며, 리전이 빠져 있으면 백엔드가 시작되지 않습니다.
4. 선택 사항: 다른 앱과 버킷을 공유하려면 `FILE_STORAGE_PREFIX`나 `IMAGE_STORAGE_PREFIX`를 설정하세요. 첫 업로드 뒤에는 접두사를 바꾸지 마세요. 기존 객체를 찾을 수 없게 됩니다.

백엔드는 시작할 때 각 버킷을 확인하고, 없으면 만들려고 시도합니다. 실패하면 경고를 기록하고 서버는 그대로 시작합니다. 이때 업로드는 저장소가 정상으로 돌아올 때까지 실패합니다. 버킷 하나의 구성이 잘못되면 해당 기능만 동작하지 않습니다.

| 업로드 | 제한 | 형식 |
|--------|-------|-------|
| 문서로 업로드한 파일 | 100MB, 이미지는 25MB | 모든 파일 |
| 문서에 삽입한 이미지 | 10MB | PNG, JPEG, GIF, WebP |

이 제한은 고정되어 있습니다. 제한을 넘는 업로드는 `413`으로 거부하고, 25MB에서 100MB 사이의 이미지 파일은 `400 File too large (max 25 MB)`로 거부합니다. 편집기는 큰 이미지를 삽입하기 전에 축소하므로 10MB 제한에 걸리는 일은 드뭅니다. 프록시가 먼저 업로드를 거부하지 않도록 요청 본문 제한을 100MB 이상으로 설정하세요.

## TLS 프록시 뒤에서 실행하기 {#run-behind-a-tls-proxy}

1. `BACKEND_TRUST_PROXY=1` 또는 실제 프록시 홉 수를 설정하세요.
2. `GITHUB_CALLBACK_URL`을 사용자가 접속하는 `https://` URL로 설정하세요. 그럴 수 없으면 `COOKIE_SECURE=true`를 설정하세요.
3. `FRONTEND_URL`을 프런트엔드의 공개 오리진으로 설정하세요.
4. `PUBLIC_API_URL`을 백엔드의 공개 URL로 설정하세요. `VITE_BACKEND_API_URL`과 같은 값입니다.
5. 오래 유지되는 스트림을 허용하세요. 채팅과 알림 벨은 서버 전송 이벤트(SSE) 연결을 계속 유지합니다(`/chat/stream`, `/notifications/stream`). 이 경로의 응답 버퍼링을 끄고 프록시의 읽기 제한 시간을 1분보다 훨씬 길게 설정하세요. nginx용 `X-Accel-Buffering: no`는 백엔드가 이미 보냅니다.

## 문서별 액세스 제어 켜기 {#turn-on-per-document-access-control}

브라우저는 Yorkie에 직접 연결합니다. 인증 웹훅을 등록하기 전에는 Yorkie가 워크스페이스 멤버인지, 공유 링크 역할이 무엇인지 확인하지 않습니다. Yorkie에 접속할 수 있는 사람은 누구나 키를 아는 문서를 열거나 변경할 수 있습니다.

1. 백엔드의 `YORKIE_SECRET_KEY`를 Yorkie 프로젝트의 시크릿 키로 설정하세요.
2. Yorkie 프로젝트에 인증 웹훅을 등록하세요.

   ```bash
   yorkie login -u <admin-user> --rpc-addr yorkie.example.com:443
   yorkie project update <project> \
     --auth-webhook-url https://api.example.com/internal/yorkie/auth \
     --auth-webhook-method-add AttachDocument \
     --auth-webhook-method-add PushPull \
     --auth-webhook-method-add Watch \
     --auth-webhook-method-add DetachDocument \
     --auth-webhook-method-add Broadcast \
     --auth-webhook-method-add RemoveDocument \
     --auth-webhook-method-add ListRevisions \
     --auth-webhook-method-add GetRevision \
     --auth-webhook-method-add RestoreRevision
   ```

3. 백엔드 로그를 확인하세요. `yorkie auth webhook: enforcing per-document access`가 표시됩니다. 이 줄은 `YORKIE_AUTH_WEBHOOK_ENFORCE`만 반영하며, 2단계를 마쳤는지는 알 수 없습니다.

`YORKIE_AUTH_WEBHOOK_ENFORCE`를 설정하지 않으면 메서드를 등록하는 즉시 액세스 제어가 적용됩니다. 뷰어는 문서를 읽을 수 있지만 변경할 수 없고, 멤버와 편집자만 버전 기록을 보거나 복원할 수 있습니다. 웹훅을 제거하려면 `yorkie project update <project> --auth-webhook-method-rm ALL`을 실행하세요.

::: warning 주의
`CreateRevision`은 등록하지 마세요. Yorkie가 문서 정보 없이 보내기 때문에, 등록하면 소유자를 포함해 아무도 버전 기록에서 버전 이름을 지정할 수 없습니다.
:::

### 적용하기 전에 결정 확인하기 {#watch-decisions-before-enforcing}

1. `YORKIE_AUTH_WEBHOOK_ENFORCE=false`를 설정하고 다시 시작하세요. 로그에 `SHADOW mode` 경고가 표시되며, 결정을 기록만 하고 적용하지 않습니다.
2. 앱을 사용하면서 로그에 잘못된 거부가 없는지 확인하세요.
3. 변수 설정을 해제하고 다시 시작하세요.

::: danger 위험
섀도 모드는 뷰어 공유 링크로 하는 쓰기, 버전 기록 읽기와 복원을 포함해 모든 작업을 허용합니다. 배포를 이 상태로 방치하지 마세요.
:::

### 문서 목록을 마지막 편집순으로 유지하기 {#keep-the-documents-list-in-edit-order}

1. 문서 목록이 마지막 편집순으로 정렬되도록 이벤트 웹훅을 등록하세요.

   ```bash
   yorkie project update <project> \
     --event-webhook-url https://api.example.com/internal/yorkie/events \
     --event-webhook-events-add DocumentRootChanged
   ```

웹훅 URL은 Yorkie 서버가 접속할 수 있는 내부 주소여도 됩니다. 공개 주소일 필요는 없습니다.

## 서버 상태 확인하기 {#check-health}

| 엔드포인트 | 반환값 |
|----------|---------|
| `GET /health` | 프로세스가 실행 중이면 `200` |
| `GET /health/ready` | 데이터베이스에 연결할 수 있으면 `200`, 없으면 `503` |

활성 프로브(liveness probe)에는 `/health`를, 준비성 프로브(readiness probe)에는 `/health/ready`를 사용하세요.

## 알려진 제한 사항 {#known-limitations}

- 이미지에는 프런트엔드, PostgreSQL, Yorkie, 객체 저장소가 들어 있지 않습니다.
- 업로드 제한은 구성으로 바꿀 수 없습니다.
- PostgreSQL, Yorkie의 데이터 저장소, 두 버킷을 함께 백업하세요. 각각 모든 문서의 일부를 담고 있습니다.
- 백엔드 레플리카가 둘 이상이면 실시간 채팅과 알림 벨 업데이트가 PostgreSQL `LISTEN/NOTIFY`로 전달됩니다. 트랜잭션 모드 풀러는 이 업데이트를 버리므로 `CHAT_LISTEN_DATABASE_URL`을 직접 연결로 설정하세요. [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md#backend-chat-and-push-notifications)을 참고하세요.

## 관련 문서 {#related}

- [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md): 모든 변수를 확인합니다.
- [선택 기능](https://wafflebase.io/docs/ko/developers/self-hosting/optional-features.md): 분석, 레이크하우스, 오류 추적, 공개 템플릿 갤러리를 추가합니다.
- [문제 해결](https://wafflebase.io/docs/ko/developers/self-hosting/troubleshooting.md): 배포한 뒤 생기는 오류를 고칩니다.
- [Yorkie 인증 웹훅 설계](https://github.com/wafflebase/wafflebase/blob/main/docs/design/yorkie-auth-webhook.md): 액세스를 어떻게 결정하는지 설명합니다.
