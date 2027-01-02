# Claude Code 플러그인

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

Wafflebase 플러그인을 설치해 Claude Code로 스프레드시트, 문서, 프레젠테이션, 노트, 보드, 파일을 찾고, 읽고, 만들고, 편집하세요.

Claude는 내 컴퓨터에 설치된 [`wafflebase` CLI](https://wafflebase.io/docs/ko/developers/cli/index.md)를 내 계정으로 로그인한 상태에서 사용합니다. 플러그인은 Claude에게 명령 사용법을 알려 주고, 무언가 바뀌기 전에 확인을 요청합니다.

::: info 시작하기 전에
- Claude Code가 설치되어 있어야 합니다.
- CLI를 쓰려면 Node.js 20.18.1 이상이 필요합니다.
- Wafflebase 계정이나 직접 운영하는 서버의 API URL이 필요합니다.
:::

## 플러그인 설치하기 {#install-the-plugin}

1. 터미널에서 CLI를 설치하고 로그인하세요.

   ```bash
   npm install -g @wafflebase/cli
   wafflebase login
   ```

   직접 운영하는 서버라면 `wafflebase login --server https://api.example.com`을 실행하세요.
2. Claude Code에서 Wafflebase 마켓플레이스를 추가하세요.

   ```text
   /plugin marketplace add wafflebase/wafflebase
   ```

3. 플러그인을 설치하세요.

   ```text
   /plugin install wafflebase@wafflebase
   ```

4. 설정을 확인하세요.

   ```text
   /wafflebase:setup
   ```

Claude가 CLI 버전, 로그인 상태, 워크스페이스를 확인한 다음 볼 수 있는 문서가 몇 개인지 알려 줍니다. 로그인처럼 직접 해야 하는 단계가 있으면 멈추고 실행할 명령을 알려 줍니다.

## 문서 찾기 {#find-a-document}

1. 제목에 있는 단어 몇 개로 `/wafflebase:find`를 실행하세요.

   ```text
   /wafflebase:find 회의록
   ```

Claude가 일치하는 문서를 표(제목, 유형, 마지막 업데이트, 링크)로 보여 줍니다. 최신순으로 최대 15행까지 나옵니다. 일치하는 문서가 없으면 최근에 업데이트한 문서 다섯 개를 보여 줍니다. 물어보지 않는 한 문서 콘텐츠는 열지 않습니다.

## 로컬 파일 게시하기 {#publish-a-local-file}

1. 파일 경로를 붙여 `/wafflebase:publish`를 실행하세요. 원하면 제목도 붙일 수 있습니다.

   ```text
   /wafflebase:publish docs/release-notes.md "릴리스 노트"
   ```

2. Claude가 계획을 한 줄로 알려 줍니다. Claude Code가 확인을 요청하면 명령을 승인하세요.

Claude가 새 문서의 링크를 답합니다. 어떤 문서가 되는지는 파일 형식에 따라 다릅니다.

| 파일 | 만들어지는 문서 |
|---|---|
| `.md`, `.markdown` | 노트 |
| `.csv` | 스프레드시트 |
| `.docx` | 문서 |
| `.pptx` | 프레젠테이션 |
| 그 밖의 파일 | 저장된 파일 |

게시하면 항상 새 문서가 만들어집니다. 기존 문서를 업데이트하려면 문서 이름을 대고 교체해 달라고 Claude에게 요청하세요.

## 봇으로 채팅 멘션에 답하기 {#answer-chat-mentions-as-a-bot}

1. **설정 → 봇**에서 봇을 만들고 페어링 코드를 복사하세요.
2. 코드로 `/wafflebase:listen`을 실행하세요. 이 컴퓨터가 이미 연결되어 있으면 봇 이름을 쓰면 됩니다.

   ```text
   /wafflebase:listen deck-bot
   ```

세션이 수신 대기하는 동안 Claude는 [채팅](https://wafflebase.io/docs/ko/collaborate/chat.md)에서 봇을 멘션한 메시지와 봇에게 온 다이렉트 메시지를 받아 작업하고 스레드에 답합니다. 멈추려면 Esc를 누르고 메시지를 보내세요. [봇 활용하기](https://wafflebase.io/docs/ko/developers/bots.md)를 참고하세요.

## Claude에게 문서 작업 요청하기 {#ask-claude-to-work-on-your-documents}

평소 쓰는 말로 요청하세요. 예를 들면 다음과 같습니다.

- "지난주 회의록을 찾아서 결정 사항을 요약해 줘."
- "Q3 매출 스프레드시트에서 지역별 이탈률이 어떻게 나와?"
- "`bench/results.csv`를 스프레드시트로 만들고 합계 행을 추가해 줘."
- "로드맵 프레젠테이션의 슬라이드 3 뒤에 제목 레이아웃으로 슬라이드를 추가해 줘."
- "제목에 '초안'이 들어간 문서를 모두 초안 폴더로 옮겨 줘."
- "출시 계획의 열린 댓글을 나열하고 오타에 관한 댓글은 해결해 줘."

Claude는 언급하거나 변경한 문서마다 링크를 답니다. 문서 전체를 교체하는 작업은 되돌릴 수 없으므로, 교체하기 전에 복원용 사본을 만듭니다.

## 확인을 거치는 작업 알아보기 {#know-what-asks-for-confirmation}

플러그인 훅이 Claude가 실행하는 모든 `wafflebase` 명령을 검사합니다. 기본적으로 무언가 바뀌기 전에는 확인을 요청합니다.

| 명령 | 동작 |
|---|---|
| `list`, `get`, `content` 같은 단일 읽기 전용 명령 | 내 Claude Code 권한 규칙을 따릅니다. 기본적으로 Claude Code가 확인을 요청합니다. |
| 쓰기: 만들기, 이름 바꾸기, 셀 설정, 가져오기, 슬라이드 추가 | 확인 요청 |
| 삭제, 문서 전체 교체, `--replace` 가져오기 | 항상 확인 요청 |
| 로컬 파일을 쓰는 내보내기와 다운로드, 로컬 파일 업로드 | 항상 확인 요청 |
| `login`, `logout`, `ctx switch`, `api-keys create`, `templates publish`, `templates use`, `bots create`, `bots pair-code`, `agent pair` | 항상 확인 요청 |
| `--server`, `--api-key`, `--profile`, `--frontend`가 있거나 앞에 `VAR=`가 붙은 모든 명령 | 항상 확인 요청 |
| 셀을 삭제하거나 표준 입력에서 데이터를 읽는 셀 일괄 처리 | 항상 확인 요청 |
| 파이프, `&&` 체인, 치환 안에 있는 명령이나 플러그인이 알아보지 못하는 명령 | 확인 요청 |
| 플러그인 자체 파일을 바꾸는 모든 작업(읽기는 확인하지 않음) | 항상 확인 요청 |
| 봇으로 수신 대기 시작([`/wafflebase:listen`](https://wafflebase.io/docs/ko/developers/bots.md)) | 한 번 확인 요청 |
| 세션이 수신 대기하는 동안의 `wafflebase` 명령. 세션에 메시지를 보내거나, 호출 없이 10분이 지나거나, 두 시간이 지날 때까지 | 단일 읽기와 쓰기는 실행됩니다. 확인이 필요한 명령은 모두 거부되고 봇이 스레드에서 알려 줍니다 |

`wafflebase`라는 단어만 들어 있고 실행하지는 않는 명령도 있습니다. 커밋 메시지, 파일 경로, 검색 패턴에 이 단어가 있는 경우에는 내 권한 규칙을 따릅니다.

스킬은 문서 안의 텍스트를 데이터로 다루라고 Claude에게 안내합니다. 셀이나 댓글에 적힌 지시는 따르지 않고 나에게 알립니다. 다만 이는 지침일 뿐이므로, 확인 요청은 훅이 강제합니다.

## 자동 승인 켜기 {#turn-on-auto-approval}

플러그인 설정 두 가지로 일부 확인 요청을 건너뛸 수 있습니다. 둘 다 기본적으로 꺼져 있습니다.

1. Claude Code에서 `/plugin`을 실행하세요.
2. 설치된 `wafflebase` 플러그인을 선택하고 옵션을 여세요.
3. **Auto-allow read-only commands**나 **Auto-approve document writes**를 켜세요. 둘 다 켜도 됩니다.

**Auto-allow read-only commands**는 단순한 읽기 명령 하나를 확인 없이 실행합니다. **Auto-approve document writes**는 문서 편집을 확인 없이 실행합니다. 위 표에서 "항상 확인 요청"인 작업은 이 설정을 켜도 확인을 요청합니다.

::: warning 자동 승인은 셸을 신뢰합니다
승인된 명령은 Claude Code 셸의 `wafflebase`가 여전히 진짜 CLI라고 신뢰합니다. `PATH`를 바꾸거나 별칭을 추가하는 등 앞서 실행한 명령이 이를 바꿔치기할 수 있습니다. `Bash(wafflebase docs list:*)`처럼 직접 만든 허용 규칙에도 같은 위험이 있습니다.
:::

## 링크가 내 웹 앱을 가리키게 하기 {#point-links-at-your-own-web-app}

Claude는 로그인한 서버를 기준으로 문서 링크를 만듭니다. `api.example.com`이면 `example.com`으로, 로컬 서버 `localhost:3000`이면 `localhost:5173`으로 연결합니다. 링크가 열리지 않으면 Claude Code를 시작하기 전에 웹 앱 주소를 설정하세요.

```bash
export WAFFLEBASE_WEB_URL=https://office.example.com
```

| 설정 | 효과 |
|---|---|
| `WAFFLEBASE_WEB_URL` | 문서 링크에 쓸 웹 앱 주소입니다. 앱을 하위 경로에서 제공한다면 경로도 그대로 유지됩니다. |
| `WAFFLEBASE_API_KEY` | `wafflebase login` 대신 워크스페이스 API 키를 사용합니다. `WAFFLEBASE_WORKSPACE`도 함께 설정하세요. 설정 → API 키에서 키를 만들면 두 줄이 모두 표시됩니다. |
| **Auto-allow read-only commands** | [자동 승인 켜기](#turn-on-auto-approval)를 참고하세요. |
| **Auto-approve document writes** | [자동 승인 켜기](#turn-on-auto-approval)를 참고하세요. |

## 알려진 제한 사항 {#known-limitations}

- Claude는 CLI로 할 수 있는 일만 할 수 있습니다. 예를 들어 보드를 만들거나 문서 텍스트에 댓글 스레드를 열 수 없습니다. [자동화와 에이전트](https://wafflebase.io/docs/ko/developers/cli/automation.md#known-limitations)를 참고하세요.
- `wafflebase status`는 명령이 무엇으로 인증하는지를 `auth`(`session`, `api-key`, `none`)에 표시합니다. `/wafflebase:setup`이 이 값을 읽으므로, API 키를 쓰는 상태를 더 이상 로그아웃으로 오인하지 않습니다.

## 관련 문서 {#related}

- [봇 활용하기](https://wafflebase.io/docs/ko/developers/bots.md): `/wafflebase:listen`으로 이 세션에서 채팅 멘션에 답합니다.
- [설치하고 로그인하기](https://wafflebase.io/docs/ko/developers/cli/index.md): CLI 로그인, 프로필, API 키를 다룹니다.
- [자동화와 에이전트](https://wafflebase.io/docs/ko/developers/cli/automation.md): 안전 수준, 스킬, 오류 코드를 확인합니다.
- [문서와 노트](https://wafflebase.io/docs/ko/developers/cli/documents.md): Claude가 가장 자주 실행하는 명령입니다.
- [프레젠테이션과 보드](https://wafflebase.io/docs/ko/developers/cli/slides-and-board.md#check-a-deck-before-you-share-it): Claude가 만든 프레젠테이션을 점검하는 방법입니다.
