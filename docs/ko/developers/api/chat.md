# 채팅

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

읽을 수 있는 워크스페이스 채팅 채널의 목록을 조회하고 채널에 메시지를 보내는 엔드포인트입니다.

경로는 `$WFB_API/workspaces/$WS/chat/channels`를 기준으로 합니다. 인증과 오류 형식은 [REST API 개요](https://wafflebase.io/docs/ko/developers/api/index.md)를 참고하세요. [봇](https://wafflebase.io/docs/ko/developers/bots.md) 키는 여기서 동작하지 않으며 `403 A bot key works only on the agent task routes`가 반환됩니다.

## 공통 규칙 {#conventions}

- 호출자는 API 키를 만든 사람입니다. 메시지를 보내려면 `write` 권한 범위가 필요합니다.
- 액세스 권한은 웹 앱과 같습니다. 웹 앱에서 열 수 있는 채널만 보이고, 웹 앱에서 메시지를 보낼 수 있는 채널에만 보낼 수 있습니다.
- 다른 워크스페이스의 채널은 `404`입니다.

## 채널 목록 조회 {#list-channels}

`GET /`

`{ "channels": [ ... ] }`를 반환합니다.

```json
{
  "channels": [
    { "id": "1b7e...", "name": "general", "kind": "public", "topic": "Company-wide", "isMember": true, "archived": false },
    { "id": "9a2c...", "name": "alice, bob", "kind": "dm", "topic": null, "isMember": true, "archived": false }
  ]
}
```

| 필드 | 설명 |
|---|---|
| `id` | 채널 ID |
| `name` | 채널 이름. 다이렉트 메시지는 자체 이름이 없어 다른 멤버의 이름으로 표시됩니다 |
| `kind` | 채널 종류. 예: `public`, `private`, `dm` |
| `topic` | 채널 주제 또는 `null` |
| `isMember` | 채널에 참여했으면 `true` |
| `archived` | 보관된 채널이면 `true` |

```bash
curl -s -H "Authorization: Bearer $WFB_KEY" "$WFB_API/workspaces/$WS/chat/channels"
```

## 메시지 보내기 {#post-a-message}

`POST /<channelId>/messages`

| 필드 | 유형 | 필수 | 설명 |
|---|---|---|---|
| `text` | string | 예 | 메시지. 웹의 메시지 입력창과 같은 형식의 Markdown이며 멘션은 `@[username](userId)`로 씁니다. 최대 4,000자 |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"text": "Nightly report is ready. @[bob](14)"}' \
  "$WFB_API/workspaces/$WS/chat/channels/$CHANNEL/messages"
```

키를 만든 사람의 이름으로 최상위 메시지를 보내고 Bob에게 알립니다. 다음과 같이 메시지를 반환합니다.

```json
{
  "id": "c41f...",
  "channelId": "1b7e...",
  "seq": 128,
  "body": "Nightly report is ready. @[bob](14)",
  "author": { "id": 12, "username": "alice" },
  "createdAt": "2026-12-14T09:00:00.000Z"
}
```

- 멘션, 문서 링크, 알림은 웹 앱과 똑같이 동작합니다. 채널에 있는 모든 사람에게 메시지가 즉시 표시됩니다.
- API 키로 보낸 `@channel`과 `@here`는 전체 알림으로 전송되지 않습니다.
- 메시지는 [요청 한도](https://wafflebase.io/docs/ko/developers/api/index.md#rate-limits)와 별도로 사용자마다 10초에 30개까지 보낼 수 있습니다. 이보다 빠르게 보내면 `429`가 반환됩니다.

## 관련 문서 {#related}

- [채팅](https://wafflebase.io/docs/ko/collaborate/chat.md): 웹 앱에서 채널이 어떻게 동작하는지 알아봅니다.
- [봇 활용하기](https://wafflebase.io/docs/ko/developers/bots.md): Claude Code에서 채팅 멘션에 답합니다.
- [MCP 서버 사용하기](https://wafflebase.io/docs/ko/developers/mcp.md): `list_chat_channels`와 `chat_send_message`를 사용합니다.
