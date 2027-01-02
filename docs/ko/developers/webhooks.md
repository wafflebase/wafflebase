# 웹훅

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

워크스페이스에서 문서, 폴더, 멤버가 바뀌면 서명된 HTTP 요청을 받아 n8n, 스크립트, 에이전트에서 처리하세요.

웹훅은 무언가 일어났다는 *사실*과 *확인할 위치*를 알려 줍니다. 문서 콘텐츠는 담지 않습니다. 수신 측은 [REST API](https://wafflebase.io/docs/ko/developers/api/index.md)나 [CLI](https://wafflebase.io/docs/ko/developers/cli/index.md)로 필요한 내용을 가져옵니다.

::: info 시작하기 전에
- 워크스페이스 소유자여야 합니다. 멤버는 웹훅 목록을 볼 수 있지만 만들거나 변경할 수 없습니다.
- 서버에서 웹훅이 켜져 있어야 합니다. [웹훅 켜기](https://wafflebase.io/docs/ko/developers/self-hosting/optional-features.md#turn-on-webhooks)를 참고하세요.
- `2xx`로 응답하는 HTTPS 엔드포인트가 필요합니다. n8n이나 Zapier의 웹훅 트리거 또는 직접 만든 서버를 쓸 수 있습니다.
:::

## 웹훅 만들기 {#create-a-webhook}

1. 워크스페이스의 **설정**을 열고 **웹훅**까지 스크롤하세요.
2. **웹훅 추가**를 클릭하세요.
3. `n8n → #contracts` 같은 **이름**과 엔드포인트 **URL**을 입력하세요.
4. 웹훅의 용도를 고르세요. 용도를 고르면 이벤트 묶음이 선택되며, 이후에도 바꿀 수 있습니다.
   - **팀 채널에 게시**: 문서 생성, 이동, 휴지통으로 이동.
   - **문서 백업 또는 색인**: 콘텐츠 업데이트, 이름 바꾸기, 휴지통으로 이동, 복원, 삭제.
   - **멤버 동기화**: 멤버 참여와 나가기.
   - **모든 이벤트**: 나중에 추가되는 이벤트를 포함한 모든 이벤트. 기본값입니다.
5. 선택 사항: **일부 폴더의 문서만**을 선택하고 폴더를 고르세요. 선택한 폴더 바로 안에 있는 문서만 해당합니다.
6. **저장하고 테스트 보내기**를 클릭하세요.

Wafflebase가 웹훅을 저장하고, 서명된 `webhook.test` 이벤트를 보내고, 결과를 보여 줍니다. 테스트에 실패해도 저장은 됩니다. 수신 측을 만들기 전에 엔드포인트부터 등록할 수 있습니다.

목록에서 웹훅을 열면 시크릿과 전송 기록을 보고, 웹훅을 끄거나 삭제할 수 있습니다.

### CLI에서 만들기 {#from-the-cli}

```bash
wafflebase webhooks create "n8n feed" https://n8n.example.com/webhook/abc \
  --event document.created --event document.moved --event document.trashed
wafflebase webhooks list
wafflebase webhooks reveal-secret <webhook-id>
wafflebase webhooks deliveries <webhook-id> --status failed
```

`get`, `update`, `delete`, `test`, `rotate-secret`, `enable`, `disable`, `redeliver`를 포함한 모든 명령은 `wafflebase webhooks --help`로 확인하세요.

## 이벤트 {#events}

| 이벤트 | 보내는 시점 |
|-------|-----------|
| `document.created` | 문서를 만들거나, 복사하거나, 템플릿으로 만들거나, 업로드할 때. `data.source.kind`는 `blank`, `copy`, `template`, `upload` 중 하나이고, `data.source.id`는 복사한 원본 문서나 템플릿입니다 |
| `document.renamed` | 문서 제목이 바뀔 때 |
| `document.moved` | 문서를 다른 폴더나 워크스페이스로 옮길 때. `from_folder`와 `to_folder`를 담습니다. 워크스페이스 사이의 이동은 양쪽에 모두 보내며 `from_workspace_id`와 `to_workspace_id`를 담습니다. 각 쪽은 자기 폴더와 링크만 볼 수 있습니다(문서가 떠난 쪽은 `to_folder: null`을 받고 `url`은 없음) |
| `document.trashed` | 문서를 휴지통으로 옮길 때 |
| `document.restored` | 문서를 휴지통에서 복원할 때 |
| `document.deleted` | 휴지통의 문서를 영구 삭제할 때. 페이로드에는 제목과 유형이 남아 있습니다 |
| `document.content_updated` | 문서 콘텐츠가 바뀌었을 때. 편집이 멈추고 약 1분 뒤에 보내며, 편집이 이어지는 동안에는 적어도 5분마다 보냅니다 |
| `folder.created`, `folder.updated`, `folder.deleted` | 폴더를 만들거나, 이름을 바꾸거나 옮기거나, 삭제할 때. 폴더 삭제로 영향을 받는 하위 폴더와 문서는 따로 이벤트를 보내지 않습니다. 폴더를 다른 워크스페이스로 옮기면 떠난 쪽에 `folder.deleted`를, 들어온 쪽에 `folder.created`를 보내고, 안에 있는 문서마다 `document.moved`도 보냅니다 |
| `member.joined`, `member.removed` | 누군가 워크스페이스에 참여하거나 나갈 때. `member: { id, username, email, role, kind }`를 담습니다 |
| `webhook.test` | **테스트 보내기**를 클릭하거나, 웹훅을 만들거나, URL을 바꿀 때 |

폴더 필터는 문서 이벤트에만 적용됩니다. 이동은 떠난 폴더와 들어온 폴더 중 하나라도 선택되어 있으면 해당합니다.

## 요청 형식 {#what-a-request-looks-like}

모든 요청은 JSON 본문이 있는 `POST`입니다.

```json
{
  "type": "document.created",
  "timestamp": "2026-11-20T09:12:44.000Z",
  "data": {
    "workspace_id": "6f1c…",
    "actor": { "id": 7, "username": "ada" },
    "document": {
      "id": "e01f…",
      "type": "sheet",
      "title": "Q4 plan",
      "folder": { "id": "a9b2…", "name": "Planning" }
    },
    "source": { "kind": "template", "id": "c3d4…" },
    "url": "https://app.example.com/s/e01f…",
    "api_url": "https://api.example.com/api/v1/workspaces/6f1c…/documents/e01f…"
  }
}
```

- `actor`는 작업한 사람입니다. `document.content_updated`에서는 `null`입니다.
- `document.content_updated`에는 그 구간에 API 키와 연결된 앱이 쓴 내역인 `api_writers`와 `oauth_writers`가 추가됩니다. [무한 반복 없이 에이전트 실행하기](#trigger-an-agent-without-looping)를 참고하세요.
- 워크스페이스 최상위에 있는 문서는 `folder`가 `null`입니다.
- `url`은 브라우저에서 문서를 여는 주소이고, `api_url`은 문서의 REST API 주소입니다. 서버가 자기 주소를 모르면 해당 값이 빠집니다.

요청에는 다음 헤더가 있습니다.

| 헤더 | 값 |
|--------|-------|
| `webhook-id` | 전송 ID. 재시도할 때마다 같으므로 중복을 건너뛰는 데 사용하세요 |
| `webhook-timestamp` | 이번 시도에 서명한 시각(Unix 초) |
| `webhook-signature` | `v1,<signature>`. 시크릿을 교체하는 동안에는 두 개를 공백으로 구분해 보냅니다 |
| `x-wafflebase-event` | 이벤트 유형 |
| `user-agent` | `Wafflebase-Webhooks/<version>` |

## 요청 검증하기 {#verify-a-request}

요청은 [Standard Webhooks](https://www.standardwebhooks.com/) 방식으로 서명하므로 모든 Standard Webhooks 라이브러리로 검증할 수 있습니다. 웹훅 페이지에서 시크릿을 복사하세요. 라이브러리 없이 Node.js로 검증하는 코드는 다음과 같습니다.

```js
import crypto from "node:crypto";

// `rawBody`는 JSON으로 파싱하기 전, 받은 그대로의 요청 본문입니다.
export function verifyWafflebase(headers, rawBody, secret) {
  const id = headers["webhook-id"];
  const timestamp = headers["webhook-timestamp"];
  const signatures = headers["webhook-signature"] ?? "";
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 5 * 60) return false;

  // 문자열 자체가 아니라 `whsec_` 뒤를 base64로 디코딩한 바이트로 서명합니다.
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = crypto
    .createHmac("sha256", key)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest();

  return signatures.split(" ").some((entry) => {
    const [version, signature] = entry.split(",");
    if (version !== "v1" || !signature) return false;
    const given = Buffer.from(signature, "base64");
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  });
}
```

`2xx`로 바로 응답하고 오래 걸리는 작업은 그 뒤에 하세요. 10초 넘게 걸리는 요청은 실패로 처리합니다.

### 시크릿 교체하기 {#rotate-the-secret}

웹훅 페이지에서 **시크릿 교체**를 클릭하세요. 이후 24시간 동안은 요청마다 새 시크릿과 이전 시크릿으로 모두 서명하므로 이벤트를 놓치지 않고 수신 측을 업데이트할 수 있습니다. 이 기간이 끝나기 전에는 다시 교체할 수 없습니다.

## 전송에 실패할 때 {#when-deliveries-fail}

`2xx` 응답만 전달된 것으로 처리합니다. 리디렉션은 따르지 않습니다.

- 실패한 전송은 5초, 5분, 30분, 2시간, 5시간, 10시간, 10시간 간격으로 재시도합니다. 8번 시도한 뒤에는 실패로 표시합니다.
- `429`를 받으면 응답에 담긴 `Retry-After`만큼, 최대 1시간까지 기다립니다.
- `410 Gone`을 받으면 웹훅을 바로 끕니다.
- 3일 동안 한 건도 전달하지 못하면 웹훅이 꺼집니다. 모든 소유자는 실패가 2일 이어지면 알림을 받습니다. 웹훅이 꺼지기 최소 하루 전입니다. 꺼질 때도 다시 알림을 받습니다.

직접 끄든 자동으로 꺼지든, 웹훅이 꺼지면 대기 중이던 이벤트를 보내지 않습니다. 꺼져 있는 동안에는 아무것도 기록하지 않습니다.

다시 켜려면 웹훅을 열고 **다시 켜기**를 클릭하세요. 함께 보낼 범위도 고르세요. 꺼질 때 대기 중이던 이벤트(기본값), 실패가 시작된 이후의 모든 이벤트, 보내지 않음 중에서 선택합니다. 테스트 이벤트는 다시 보내지 않습니다.

전송 기록에는 30일 동안의 요청과 응답이 보관됩니다. 행을 펼치면 페이로드와 응답의 처음 1KB를 볼 수 있습니다. **다시 보내기**를 클릭하면 같은 `webhook-id`로 다시 보냅니다.

## 활용 예시 {#recipes}

아래 예시는 API 키로 REST API를 사용합니다. 키를 만들려면 [첫 API 호출하기](https://wafflebase.io/docs/ko/developers/api/quickstart.md)를 참고하세요.

### 새 문서를 팀 채널에 게시하기 {#post-new-documents-to-a-team-channel}

n8n 워크플로를 사용하세요: **Webhook** 트리거 → **Mattermost**(또는 **Slack**) 노드.

1. Wafflebase에서 **팀 채널에 게시** 용도로 웹훅을 만들고, **일부 폴더의 문서만**을 선택한 다음 *Contracts*처럼 채널과 관련된 폴더를 고르세요.
2. 웹훅 URL에 n8n Webhook 트리거의 프로덕션 URL을 입력하세요.
3. Mattermost 노드에서 페이로드로 메시지를 만드세요.

   ```text
   {{ $json.body.data.actor.username }} 님이 {{ $json.body.data.document.folder.name }}에 "{{ $json.body.data.document.title }}" 추가: {{ $json.body.data.url }}
   ```

4. 본문의 `type` 필드로 분기하는 **IF** 노드를 추가해 `document.trashed`와 `document.moved`의 문구를 다르게 만드세요.

페이로드에 제목, 폴더 이름, 링크, 작업한 사람이 들어 있으므로 워크플로에서 API를 따로 호출할 필요가 없습니다.

### 문서가 바뀔 때 백업하기 {#back-up-documents-when-they-change}

`document.content_updated`, `document.renamed`, `document.deleted`를 구독하세요. 이벤트가 올 때마다 CLI로 문서를 내보내고 커밋합니다.

```bash
#!/usr/bin/env bash
# 서명을 검증한 다음, 이벤트 본문을 표준 입력으로 받아 호출됩니다.
set -euo pipefail
event=$(cat)
type=$(jq -r .type <<<"$event")
id=$(jq -r .data.document.id <<<"$event")
kind=$(jq -r .data.document.type <<<"$event")

case "$type" in
  document.deleted)
    git rm -q --ignore-unmatch "backup/$id".* ;;
  *)
    case "$kind" in
      doc)   wafflebase docs export "$id" "backup/$id.docx" --force ;;
      note)  wafflebase notes export "$id" "backup/$id.md" --force ;;
      sheet) wafflebase sheets export "$id" "backup/$id.csv" ;;
      *)     exit 0 ;;
    esac
    git add "backup/$id".* ;;
esac
git commit -qm "$type $(jq -r .data.document.title <<<"$event")" || true
```

`content_updated`는 편집이 멈출 때마다 한 번 오므로, 이어서 입력한 내용은 한 번만 내보냅니다.

### 무한 반복 없이 에이전트 실행하기 {#trigger-an-agent-without-looping}

`document.content_updated`에 반응해 REST API나 [MCP 커넥터](https://wafflebase.io/docs/ko/developers/mcp.md)로 문서를 다시 쓰는 에이전트는 자신이 쓴 내용 때문에 또 `content_updated`를 일으킵니다. 다음 두 가지를 확인해 막으세요.

1. **에이전트 자신의 쓰기.** 이벤트는 해당 구간에 일어난 쓰기를 배열 두 개로 나열합니다. 두 배열은 항상 있으며 비어 있을 수 있습니다.
   - `data.api_writers`는 API 키로 쓴 내역을 `{ api_key_id, user_id, at }` 형식으로 나열합니다. 키 ID는 `wafflebase api-keys list`로 찾으세요.
   - `data.oauth_writers`는 MCP 클라이언트 같은 연결된 앱이 쓴 내역을 `{ client_id, client_name, user_id, at }` 형식으로 나열합니다. 앱의 OAuth `client_id`와 앱이 대신하는 `user_id`를 비교하세요. `client_name`은 앱이 스스로 붙인 이름이므로 비교에 쓰지 마세요.
   - 두 목록은 참고용이며 완전한 기록이 아닙니다. 최근 API 키 작성자 20개와 최근 앱 작성자 10개만 남고, `client_name`은 100자로 잘립니다. 두 목록을 합쳐 8KB를 넘으면 가장 오래된 항목부터 빠집니다.
2. **콘텐츠 해시.** 같은 구간에 사람이 쓴 내용도 들어올 수 있으므로, 키가 일치한다고 해서 다른 변경이 없었다는 뜻은 아닙니다. 마지막으로 쓴 내용의 해시를 보관하고 비교하세요.

```js
import crypto from "node:crypto";

const MY_KEY_ID = process.env.WAFFLEBASE_API_KEY_ID;
const lastWritten = new Map(); // 문서 ID -> 에이전트가 쓴 내용의 sha256

async function onContentUpdated(event) {
  const { document, api_writers } = event.data;
  const content = await fetch(`${event.data.api_url}/content`, {
    headers: { Authorization: `Bearer ${process.env.WFB_KEY}` },
  }).then((r) => r.text());
  const hash = crypto.createHash("sha256").update(content).digest("hex");

  const wroteThis = api_writers.some((w) => w.api_key_id === MY_KEY_ID);
  if (wroteThis && lastWritten.get(document.id) === hash) return; // 직접 쓴 내용

  const updated = await runAgent(content);
  await fetch(`${event.data.api_url}/content`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${process.env.WFB_KEY}`,
      "Content-Type": "application/json",
    },
    body: updated,
  });
  lastWritten.set(
    document.id,
    crypto.createHash("sha256").update(updated).digest("hex"),
  );
}
```

OAuth로 연결한 에이전트는 대신 `oauth_writers`를 확인합니다.

```js
const wroteThis = event.data.oauth_writers.some(
  (w) => w.client_id === MY_CLIENT_ID && w.user_id === MY_USER_ID,
);
```

특정 템플릿으로 만든 문서만 처리하려면 `document.created`의 `data.source`를 확인하세요. `kind`는 `template`이고 `id`는 템플릿 ID입니다.

웹훅마다 한 시간에 최대 1,000개의 요청을 보내므로, 미처 막지 못한 반복은 끝없이 돌지 않고 느려집니다.

### 시트의 상태 열에 반응하기 {#react-to-a-status-column-in-a-sheet}

Wafflebase는 어떤 셀이 바뀌었는지 알려 주지 않습니다. 범위를 가져와 마지막에 본 값과 비교하세요.

```js
const seen = new Map(); // 행 번호 -> 상태

async function onRequestsSheetChanged(event) {
  const url = `${event.data.api_url}/tabs/${process.env.TAB_ID}/cells?range=A2:D500`;
  const cells = await fetch(url, {
    headers: { Authorization: `Bearer ${process.env.WFB_KEY}` },
  }).then((r) => r.json());

  for (const cell of cells) {
    if (!cell.ref.startsWith("D")) continue; // D열에 상태가 있음
    const row = cell.ref.slice(1);
    if (cell.value === "Approved" && seen.get(row) !== "Approved") {
      await sendApprovalEmail(row);
    }
    seen.set(row, cell.value);
  }
}
```

다시 시작해도 이메일을 또 보내지 않도록 `seen`을 영구 저장소에 보관하세요.

## 알려진 제한 사항 {#known-limitations}

- `document.content_updated`는 늦게 올 수 있고, 서버가 편집을 놓치면 오지 않습니다. 모든 변경의 기록이 아니라 내용을 가져올 때를 알리는 신호로 쓰세요.
- 이벤트는 순서가 바뀌거나 두 번 이상 올 수 있습니다. `webhook-id`로 중복을 건너뛰고 `timestamp`로 순서를 맞추세요.
- 워크스페이스마다 웹훅을 최대 10개까지 만들 수 있습니다.
- 댓글, 공유 링크, 채팅, 설문 응답 이벤트는 아직 없습니다. 설문 응답을 추적하려면 [`wafflebase forms status`](https://wafflebase.io/docs/ko/developers/cli/forms.md#form-status)나 [설문 API](https://wafflebase.io/docs/ko/developers/api/forms.md#get-a-form-s-status)를 주기적으로 확인하고 `forms responses`로 새 행을 읽으세요.
- 전송 기록은 30일 동안 보관되며 감사 로그가 아닙니다. 누가 액세스와 문서를 변경했는지 보려면 워크스페이스의 [감사 로그](https://wafflebase.io/docs/ko/collaborate/audit-log.md)를 여세요.
- 웹훅은 로그인한 상태에서 **설정**이나 CLI로만 관리할 수 있습니다. API 키로는 만들 수 없습니다.

## 관련 문서 {#related}

- [REST API](https://wafflebase.io/docs/ko/developers/api/index.md): 이벤트가 가리키는 내용을 가져옵니다.
- [웹훅 켜기](https://wafflebase.io/docs/ko/developers/self-hosting/optional-features.md#turn-on-webhooks): 직접 운영하는 서버에서 웹훅을 켭니다.
- [워크스페이스와 멤버 관리하기](https://wafflebase.io/docs/ko/collaborate/workspaces.md): 멤버를 내보내면 무엇이 꺼지는지도 다룹니다.
