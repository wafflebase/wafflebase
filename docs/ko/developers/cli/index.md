# 설치하고 로그인하기

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

`wafflebase` 명령줄 도구를 설치하고 로그인한 다음, 명령을 실행할 워크스페이스를 고릅니다.

CLI는 브라우저에서 여는 것과 똑같은 문서를 읽고 편집합니다. 스프레드시트, 문서, 프레젠테이션, 노트, 보드, 설문, 저장된 파일을 모두 다룰 수 있습니다. 모든 명령은 기본적으로 JSON을 출력하므로 `jq`나 스크립트, 에이전트에 바로 넘길 수 있습니다.

::: info 시작하기 전에
- Node.js 20.18.1 이상이 필요합니다.
- Wafflebase 계정이 필요합니다. 직접 운영하는 서버를 쓰려면 `https://api.example.com` 같은 API URL도 있어야 합니다.
:::

## CLI 설치하기 {#install-the-cli}

1. 패키지를 전역으로 설치하세요.

   ```bash
   npm install -g @wafflebase/cli
   ```

2. 실행되는지 확인하세요.

   ```bash
   wafflebase --version
   ```

CLI 버전이 출력됩니다.

CLI 버전을 프로젝트 하나에 고정하려면 `npm install -D @wafflebase/cli`로 개발 의존성에 추가하고 `npx wafflebase`로 실행하세요.

## 브라우저로 로그인하기 {#sign-in-with-your-browser}

1. 다음 명령을 실행하세요.

   ```bash
   wafflebase login
   ```

   직접 운영하는 서버에 로그인하려면 `wafflebase login --server https://api.example.com`처럼 API URL을 붙이세요. `login`은 이 플래그만 읽고 `WAFFLEBASE_SERVER`는 읽지 않습니다. 이후 명령은 로그인한 서버를 사용합니다.
2. 브라우저에 **Continue signing in to the Wafflebase CLI?** 페이지가 열립니다. **Continue**를 클릭하세요.
3. 브라우저에서 요청하면 GitHub로 로그인하세요.
4. 터미널로 돌아오세요. 속한 워크스페이스가 둘 이상이면 사용할 워크스페이스의 번호를 입력하고 `Enter`를 누르세요.

터미널에 `Logged in as <username>.`이 출력됩니다. 세션은 `~/.wafflebase/session.json`에 저장되고 만료되면 자동으로 갱신됩니다. 브라우저 로그인은 5분 안에 마쳐야 합니다.

