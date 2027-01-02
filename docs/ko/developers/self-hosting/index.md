# 직접 호스팅

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

직접 호스팅은 자체 인프라에서 Wafflebase를 운영해 문서, 계정, 파일을 직접 관리하는 서버에 보관하는 방식입니다.

Wafflebase는 Apache-2.0 라이선스 오픈소스입니다. 직접 호스팅으로 다음을 할 수 있습니다.

- 자체 도메인에서 팀 전용 인스턴스 운영하기
- 모든 문서, 계정, 업로드한 파일을 내부 네트워크에 보관하기
- `localhost`의 전체 스택에서 변경 사항을 개발하고 테스트하기

## 실행 방법 고르기 {#choose-how-to-run-it}

| 방법 | 이런 경우에 선택 |
|-----|----------------|
| [Docker Compose](https://wafflebase.io/docs/ko/developers/self-hosting/docker-compose.md) | 머신이 한 대일 때. 명령 하나로 모두 시작하며 OAuth 앱이 필요 없습니다 |
| [Kubernetes](https://wafflebase.io/docs/ko/developers/self-hosting/kubernetes.md) | 이미 클러스터를 운영하고 있고 Helm 차트를 쓰려고 할 때 |
| [수동 배포](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md) | 프런트엔드, 백엔드, 데이터베이스를 각각 원하는 주소에서 따로 호스팅할 때 |

## 실행하는 구성 요소 {#what-you-run}

Docker Compose와 Kubernetes는 같은 구성 요소를 주소 하나로 제공합니다.

```text
브라우저 ──► 웹(앱 + 프록시) ─┬─► 백엔드 ──► PostgreSQL, Blob 저장소(S3)
                              │     ▲
                              │     │ 액세스 확인
                              └─► Yorkie ──► MongoDB
```

수동으로 배포하면 프런트엔드를 직접 제공하고, 브라우저는 백엔드와 Yorkie에 각각의 주소로 접속합니다.

| 구성 요소 | 하는 일 |
|-----------|--------------|
| 프런트엔드 | 정적 파일로 된 앱. `yorkieteam/wafflebase-web` 이미지가 프록시, 이 문서와 함께 제공합니다 |
| 백엔드 | 로그인, 권한, 파일 저장, 데이터 소스, 채팅, 알림, REST API. 이미지: `yorkieteam/wafflebase` |
| Yorkie | 브라우저 사이의 문서 콘텐츠 실시간 동기화 |
| MongoDB | Yorkie가 문서 콘텐츠를 보관하는 곳. 없으면 Yorkie가 다시 시작할 때 문서를 잃습니다 |
| PostgreSQL | 계정, 워크스페이스, 문서 레코드, 폴더, 공유 링크, API 키, 채팅 채널과 메시지, 봇, 알림, 템플릿 |
| Blob 저장소 | 업로드한 파일, PDF, 이미지, 문서에 삽입한 이미지 |

## 요구 사항 {#requirements}

Docker Compose로 설치할 때는 Docker와 Compose 2.24 이상만 있으면 됩니다. 개발하거나 수동으로 배포하려면 다음이 필요합니다.

| 구성 요소 | 버전 |
|-----------|---------|
| Node.js | 22(저장소의 `.nvmrc`) |
| pnpm | 10.5.2(`corepack enable`이 고정된 버전을 사용) |
| PostgreSQL | 16으로 빌드하고 테스트합니다 |
| Docker Compose | v2(`docker-compose`가 아닌 `docker compose`) |

사용자는 비밀번호로 로그인하며, 설정했다면 GitHub, Google, Apple로도 로그인합니다. [로그인 제공업체](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md)를 참고하세요.

## 데이터가 저장되는 위치 {#where-your-data-lives}

- **PostgreSQL**: 사용자 프로필, 워크스페이스, 문서 레코드, 폴더, 공유 링크, API 키, 채팅 채널과 메시지, 봇, 신고와 차단, 알림, 템플릿 목록.
- **Yorkie의 MongoDB**: 문서 콘텐츠(셀, 텍스트, 슬라이드, 노트, 보드 요소, 댓글)와 버전 기록.
- **Blob 저장소**: 업로드한 파일과 삽입한 이미지.

세 곳을 모두 백업하세요. 직접 켜지 않는 한 제3자에게 아무것도 보내지 않습니다. Google Analytics(`VITE_GA_ID`), 오류 추적(`SENTRY_DSN`, `VITE_SENTRY_DSN`), 조회 분석, 링크된 페이지를 가져오는 채팅 링크 미리보기(`WAFFLEBASE_CHAT_UNFURL_ENABLED`)는 설정하기 전까지 각각 꺼져 있습니다. 분석 파이프라인은 직접 호스팅하는 Kafka와 StarRocks 서비스에서 실행됩니다.

## 시작하기 {#get-started}

1. [Docker Compose로 설치](https://wafflebase.io/docs/ko/developers/self-hosting/docker-compose.md)하고 로그인하세요.
2. https로 [도메인에 연결](https://wafflebase.io/docs/ko/developers/self-hosting/docker-compose.md#put-it-on-a-domain)하세요.
3. [팀원을 초대](https://wafflebase.io/docs/ko/developers/self-hosting/docker-compose.md#invite-teammates)하세요.

## 작업 {#tasks}

| 하려는 일 | 참고 |
|------------|-----|
| 머신 한 대에 인스턴스를 설치, 업그레이드, 백업, 제거하기 | [Docker Compose로 설치하기](https://wafflebase.io/docs/ko/developers/self-hosting/docker-compose.md) |
| Helm 차트 설치하기 | [Kubernetes에 설치하기](https://wafflebase.io/docs/ko/developers/self-hosting/kubernetes.md) |
| 소스에서 Wafflebase를 실행해 수정하기 | [로컬 개발](https://wafflebase.io/docs/ko/developers/self-hosting/local-development.md) |
| 환경 변수 찾아보기 | [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md) |
| 비밀번호, GitHub, Google, Apple 로그인 설정하기 | [로그인 제공업체](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md) |
| 빌드하고, 마이그레이션하고, TLS 뒤에서 실행하기 | [프로덕션에 배포하기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md) |
| 동기화 계층에서 문서별 액세스 적용하기 | [문서별 액세스 제어 켜기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md#turn-on-per-document-access-control) |
| 파일과 이미지 저장소 구성하기 | [Blob 저장소 설정하기](https://wafflebase.io/docs/ko/developers/self-hosting/deploy.md#set-up-blob-storage) |
| 분석, 레이크하우스, 오류 추적, 템플릿 갤러리 켜기 | [선택 기능](https://wafflebase.io/docs/ko/developers/self-hosting/optional-features.md) |
| 시작, 로그인, 업로드 오류 고치기 | [문제 해결](https://wafflebase.io/docs/ko/developers/self-hosting/troubleshooting.md) |

## 다음 단계 {#next-steps}

- [Docker Compose로 설치하기](https://wafflebase.io/docs/ko/developers/self-hosting/docker-compose.md): 먼저 내 머신에서 사용해 봅니다.
- [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md): 바꿀 수 있는 항목을 확인합니다.
- [CLI](https://wafflebase.io/docs/ko/developers/cli/index.md): 인스턴스가 실행되면 스크립트로 다룹니다.
