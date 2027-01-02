# Docker Compose로 설치하기

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

명령 하나로 머신 한 대에서 앱, 백엔드, 데이터베이스를 포함한 전체 Wafflebase를 실행하세요. OAuth 앱, Node.js, 저장소 체크아웃은 필요 없습니다.

::: info 시작하기 전에
- Compose 2.24 이상이 포함된 [Docker](https://docs.docker.com/get-docker/), 여유 메모리 약 4GB, 디스크 10GB가 필요합니다.
- Intel이나 AMD 머신에서는 MongoDB에 AVX를 지원하는 CPU가 필요합니다. 일부 저사양 가상 머신은 지원하지 않습니다.
- 다른 사람에게 제공하려면 이 머신을 가리키는 도메인 이름을 준비하고 포트 80과 443을 여세요.
:::

## 설치하기 {#install}

1. 설치 스크립트를 실행하세요. 실행한 위치에 `wafflebase` 디렉터리를 만듭니다.

   ```bash
   curl -fsSL https://raw.githubusercontent.com/wafflebase/wafflebase/main/docker/selfhost/install.sh | sh
   ```

2. 출력된 URL을 열고, 그 아래에 나온 이메일과 비밀번호로 로그인하세요.

첫 계정의 이메일이나 다른 포트를 지정하려면 `sh -s --` 뒤에 옵션을 전달하세요.

```bash
curl -fsSL https://raw.githubusercontent.com/wafflebase/wafflebase/main/docker/selfhost/install.sh | sh -s -- --port 8090 --email you@example.com
```

도메인을 지정하기 전까지 사이트는 이 머신에서만 응답합니다. 첫 계정은 인스턴스의 [관리자](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md#backend-templates)이기도 합니다.

이 페이지의 이후 명령은 모두 `wafflebase` 디렉터리에서 실행하세요.

```bash
cd wafflebase
```

### 체크아웃에서 설치하기 {#install-from-a-checkout}

이미지를 다운로드하지 않고 소스에서 빌드하세요. 빌드하려면 Docker에 메모리 약 6GB가 필요합니다.

```bash
docker/selfhost/install.sh --build
```

파일은 `docker/selfhost`에 남으므로 이후 명령도 그 디렉터리에서 실행하세요.

### 스크립트 없이 설치하기 {#install-without-the-script}

1. [`docker/selfhost`](https://github.com/wafflebase/wafflebase/tree/main/docker/selfhost)에서 `compose.yaml`, `compose.https.yaml`, `.env.example`을 빈 디렉터리로 다운로드하세요.
2. 설정 파일을 복사하고 나만 읽을 수 있게 하세요.

   ```bash
   cp .env.example .env
   chmod 600 .env
   ```

3. `.env`를 열고 **First account**와 **Secrets** 아래의 빈 값을 모두 채우세요. 시크릿은 각각 다음 명령으로 생성하세요.

   ```bash
   openssl rand -hex 32
   ```

4. 시작하세요.

   ```bash
   docker compose up -d
   ```

## 도메인에 연결하기 {#put-it-on-a-domain}

1. 도메인의 DNS 레코드가 이 머신을 가리키게 하세요.
2. `wafflebase`가 들어 있는 디렉터리에서 도메인을 지정해 설치 스크립트를 다시 실행하세요.

   ```bash
   curl -fsSL https://raw.githubusercontent.com/wafflebase/wafflebase/main/docker/selfhost/install.sh | sh -s -- --domain office.example.com
   ```

Wafflebase가 인증서를 받아 갱신하고, 포트 80과 443에서 `https://office.example.com`을 제공합니다. 데이터와 시크릿은 그대로 유지됩니다.

::: warning 주의
이 머신이 아닌 곳에서 접속하는 사람이 있으면 https를 사용하세요. 다른 주소에서 일반 `http://`를 쓰면 비밀번호가 보호되지 않은 채 전송되고, 브라우저가 복사와 붙여넣기 일부 같은 기능을 끕니다.
:::

### 자체 리버스 프록시 사용하기 {#use-your-own-reverse-proxy}

다른 프록시가 이미 포트 80과 443을 쓰고 있다면, 그 프록시가 https를 처리하고 Wafflebase로 전달하게 하세요.

1. `.env`에서 사람들이 접속하는 주소를 설정하고, 이 머신의 프록시가 알려 주는 접속자 정보를 신뢰하도록 설정하세요.

   ```env
   PUBLIC_URL=https://office.example.com
   HTTP_BIND=127.0.0.1:8080
   TRUSTED_PROXIES=private_ranges
   ```

2. 적용하세요.

   ```bash
   docker compose up -d
   ```

3. 모든 경로를 `http://127.0.0.1:8080`으로 전달하세요. 프록시에서 `X-Forwarded-For`와 `X-Forwarded-Proto`를 설정하고, 응답 버퍼링을 끄고, 100MB 요청 본문을 허용하고, 읽기 제한 시간을 1분보다 길게 설정하세요.

::: danger 위험
`TRUSTED_PROXIES`는 `HTTP_BIND`가 `127.0.0.1:`로 시작할 때만 설정하세요. 그렇지 않으면 신뢰하는 네트워크에 있는 방문자가 다른 주소인 것처럼 속여 로그인 제한을 피할 수 있습니다.
:::

## 팀원 초대하기 {#invite-teammates}

1. 워크스페이스 설정에서 초대 링크를 만들어 팀원에게 보내세요.
2. 팀원이 링크를 열고, 비밀번호로 계정을 만들고, 워크스페이스에 참여합니다.

링크가 만료되거나 취소되기 전까지는 링크가 있는 사람은 누구나 계정을 만들 수 있습니다. [비밀번호로 로그인하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#sign-in-with-a-password)를 참고하세요.

## 비밀번호 재설정하기 {#reset-a-password}

1. 해당 사용자의 이메일 주소로 다음 명령을 실행하세요. 새 비밀번호를 출력합니다.

   ```bash
   docker compose exec backend node dist/auth/reset-local-password.js teammate@example.com
   ```

`.env`의 `LOCAL_ADMIN_PASSWORD`를 바꿔도 첫 계정의 비밀번호는 바뀌지 않습니다. 첫 계정에도 이 명령을 사용하세요.

## GitHub나 Google 로그인 추가하기 {#add-github-or-google-sign-in}

1. [로그인 제공업체](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md)의 설명대로 OAuth 앱을 만드세요. 백엔드는 사이트의 `/backend` 아래에 있으므로 콜백 URL은 `https://office.example.com/backend/auth/github/callback`과 `https://office.example.com/backend/auth/google/callback`입니다.
2. `backend.env`라는 파일에 값을 넣으세요.

   ```env
   GITHUB_CLIENT_ID=your_client_id
   GITHUB_CLIENT_SECRET=your_client_secret
   GITHUB_CALLBACK_URL=https://office.example.com/backend/auth/github/callback
   ```

3. 적용하세요.

   ```bash
   docker compose up -d
   ```

비밀번호 로그인은 계속 동작합니다. 이메일이 같아도 비밀번호 계정과 GitHub나 Google 계정은 별개의 계정으로 유지됩니다.

`backend.env`에는 `compose.yaml`이 이미 설정하는 변수를 제외하고 [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md)의 다른 변수도 넣을 수 있습니다.

## 백업하기 {#back-up}

문서마다 데이터가 PostgreSQL, MongoDB, MinIO에 나뉘어 있으므로 세 곳을 같은 시점에 백업하세요. 백업하는 동안 사이트는 오프라인입니다.

1. 데이터를 쓰는 서비스를 중지하세요.

   ```bash
   docker compose stop web backend yorkie
   ```

2. 저장소 세 곳과 시크릿을 저장하세요.

   ```bash
   mkdir -p backup
   chmod 700 backup
   docker compose exec -T postgres pg_dump -U wafflebase -Fc wafflebase > backup/postgres.dump
   docker compose exec -T mongo sh -c 'mongodump --quiet -u wafflebase -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db yorkie-meta --archive --gzip' > backup/mongo.gz
   docker run --rm -v wafflebase-selfhost_minio-data:/data:ro postgres:16 tar -cz -C /data . > backup/minio.tar.gz
   cp .env backup/env
   ```

3. 사이트를 다시 시작하세요.

   ```bash
   docker compose up -d
   ```

`backup` 디렉터리를 다른 머신에 복사하세요. `backend.env`가 있으면 함께 복사하세요.

## 복원하기 {#restore}

::: danger 위험
복원하면 현재 인스턴스의 모든 내용이 교체됩니다.
:::

1. 새 머신에서는 다른 작업보다 먼저 `backup/env`를 `wafflebase/.env`로 복사한 다음 [설치](#install)하세요. 같은 머신이면 이 단계를 건너뛰세요.
2. `backup`이 들어 있는 `wafflebase` 디렉터리에서 사이트와 파일 저장소를 중지하세요.

   ```bash
   docker compose stop web backend yorkie minio
   ```

3. 저장소 세 곳을 불러오세요.

   ```bash
   docker compose exec -T postgres dropdb -U wafflebase --force wafflebase
   docker compose exec -T postgres createdb -U wafflebase wafflebase
   docker compose exec -T postgres pg_restore -U wafflebase -d wafflebase < backup/postgres.dump
   docker compose exec -T mongo sh -c 'mongorestore --quiet -u wafflebase -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --drop --archive --gzip' < backup/mongo.gz
   docker run --rm -i -v wafflebase-selfhost_minio-data:/data postgres:16 sh -c 'find /data -mindepth 1 -delete && tar -xz -C /data' < backup/minio.tar.gz
   ```

4. 시작하세요.

   ```bash
   docker compose up -d
   ```

## 업그레이드하기 {#upgrade}

1. 먼저 [백업](#back-up)하세요. 이전 버전으로 돌아가도 데이터베이스 변경은 되돌릴 수 없습니다.
2. `wafflebase`가 들어 있는 디렉터리에서 같은 설치 명령을 다시 실행하세요.

   ```bash
   curl -fsSL https://raw.githubusercontent.com/wafflebase/wafflebase/main/docker/selfhost/install.sh | sh
   ```

새 버전을 다운로드하고, 데이터베이스를 업데이트하고, 사이트를 다시 시작합니다. `.env`와 `backend.env`는 유지하고 `compose.yaml`은 교체합니다. 직접 바꾼 내용은 `compose.override.yaml`에 보관하고, 그 파일을 `.env`의 `COMPOSE_FILE`에 추가하세요.

기본적으로 main 브랜치의 최신 빌드를 받습니다. 특정 릴리스를 유지하려면 `--version v0.7.5`처럼 태그를 전달하세요.

## 실행 중인 서비스 확인하기 {#see-what-is-running}

각 서비스와 상태를 표시합니다.

```bash
docker compose ps
```

백엔드 로그를 읽습니다.

```bash
docker compose logs backend
```

오류가 있으면 [문제 해결](https://wafflebase.io/docs/ko/developers/self-hosting/troubleshooting.md)을 참고하세요.

## 제거하기 {#uninstall}

1. 컨테이너를 중지하고 제거하세요. 데이터는 남으며, `docker compose up -d`로 사이트를 다시 띄울 수 있습니다.

   ```bash
   docker compose down
   ```

2. 모든 문서, 파일, 계정까지 삭제하려면 대신 다음을 실행하세요.

   ```bash
   docker compose down --volumes
   ```

3. `wafflebase` 디렉터리를 삭제하세요.

## 알려진 제한 사항 {#known-limitations}

- 모든 서비스가 머신 한 대에서 하나씩만 실행됩니다. 여러 개를 실행하려면 [Kubernetes에 설치하기](https://wafflebase.io/docs/ko/developers/self-hosting/kubernetes.md)를 참고하세요.
- 데스크톱 앱, iOS 앱, `wafflebase login`은 비밀번호로 로그인할 수 없습니다. CLI는 API 키와 `--server https://office.example.com/backend`로 사용할 수 있습니다.
- 이메일로 비밀번호를 재설정하는 기능은 없습니다.

## 관련 문서 {#related}

- [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md): `backend.env`에 넣을 수 있는 변수를 확인합니다.
- [로그인 제공업체](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md): GitHub, Google, Apple 로그인을 자세히 설명합니다.
- [선택 기능](https://wafflebase.io/docs/ko/developers/self-hosting/optional-features.md): 템플릿 갤러리, 레이크하우스, 분석을 켭니다.
- [문제 해결](https://wafflebase.io/docs/ko/developers/self-hosting/troubleshooting.md): 시작되지 않는 서비스가 있을 때 참고합니다.
