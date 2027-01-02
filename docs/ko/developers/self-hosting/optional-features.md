# 선택 기능

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

구성하기 전까지 꺼져 있는 Wafflebase 기능인 조회 분석, 데이터베이스와 레이크하우스 연결, 오류 추적, 웹훅, 공개 템플릿 갤러리를 켜세요.

각 기능은 독립적입니다. 하나를 꺼도 앱의 나머지 부분에는 영향이 없습니다.

## 조회 분석 켜기 {#turn-on-share-link-analytics}

조회 분석은 멤버가 열거나 공유 링크로 연 문서의 조회수, 순 방문자와 재방문자, 머문 시간을 기록합니다. Kafka와 StarRocks에서 실행됩니다.

1. Kafka와 StarRocks를 시작하세요. 로컬에서는 Compose 프로필을 사용하세요.

   ```bash
   docker compose --profile analytics up -d
   ```

   `kafka`(`29092`)와 `starrocks`(`8030`, `9030`, `8040`)를 시작하고 토픽, 테이블, 적재 작업을 만듭니다.

2. 백엔드가 두 서비스를 가리키게 하세요.

   ```env
   WAFFLEBASE_KAFKA_ADDRESSES=localhost:29092
   WAFFLEBASE_KAFKA_TOPIC=wafflebase-view-events
   WAFFLEBASE_STARROCKS_DSN=root:@tcp(localhost:9030)/wafflebase
   ANALYTICS_PSEUDONYM_KEY=<random string of at least 32 characters>
   ```

   `ANALYTICS_PSEUDONYM_KEY`가 없으면 `JWT_SECRET`을 씁니다. 사용하는 키가 32자보다 짧으면 멤버의 조회는 기록되지 않고 공유 링크 조회만 기록됩니다. 키를 바꾸면 모든 멤버가 새 방문자로 집계되므로 같은 키를 계속 쓰세요.

3. 백엔드를 다시 시작하세요.
4. 공유 링크로 문서를 열어 조회를 기록하세요.

이제 워크스페이스 사이드바의 **분석**(`/w/<workspaceId>/analytics`)에서 **개요** 탭에 조회수가 표시됩니다. 문서를 관리하는 사람은 문서별 분석도 볼 수 있습니다. 서비스가 실행되기 전에는 변수를 설정하지 마세요. 중지된 브로커를 가리키면 연결 오류만 생깁니다.

## 데이터베이스와 레이크하우스 테이블 연결하기 {#connect-databases-and-lakehouse-tables}

