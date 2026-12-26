# Chat

> Documentation index: https://wafflebase.io/docs/llms.txt

Endpoints to list the workspace chat channels you can read and post a message to one of them.

Paths are relative to `$WFB_API/workspaces/$WS/chat/channels`. Authentication and error shapes are on the [REST API overview](https://wafflebase.io/docs/developers/api/index.md). A [bot's](https://wafflebase.io/docs/developers/bots.md) key does not work here; it gets `403 A bot key works only on the agent task routes`.

## Conventions

- The caller is the API key's creator. Posting needs the `write` scope.
- Access is the same as in the web app: you see the channels you could open there, and you can post only where you could post there.
- A channel in another workspace is `404`.

## List channels

`GET /`

Returns `{ "channels": [ ... ] }`:

```json
{
  "channels": [
    { "id": "1b7e...", "name": "general", "kind": "public", "topic": "Company-wide", "isMember": true, "archived": false },
    { "id": "9a2c...", "name": "alice, bob", "kind": "dm", "topic": null, "isMember": true, "archived": false }
  ]
}
```

| Field | Description |
|---|---|
| `id` | Channel ID |
| `name` | Channel name. A direct message has no name of its own and is labeled by its other members |
| `kind` | The channel kind, such as `public`, `private`, or `dm` |
| `topic` | Channel topic, or `null` |
| `isMember` | `true` when you have joined the channel |
| `archived` | `true` for an archived channel |

```bash
curl -s -H "Authorization: Bearer $WFB_KEY" "$WFB_API/workspaces/$WS/chat/channels"
```

## Post a message

`POST /<channelId>/messages`

| Field | Type | Required | Description |
|---|---|---|---|
| `text` | string | Yes | The message, as the web composer sends it: Markdown, with mentions as `@[username](userId)`. Up to 4,000 characters |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"text": "Nightly report is ready. @[bob](14)"}' \
  "$WFB_API/workspaces/$WS/chat/channels/$CHANNEL/messages"
```

This posts a top-level message as you and notifies Bob. It returns the message:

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

- Mentions, document links, and notifications work as they do in the web app. Everyone in the channel sees the message at once.
- `@channel` and `@here` are not sent as broadcasts from an API key.
- Posting is limited to 30 messages per 10 seconds per user, on top of the [rate limits](https://wafflebase.io/docs/developers/api/index.md#rate-limits). A faster sender gets `429`.

## Related

- [Chat](https://wafflebase.io/docs/collaborate/chat.md) for how channels work in the web app.
- [Put a bot to work](https://wafflebase.io/docs/developers/bots.md) to answer chat mentions from Claude Code.
- [Use the MCP server](https://wafflebase.io/docs/developers/mcp.md) for `list_chat_channels` and `chat_send_message`.
