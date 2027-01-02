# 로컬 개발

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

Docker Compose와 개발 서버 세 개로 `localhost`에서 전체 Wafflebase 스택을 시작하세요.

::: info 시작하기 전에
- Node.js 22, pnpm 10.5.2, Compose v2가 포함된 Docker를 설치하세요. [요구 사항](https://wafflebase.io/docs/ko/developers/self-hosting/index.md#requirements)을 참고하세요.
- 콜백 URL이 `http://localhost:3000/auth/github/callback`인 GitHub OAuth 앱을 만드세요. [GitHub 로그인 설정하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#set-up-github-sign-in)를 참고하세요.
:::

## 클론하고 설치하기 {#clone-and-install}

1. 저장소를 클론하고 의존성을 설치하세요.

   ```bash
   git clone https://github.com/wafflebase/wafflebase.git
   cd wafflebase
   pnpm install
   ```

2. 공유 core 패키지를 빌드하세요. 편집기와 백엔드가 이 패키지의 빌드 결과물을 가져다 씁니다.

   ```bash
   pnpm core build
   ```

   `packages/core`의 변경 사항을 받은 뒤에는 다시 실행하세요.

## 인프라 시작하기 {#start-the-infrastructure}

1. 기본 서비스를 시작하세요.

   ```bash
   docker compose up -d
   ```

| 서비스 | 포트 | 용도 |
|---------|-------|---------|
| `postgres` | `5432` | PostgreSQL 16(사용자, 비밀번호, 데이터베이스 모두 `wafflebase`) |
| `yorkie` | `8080`, `8081` | 문서 동기화(`8080` RPC, `8081` 프로파일링) |
| `minio` | `9000`, `9001` | S3 호환 Blob 저장소(`9000` API, `9001` 콘솔, `minioadmin` / `minioadmin`) |
| `azurite` | `10000` | Azure Blob 에뮬레이터. 레이크하우스 통합 테스트에서만 사용 |

Azure 에뮬레이터를 빼려면 앱에 필요한 서비스만 시작하세요.

```bash
docker compose up -d postgres yorkie minio
```

분석 서비스(`kafka`, `starrocks`)는 `--profile analytics`를 붙일 때만 시작됩니다. [조회 분석 켜기](https://wafflebase.io/docs/ko/developers/self-hosting/optional-features.md#turn-on-share-link-analytics)를 참고하세요.

## 백엔드 구성 만들기 {#create-the-backend-configuration}

1. 필수 값 여섯 개로 `packages/backend/.env`를 만드세요.

   ```env
   DATABASE_URL=postgresql://wafflebase:wafflebase@localhost:5432/wafflebase
   JWT_SECRET=change-me
   GITHUB_CLIENT_ID=your_github_client_id
   GITHUB_CLIENT_SECRET=your_github_client_secret
   GITHUB_CALLBACK_URL=http://localhost:3000/auth/github/callback
   FRONTEND_URL=http://localhost:5173
   ```

프로덕션이 아니면 Blob 저장소는 로컬 MinIO 컨테이너를, Yorkie는 `http://localhost:8080`을 기본으로 사용하므로 이 값만으로 시작할 수 있습니다. 프런트엔드의 커밋된 `packages/frontend/.env`는 이미 `localhost`를 가리킵니다. 다른 변수는 모두 [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md)에 있습니다.

## 데이터베이스 스키마 만들기 {#create-the-database-schema}

1. 마이그레이션을 적용하세요.

   ```bash
   pnpm backend migrate
   ```

::: warning 주의
`pnpm backend migrate`는 `prisma migrate dev`를 실행하며, 마이그레이션 파일을 만들거나 데이터베이스를 초기화하겠냐고 물을 수 있습니다. 개발용 데이터베이스에서만 사용하세요. 프로덕션에서는 `prisma migrate deploy`를 사용합니다. [데이터베이스 마이그레이션 실행하기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md#run-database-migrations)를 참고하세요.
:::

## 개발 서버 시작하기 {#start-the-dev-servers}

1. 모두 시작하세요.

   ```bash
   pnpm dev
   ```

2. `http://localhost:5173`을 열고 **GitHub로 계속하기**를 클릭하세요.

| 서버 | 포트 | 따로 실행하는 명령 |
|--------|------|----------------|
| 프런트엔드(Vite) | `5173` | `pnpm frontend dev` |
| 백엔드(NestJS, 감시 모드) | `3000` | `pnpm backend start:dev` |
| 문서(VitePress) | `5174` | `pnpm documentation dev` |

프런트엔드는 `/docs`를 문서 서버로 프록시하므로, 앱 안의 도움말 링크는 문서 서버가 실행 중일 때만 동작합니다. 처음 로그인하면 계정과 첫 워크스페이스가 만들어집니다.

![localhost:5173에서 제공하는 Wafflebase 로그인 페이지와 GitHub로 계속하기 버튼](https://wafflebase.io/docs/images/developers/self-hosting/local-login.png)

## 테스트 실행하기 {#run-the-tests}

| 명령 | 실행 내용 |
|---------|--------------|
| `pnpm verify:fast` | 린트와 단위 테스트 |
| `pnpm test` | 모든 패키지의 단위 테스트 |
| `pnpm backend test:e2e` | 백엔드 엔드투엔드 테스트. 데이터베이스를 쓰는 테스트에는 `RUN_DB_INTEGRATION_TESTS=true`가, Yorkie에 연결하는 테스트에는 `RUN_YORKIE_INTEGRATION_TESTS=true`가 필요합니다 |

## 관련 문서 {#related}

- [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md): 백엔드와 프런트엔드의 모든 변수를 확인합니다.
- [로그인 제공업체](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md): Google 로그인을 추가합니다.
- [문제 해결](https://wafflebase.io/docs/ko/developers/self-hosting/troubleshooting.md): 백엔드가 시작되지 않을 때 참고합니다.
- [`CONTRIBUTING.md`](https://github.com/wafflebase/wafflebase/blob/main/CONTRIBUTING.md): 개발 워크플로를 설명합니다.