스프레드시트는 외부 데이터베이스와 Iceberg, Delta 테이블에서 데이터를 읽을 수 있습니다. 사용자가 쓰는 방법은 [데이터베이스 연결하기](https://wafflebase.io/docs/ko/sheets/connect-a-database.md)와 [레이크하우스 테이블 읽기](https://wafflebase.io/docs/ko/sheets/lakehouse.md)를 참고하세요.

1. 저장할 자격 증명용 암호화 키를 생성해 설정하세요.

   ```bash
   openssl rand -hex 32
   ```

   ```env
   DATASOURCE_ENCRYPTION_KEY=<the 64 hex characters>
   ```

2. 맞춤 S3, Azure, GCS 엔드포인트나 Iceberg REST 카탈로그를 쓰려면 정확한 오리진을 하나씩 나열하세요.

   ```env
   LAKEHOUSE_ALLOWED_ENDPOINTS=https://s3.example.com,https://catalog.example.com
   ```

3. 선택 사항: 레이크하우스 테이블이 서버 자체의 디스크를 읽게 하려면 `LAKEHOUSE_ALLOW_LOCAL_PATHS=true`를 설정하고, `LAKEHOUSE_LOCAL_ROOT`에 사용할 수 있는 유일한 디렉터리를 설정하세요.
4. 백엔드를 다시 시작하세요.

`DATASOURCE_ENCRYPTION_KEY`는 안전하게 보관하고 바꾸지 마세요. 바꾸면 저장된 자격 증명을 읽을 수 없습니다. 쿼리 제한은 [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md#backend-datasources-and-lakehouse)의 `LAKEHOUSE_*` 변수로 조정하세요.

### 인터넷 없이 레이크하우스 실행하기 {#run-the-lakehouse-without-internet-access}

레이크하우스에는 DuckDB 확장 `httpfs`, `iceberg`, `delta`, `azure`, `avro`가 필요합니다. 프로덕션 이미지에는 이미 들어 있습니다(약 170MB). 이미지를 쓰지 않으면 DuckDB가 없는 확장을 처음 사용할 때 `extensions.duckdb.org`에서 다운로드합니다.

1. 서버가 인터넷에 접속할 수 없고 이미지를 쓰지 않는다면 확장을 서버의 디렉터리에 복사하세요.
2. `LAKEHOUSE_DUCKDB_EXTENSION_DIR`을 그 디렉터리로 설정하세요.

## Sentry에 오류 보고하기 {#report-errors-to-sentry}

오류 추적은 백엔드와 브라우저 오류를 직접 소유한 Sentry 프로젝트로 보냅니다. DSN을 설정하기 전까지 꺼져 있습니다.

1. 백엔드용과 프런트엔드용 Sentry 프로젝트를 하나씩 만드세요.
2. 백엔드 DSN을 설정하고 다시 시작하세요.

   ```env
   SENTRY_DSN=https://<key>@<org>.ingest.sentry.io/<project>
   ```

3. 브라우저 DSN으로 프런트엔드를 빌드하세요.

   ```bash
   VITE_SENTRY_DSN=https://<key>@<org>.ingest.sentry.io/<project> pnpm frontend build
   ```

4. 선택 사항: 소스 맵을 업로드하려면 빌드 환경에 `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`도 설정하세요. 빌드가 소스 맵을 업로드하고 `dist`에서 제거합니다.

추적은 기본적으로 10%를 샘플링합니다. `SENTRY_TRACES_SAMPLE_RATE`와 `VITE_SENTRY_TRACES_SAMPLE_RATE`로 바꾸세요. 세션 리플레이는 기록하지 않습니다.

## 웹훅 켜기 {#turn-on-webhooks}

웹훅을 켜면 워크스페이스 소유자가 서명된 이벤트를 n8n, Zapier, 자체 서버로 보낼 수 있습니다. 소유자가 하는 설정은 [웹훅](https://wafflebase.io/docs/ko/developers/webhooks.md)을 참고하세요.

1. 서명 시크릿용 암호화 키를 설정하세요. `DATASOURCE_ENCRYPTION_KEY`를 이미 설정했다면 그 키를 사용하므로 이 단계를 건너뛰어도 됩니다.

   ```env
   WAFFLEBASE_SECRETS_ENCRYPTION_KEY=<64 hex characters from openssl rand -hex 32>
   ```

2. 웹훅을 켜고 백엔드를 다시 시작하세요.

   ```env
   WAFFLEBASE_WEBHOOKS_ENABLED=true
   ```

3. 선택 사항: 웹훅이 `10.0.4.12`의 n8n처럼 내부 네트워크의 서비스에 접속하게 하세요. 허용하지 않으면 웹훅은 사설 주소와 `http://`를 거부합니다.

   ```env
   WAFFLEBASE_WEBHOOK_ALLOWED_CIDRS=10.0.4.0/24
   WAFFLEBASE_WEBHOOK_ALLOW_HTTP=true
   ```

모든 백엔드 레플리카가 전송을 처리하며 데이터베이스로 작업을 나누므로 별도 워커가 필요 없습니다. 키가 없으면 시작 로그에 `webhooks are enabled but unusable`이 표시되고, 웹훅을 만들 때도 같은 이유로 실패합니다.

## 공개 템플릿 갤러리 열기 {#open-the-public-template-gallery}

워크스페이스 템플릿과 링크 전용 템플릿은 설정 없이 동작합니다. 공개 갤러리에서는 인스턴스의 누구나 승인된 템플릿을 둘러볼 수 있습니다. 갤러리를 열려면 제출된 템플릿을 검토할 관리자와 액세스 제어 적용이 필요합니다. 사용자가 쓰는 방법은 [템플릿 사용하고 게시하기](https://wafflebase.io/docs/ko/collaborate/templates.md)를 참고하세요.

1. 액세스 제어를 켜고 적용되는지 확인하세요. [문서별 액세스 제어 켜기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md#turn-on-per-document-access-control)를 참고하세요.
2. `YORKIE_AUTH_WEBHOOK_ENFORCE=true`를 설정하세요. 갤러리에는 정확히 이 값이 필요하며, 설정하지 않은 상태로는 부족합니다.
3. 관리자의 사용자 ID를 찾으세요.

   ```sql
   SELECT id, email FROM "User";
   ```

4. ID를 설정하고 백엔드를 다시 시작하세요.

   ```env
   WAFFLEBASE_ADMIN_IDS=1,7
   ```

관리자는 계정 메뉴의 관리 그룹에서 열 수 있는 `/admin/templates`에서 제출된 템플릿을 심사하며, 새 제출이 오면 알림을 받습니다. 두 설정을 모두 마치기 전에는 게시자가 공개 갤러리에 제출할 수 없습니다.

### 시작용 템플릿으로 갤러리 채우기 {#seed-the-gallery-with-starter-templates}

1. 검토자이기도 한 사용자로 워크스페이스에 시작용 문서를 만드세요.

   ```bash
   pnpm backend seed:templates:build --workspace <workspaceId> --author <userId>
   ```

2. 썸네일을 오프라인으로 렌더링하세요. Chromium이 필요하지만 실행 중인 프런트엔드나 백엔드는 필요 없습니다.

   ```bash
   pnpm --filter @wafflebase/frontend exec playwright install chromium
   pnpm backend template:dump --out catalog.json
   pnpm frontend render:thumbnails catalog.json --out thumbs/
   ```

3. 백엔드 환경이 있는 호스트에서 각 템플릿을 게시, 제출, 승인하세요.

   ```bash
   pnpm backend sync:templates:build --author <userId> --thumbnails thumbs/
   ```

이 단계는 템플릿마다 콘텐츠를 쓰고, Yorkie 이벤트 웹훅(`/internal/yorkie/events`)이 그 쓰기를 알려 온 뒤에만 승인합니다. Yorkie 프로젝트에 이 웹훅을 반드시 등록하세요. 없으면 모든 템플릿이 그 이유를 알리는 메시지와 함께 실패하고 하나도 승인되지 않습니다.

카탈로그가 바뀔 때마다 1~3단계를 다시 실행하세요. 1단계는 그동안 추가된 시드의 문서를 만들고 기존 문서는 바꾸지 않습니다. 3단계는 그동안 추가된 템플릿을 게시하고, 콘텐츠가 바뀐 템플릿은 다시 씁니다. 바뀐 부분만 업데이트하고 다시 승인하며, 이미 나눠 준 미리보기 링크는 모두 유지합니다.

이 명령이 해당 유형을 지원하기 전에 게시한 템플릿(직접 게시했거나 이전의 `register:templates` 명령으로 게시)은 `--adopt`를 안내하는 메시지와 함께 건너뜁니다. 3단계에 `--adopt`를 전달하면 그 템플릿을 넘겨받습니다. 카드, 콘텐츠, 썸네일을 카탈로그 내용으로 다시 쓰고 다시 승인합니다. 공개 템플릿은 승인이 끝날 때까지 갤러리에서 빠집니다.

## 관련 문서 {#related}

- [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md): 이 기능이 읽는 모든 변수를 확인합니다.
- [프로덕션에 배포하기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md): 액세스 제어와 저장소를 설정합니다.
- [문제 해결](https://wafflebase.io/docs/ko/developers/self-hosting/troubleshooting.md): 기능을 켠 뒤 실패할 때 참고합니다.
