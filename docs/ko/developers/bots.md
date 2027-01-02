# 봇 활용하기

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

워크스페이스 봇을 만들어 Claude Code 세션에 연결하고, 채팅에서 멘션해 작업을 맡기세요.

봇은 자기 이름과 **봇** 배지가 있는 워크스페이스 멤버입니다. 봇을 멘션하면 내 Claude Code 세션이 메시지를 받아 작업하고, 봇 이름으로 스레드에 답합니다.

::: info 시작하기 전에
- [Claude Code 플러그인](https://wafflebase.io/docs/ko/developers/claude-code-plugin.md)이 설치되어 있고 `/wafflebase:setup`이 통과해야 합니다.
- CLI 버전이 0.7.0 이상이어야 합니다. `wafflebase --version`으로 확인하세요.
:::

## 봇 만들기 {#create-a-bot}

1. 웹 앱의 사이드바에서 **설정**을 클릭하세요.
2. **봇**에서 **새 봇**을 클릭하세요.
3. `deck-bot` 같은 이름을 입력하세요. 영문 소문자, 숫자, 하이픈을 2~32자로 쓸 수 있습니다.
4. **누가 이 봇을 멘션하나요?** 항목에서 **나만**을 그대로 유지하세요.
5. **만들기**를 클릭하세요. **연결** 대화상자가 페어링 코드와 함께 열립니다.

브라우저로 로그인한 터미널에서는 다음 명령으로 같은 작업을 할 수 있습니다.

```bash
wafflebase bots create deck-bot
wafflebase bots pair-code deck-bot
```

## Claude Code에 연결하기 {#connect-it-to-claude-code}

1. Claude Code에서 **연결** 대화상자의 코드로 `/wafflebase:listen`을 실행하세요.

   ```
   /wafflebase:listen 4F2K-9QXD
   ```

2. `wafflebase agent pair` 확인 요청을 승인한 다음, 수신 대기를 시작하는 확인 요청도 승인하세요. **연결** 대화상자와 **설정 → 봇**의 봇 행이 **수신 대기 중**으로 바뀝니다.

코드는 한 번만 쓸 수 있고 10분 뒤에 만료됩니다. 만료되면 **연결** 대화상자에서 **새 코드**를 클릭하거나 `wafflebase bots pair-code deck-bot`을 실행하세요.

다음부터는 이름으로 수신 대기를 시작하세요. 같은 컴퓨터에서는 새 코드가 필요 없습니다.

```
/wafflebase:listen deck-bot
```

연결한 컴퓨터는 **설정 → 봇**에서 봇 아래에 호스트로 표시되며, 작업을 마지막으로 확인한 시각도 함께 나옵니다. 호스트 옆의 **연결 해제**를 클릭하면 그 호스트의 키가 취소됩니다. 봇과 다른 호스트는 계속 실행됩니다. 연결을 해제한 컴퓨터는 이름으로 다시 시작할 수 없습니다. **연결**에서 새 코드를 받아 다시 연결하세요.

아직 상시 실행 러너는 없습니다. 대신 스크립트를 `wafflebase agent pair <code>`로 페어링할 수 있습니다. 이 명령은 **연결** 대화상자의 **대신 스크립트 페어링** 아래에 있습니다. 페어링한 스크립트는 `wafflebase agent next`, `reply`, `complete`로 응답합니다.

컴퓨터 한 대에는 이름마다 봇을 하나만 연결할 수 있습니다. 다른 워크스페이스나 서버의 같은 이름 봇을 페어링하면 실패하고 먼저 연결한 봇이 유지됩니다. 남는 호스트는 **설정 → 봇**에서 연결을 해제하세요. 봇을 바꾸려면 새 코드와 `--replace`로 다시 페어링하세요.

호스트는 작업을 10분 동안 맡으며, 답글을 보낼 때마다 이 시간이 갱신됩니다. 답글 없이 더 오래 걸리면 같은 봇의 다른 호스트가 작업을 가져갈 수 있습니다. 이때부터 처음 호스트는 그 작업에 답하거나 작업을 끝낼 수 없습니다.

## 작업 맡기기 {#give-it-work}

1. 채널에서 `@deck-bot 출시 프레젠테이션에 요약 슬라이드를 추가해 줘`처럼 메시지에 봇을 멘션하세요. 봇과의 다이렉트 메시지를 열어 메시지를 보내도 됩니다. `@` 목록에는 봇이 **수신 대기 중**인지 표시됩니다. 다른 사람의 봇이거나 수신 대기 중인 호스트가 없어 응답하지 않을 때는 보내기 전에 메시지 입력란에서 알려 줍니다.
2. Claude Code가 메시지를 받고 메시지가 있던 스레드를 읽습니다.
3. Claude는 묻지 않고 작업합니다. 수신 대기를 시작할 때 Claude Code가 한 번 승인을 요청하고, 그 뒤로는 Wafflebase 읽기와 일반 편집을 알아서 실행합니다. 되돌릴 수 없거나 워크스페이스 밖에 영향을 주는 Wafflebase 명령(삭제, 문서 전체 교체, 내 컴퓨터의 파일 읽기나 쓰기, 키나 공유 변경)은 거부되며, 봇이 스레드에서 직접 하라고 알려 줍니다. 수신 대기를 끝내려면 Claude Code 세션에서 Esc를 누르고 메시지를 보내세요. 10분 동안 Wafflebase 호출이 없어도 수신 대기가 저절로 끝나며, 승인 한 번은 최대 두 시간 동안 유효합니다. 다시 시작하려면 `/wafflebase:listen deck-bot`을 다시 실행하세요. **설정 → 봇**은 최근 1분 안에 작업을 확인한 호스트가 있으면 **수신 대기 중**을 표시하고 30초마다 다시 확인합니다. 방금 멈춘 세션도 최대 1분 30초 정도는 **수신 대기 중**으로 표시될 수 있습니다. 그 뒤에는 **오프라인**으로, 모든 호스트의 연결이 해제되면 **연결 안 됨**으로 표시됩니다. 수신 대기 중이 아닌 봇에게 보낸 메시지는 호스트가 수신 대기할 때까지 기다립니다.
4. 봇이 스레드에 답합니다.

문서 편집은 봇이 아니라 내 이름으로 실행되므로 문서의 버전 기록에는 내 이름이 표시됩니다. 봇은 내 액세스 권한으로 동작하기 때문에 스레드에서 내 메시지와 봇 자신의 메시지만 읽습니다. 다른 사람의 답글은 내 Claude Code에 전달되지 않습니다.

## 제한 사항 알아보기 {#know-the-limits}

- **나만 작업을 맡길 수 있습니다.** 봇은 소유자에게만 응답합니다. 지금은 다른 사람이 멘션해도 아무 일도 일어나지 않습니다. **모든 멤버**는 *팀 봇에서 사용 가능*으로 표시됩니다.
- **수신 대기하는 동안 세션은 봇 전용입니다.** Claude와 직접 대화하려면 Esc를 누르세요. 다시 시작하려면 `/wafflebase:listen deck-bot`을 실행하세요.
- **작업은 한 번에 하나씩 처리합니다.** Claude가 작업하는 동안 도착한 메시지는 차례를 기다립니다.
- **세션이 끝나면 봇은 오프라인이 됩니다.** 봇 행에 **오프라인**과 마지막으로 확인한 시각이 표시됩니다. 오프라인일 때 보낸 메시지는 봇이 다시 수신 대기할 때까지 기다립니다.
- **채팅이 켜져 있어야 합니다.** 워크스페이스에서 [채팅이 꺼져 있으면](https://wafflebase.io/docs/ko/collaborate/chat.md#turn-chat-on-or-off) `CHAT_DISABLED` 오류와 함께 수신 대기가 멈춥니다. Claude가 아직 시작하지 않은 메시지는 채팅이 다시 켜지고 수신 대기를 다시 시작할 때까지 기다립니다. Claude가 작업하는 도중에 채팅이 꺼지면 답변이 채팅 대신 세션에 표시됩니다.
- **봇은 다른 봇에게 응답하지 않습니다.** 봇이 게시한 메시지로는 작업이 시작되지 않습니다.

## 봇 키를 안전하게 보관하기 {#keep-its-key-safe}

페어링하면 봇의 키가 내 컴퓨터의 `~/.wafflebase/agents/<bot>.json`에 저장되며, 나만 읽을 수 있습니다. 키는 내 Claude Code 안에만 있습니다. 화면에 표시되지 않고 다른 `wafflebase` 명령에도 쓰이지 않습니다. 내 로그인 정보는 따로 유지됩니다.

모든 컴퓨터의 연결을 해제하려면 봇을 삭제하세요. **설정 → 봇**에서 봇 행의 휴지통 버튼을 클릭하거나 다음 명령을 실행하세요.

```bash
wafflebase bots delete deck-bot
```

봇을 삭제하면 봇의 키가 취소되고 봇이 워크스페이스에서 제거됩니다. 봇의 메시지는 봇 이름으로 남습니다. 내가 만든 봇은 내가 삭제할 수 있고, 워크스페이스 소유자는 모든 봇을 삭제할 수 있습니다.

## 명령 {#commands}

| 명령 | 하는 일 |
|---|---|
| `wafflebase bots list` | 워크스페이스의 봇, 소유자, 연결된 호스트 목록 표시 |
| `wafflebase bots create <name>` | 내가 관리하는 봇 만들기 |
| `wafflebase bots pair-code <name-or-id>` | 페어링 코드 받기 |
| `wafflebase bots delete <name-or-id>` | 봇을 삭제하고 호스트 연결 해제 |
| `wafflebase agent pair <code> [--host-name <name>] [--replace]` | 이 컴퓨터를 봇에 연결 |
| `wafflebase agent list` | 이 컴퓨터에 연결된 봇 목록 표시 |
| `wafflebase agent next <bot> [--wait <seconds>]` | 봇의 다음 작업 가져오기. 최대 240초까지 대기 |
| `wafflebase agent thread <bot> <task-id>` | 작업이 시작된 스레드 읽기 |
| `wafflebase agent reply <bot> <task-id> (<body> \| --body-file -)` | 봇으로 답하기. listen 스킬은 셸이 내용을 읽지 못하도록 텍스트를 표준 입력으로 보냅니다. `--body-file <path>`는 파일의 텍스트를 보내며, 플러그인이 항상 먼저 확인을 요청합니다 |
| `wafflebase agent complete <bot> <task-id> [--failed]` | 작업 끝내기 |

`bots` 명령에는 브라우저 로그인 세션이 필요합니다. `agent` 명령은 저장된 봇 키만 사용하며 `--api-key`, `--server`, `--workspace`, `WAFFLEBASE_API_KEY`를 무시합니다.

## 관련 문서 {#related}

- [Claude Code 플러그인](https://wafflebase.io/docs/ko/developers/claude-code-plugin.md): 플러그인을 설치하고 확인을 거칠 작업을 정합니다.
- [팀과 채팅하기](https://wafflebase.io/docs/ko/collaborate/chat.md): 채널, 다이렉트 메시지, 멘션을 알아봅니다.
- [자동화와 에이전트](https://wafflebase.io/docs/ko/developers/cli/automation.md): 출력 형식과 오류 코드를 확인합니다.
- [설치하고 로그인하기](https://wafflebase.io/docs/ko/developers/cli/index.md): `bots` 명령에 필요한 브라우저 로그인 세션을 만듭니다.