![Wafflebase CLI 로그인을 계속할지 묻는 브라우저 페이지와 Continue 버튼](https://wafflebase.io/docs/images/developers/cli-login-confirm.png)

CLI는 로그인 URL도 출력하므로 브라우저가 열리지 않으면 직접 열 수 있습니다. CI 로그처럼 출력 대상이 터미널이 아니면 URL을 비공개 파일에 쓰고 그 파일의 경로를 대신 출력합니다. 이 URL에는 일회용 비밀 값이 들어 있으니 공유하지 마세요.

### 로그인한 계정 확인하기 {#check-who-you-are-signed-in-as}

```bash
wafflebase status
```

출력에는 `loggedIn`, `auth`, `user`, `email`, `server`, `workspaceId`, `workspaceName`, `session`(`valid` 또는 `expired`), `expiresAt`이 들어 있습니다. 만료된 세션은 다음 명령을 실행할 때 자동으로 갱신됩니다. `loggedIn`은 브라우저 세션이 있는지를, `auth`는 명령이 실제로 사용하는 인증 수단을 나타냅니다. `auth`의 값은 `session`, `api-key`, `none` 중 하나입니다. API 키는 세션보다 우선하며, 이때 `workspaceId`는 키가 속한 워크스페이스입니다.

### 로그아웃하기 {#sign-out}

```bash
wafflebase logout
```

저장된 세션을 삭제합니다.

### 오래된 서버에 로그인하기 {#sign-in-to-an-older-server}

`--allow-unbound-callback`을 붙이면 현재 로그인 확인 절차를 지원하지 않는 오래된 직접 호스팅하는 서버에서도 `wafflebase login`을 마칠 수 있습니다. 이 옵션을 켜면 CLI는 로그인 콜백이 이번 로그인에서 온 것인지 확인하지 않고 모두 받아들입니다. 컴퓨터에서 실행 중인 프로그램이나 로그인을 기다리는 동안 연 웹 페이지가 자기가 고른 계정으로 로그인을 마쳐, 다른 사람 계정으로 로그인하게 만들 수 있습니다. 이 옵션을 쓰면 CLI가 경고를 출력합니다. 가능하면 이 옵션 대신 서버를 업그레이드하세요.

## 워크스페이스 전환하기 {#switch-workspaces}

1. 속한 워크스페이스 목록을 확인하세요.

   ```bash
   wafflebase ctx list --format table
   ```

2. 이름이나 ID로 전환하세요.

   ```bash
   wafflebase ctx switch "Marketing"
   ```

이름은 대소문자만 빼고 정확히 일치해야 합니다. 워크스페이스 ID 전체를 넘겨도 되고, 그렇게 시작하는 워크스페이스 ID가 하나뿐이면 앞부분만 넘겨도 됩니다. `ctx`는 브라우저 세션에서만 작동합니다. 전환하지 않고 명령 하나만 다른 워크스페이스에서 실행하려면 `--workspace <id>`를 붙이세요.

## API 키로 인증하기 {#use-an-api-key-instead}

브라우저를 쓸 수 없는 스크립트와 CI에서는 API 키를 사용하세요. 키는 워크스페이스 하나에 속하므로 항상 워크스페이스 ID를 함께 넘기세요.

1. 웹 앱의 **설정 > API 키 > API 키 만들기**에서 키를 만들거나, 로그인한 상태에서 `wafflebase api-keys create "CI"`를 실행하세요. [자동화와 에이전트](https://wafflebase.io/docs/ko/developers/cli/automation.md#create-and-revoke-api-keys)를 참고하세요.
2. 키를 워크스페이스 ID나 슬러그와 함께 환경 변수로 내보내세요. 슬러그는 웹 앱 주소에서 `/w/` 뒤에 오는 부분입니다.

   ```bash
   export WAFFLEBASE_API_KEY=wfb_your_key
   export WAFFLEBASE_WORKSPACE=your-workspace-id
   ```

3. 명령을 실행해 작동하는지 확인하세요.

   ```bash
   wafflebase docs list
   ```

`--api-key`나 `WAFFLEBASE_API_KEY`로 넘긴 키는 저장된 브라우저 세션보다 우선합니다. `api-keys`, `bots`, `templates publish`, `templates use`, `slides render`는 브라우저 세션이 필요하며 키를 받지 않습니다. `agent` 명령은 저장된 봇 키만 사용합니다. [봇 활용하기](https://wafflebase.io/docs/ko/developers/bots.md#keep-its-key-safe)를 참고하세요.

::: danger API 키를 비밀로 유지하세요
키는 키를 만든 멤버의 자격으로 작동하며, 해당 워크스페이스를 읽고 쓸 수 있습니다. 저장소에 넣지 말고 CI의 비밀 저장소에 보관하세요. 유출된 키는 `wafflebase api-keys revoke <key-id>`로 폐기하세요.
:::

## 프로필에 설정 저장하기 {#save-settings-in-a-profile}

반복해서 쓰는 설정은 `~/.wafflebase/config.yaml`에 저장하세요.

```yaml
profiles:
  default:
    server: https://api.wafflebase.io
    workspace: your-workspace-id
  selfhosted:
    server: https://api.example.com
    api-key: wfb_your_key
    workspace: another-workspace-id
```

프로필은 `--profile`로 고릅니다.

```bash
wafflebase --profile selfhosted docs list
```

CLI는 다음 순서로 인증 정보를 찾아 가장 먼저 찾은 정보를 사용합니다.

1. `--api-key` 또는 `WAFFLEBASE_API_KEY`로 넘긴 API 키
2. `wafflebase login`으로 저장한 브라우저 세션
3. 프로필의 `api-key`

서버와 워크스페이스는 명령줄 플래그, 환경 변수, 저장된 브라우저 세션, 프로필 순으로 찾습니다.

::: info 브라우저 세션이 있으면 프로필의 API 키를 쓰지 않습니다
로그인한 상태에서는 `--profile selfhosted`를 붙여도 브라우저 세션과 그 세션의 서버를 사용합니다. 프로필의 키를 사용하려면 먼저 `wafflebase logout`을 실행하거나 `WAFFLEBASE_API_KEY`로 키를 넘기세요.
:::

| 변수 | 설정하는 값 |
|---|---|
| `WAFFLEBASE_SERVER` | API 서버 URL. 기본값은 `https://api.wafflebase.io`입니다. |
| `WAFFLEBASE_API_KEY` | API 키. 설정하면 브라우저 세션 대신 사용합니다. |
| `WAFFLEBASE_WORKSPACE` | 워크스페이스 ID. |
| `WAFFLEBASE_CONFIG` | `~/.wafflebase/config.yaml` 대신 사용할 구성 파일 경로. |
| `WAFFLEBASE_SESSION` | `~/.wafflebase/session.json` 대신 사용할 브라우저 세션 파일 경로. |
| `WAFFLEBASE_FRONTEND_URL` | 서버 주소로 알아낼 수 없을 때 `slides render`가 사용할 웹 앱 URL. |

## 전역 옵션 {#global-options}

다음 옵션은 모든 명령에서 작동합니다. 명령 이름 앞이나 뒤에 붙이세요.

| 플래그 | 설명 | 기본값 |
|---|---|---|
| `--server <url>` | API 서버 URL | `https://api.wafflebase.io` |
| `--api-key <key>` | API 키 | 없음 |
| `--workspace <id>` | 워크스페이스 ID | 현재 워크스페이스 |
| `--profile <name>` | 구성 파일의 프로필 | `default` |
| `--format <fmt>` | 출력 형식: `json`, `table`, `csv`, `yaml` | `json` |
| `--quiet` | 진행 알림을 숨깁니다. 결과와 오류는 그대로 출력합니다. | 꺼짐 |
| `--verbose` | 더 자세히 출력합니다 | 꺼짐 |
| `--dry-run` | 요청을 보내지 않고 출력만 합니다 | 꺼짐 |
| `-V`, `--version` | CLI 버전을 출력합니다 | |
| `--help` | 명령의 도움말을 표시합니다. 예: `wafflebase sheets cells --help` | |

`--format`에는 `content` 명령에서 `md`와 `text`를, `export` 명령에서 `pdf`, `docx`, `pptx`, `md`를 추가로 쓸 수 있습니다. 받을 수 있는 값은 명령별 설명을 확인하세요.

## 명령 네임스페이스 {#command-namespaces}

명령은 다루는 대상에 따라 묶여 있습니다. 단수형도 별칭으로 쓸 수 있어서 `wafflebase doc list`는 `wafflebase docs list`와 같습니다.

| 네임스페이스 | 별칭 | 하는 일 | 참조 |
|---|---|---|---|
| `docs` | `doc`, `document`, `documents` | 모든 유형의 문서 목록 조회, 만들기, 복사, 이동, 삭제와 문서(doc) 읽기, 가져오기, 내보내기 | [문서와 노트](https://wafflebase.io/docs/ko/developers/cli/documents.md) |
| `notes` | `note` | Markdown 노트 | [문서와 노트](https://wafflebase.io/docs/ko/developers/cli/documents.md#notes) |
| `folders` | `folder` | 워크스페이스 폴더 | [문서와 노트](https://wafflebase.io/docs/ko/developers/cli/documents.md#folders) |
| `comments` | `comment` | 댓글 스레드 | [문서와 노트](https://wafflebase.io/docs/ko/developers/cli/documents.md#comments) |
| `templates` | `template` | 템플릿 둘러보기, 게시, 사용 | [문서와 노트](https://wafflebase.io/docs/ko/developers/cli/documents.md#templates) |
| `sheets` | `sheet`, `spreadsheet`, `spreadsheets` | 탭, 셀, 행과 열, 서식, 차트 | [스프레드시트](https://wafflebase.io/docs/ko/developers/cli/sheets.md) |
| `slides` | `slide`, `deck` | 프레젠테이션, 슬라이드, 가져오기와 내보내기, 검사와 렌더링 | [프레젠테이션과 보드](https://wafflebase.io/docs/ko/developers/cli/slides-and-board.md) |
| `board` | `boards` | 보드 요소, 스티커 메모, 섹션 | [프레젠테이션과 보드](https://wafflebase.io/docs/ko/developers/cli/slides-and-board.md#boards) |
| `forms` | `form` | 설문 만들기, 편집, 게시, 응답 시트 연결, 응답 읽기와 제출 | [설문](https://wafflebase.io/docs/ko/developers/cli/forms.md) |
| `files` | `file` | 모든 파일을 문서로 저장 | [파일과 이미지](https://wafflebase.io/docs/ko/developers/cli/files-and-images.md) |
| `images` | `image` | 문서에 삽입하는 워크스페이스 이미지 | [파일과 이미지](https://wafflebase.io/docs/ko/developers/cli/files-and-images.md#workspace-images) |
| `api-keys` | `api-key` | API 키 만들기, 목록 조회, 폐기 | [자동화와 에이전트](https://wafflebase.io/docs/ko/developers/cli/automation.md#create-and-revoke-api-keys) |
| `bots` | `bot` | 워크스페이스 봇 만들기, 목록 조회, 삭제, 페어링 코드 발급 | [봇 활용하기](https://wafflebase.io/docs/ko/developers/bots.md) |
| `agent` | | 이 컴퓨터를 봇에 연결하고 봇에게 온 작업에 응답 | [봇 활용하기](https://wafflebase.io/docs/ko/developers/bots.md#commands) |
| `schema` | | 명령의 매개변수와 출력 설명 | [자동화와 에이전트](https://wafflebase.io/docs/ko/developers/cli/automation.md#look-up-a-command-with-schema) |
| `login`, `logout`, `status`, `ctx` | | 로그인과 워크스페이스 선택 | 이 페이지 |

## 관련 문서 {#related}

- [문서와 노트](https://wafflebase.io/docs/ko/developers/cli/documents.md): 문서 목록을 조회하고, 만들고, 변환합니다
- [스프레드시트](https://wafflebase.io/docs/ko/developers/cli/sheets.md): 스크립트로 셀을 읽고 씁니다
- [자동화와 에이전트](https://wafflebase.io/docs/ko/developers/cli/automation.md): 출력 형식, 오류, 종료 코드를 알아봅니다
- [Claude Code 플러그인](https://wafflebase.io/docs/ko/developers/claude-code-plugin.md): Claude가 이 명령을 대신 실행하게 합니다
- [로그인 제공업체](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md): 직접 운영하는 서버에서 CLI 로그인이 실패할 때 확인합니다
