# 설문

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

설문 정의를 읽고 바꾸고, 설문을 게시하고, 열거나 마감하고, 응답 시트를 연결하고, 응답을 읽고, 게시된 설문에 응답을 제출하는 엔드포인트입니다.

엔드포인트는 두 그룹으로 나뉩니다.

- **작성자 엔드포인트**는 `$WFB_API/workspaces/$WS/forms/$DOC` 아래에 있으며, `$DOC`는 `form` 유형의 문서입니다. 다른 워크스페이스 경로처럼 API 키나 세션을 사용하고, `PUT`과 `POST`에는 `write` 권한 범위가 필요합니다. 인증과 오류 형식은 [REST API 개요](https://wafflebase.io/docs/ko/developers/api/index.md)를 참고하세요.
- **공개 엔드포인트**는 `$WFB_API/public/forms/<publicId>` 아래에 있으며 응답자가 사용합니다. 워크스페이스와 API 키가 필요 없습니다.

같은 작업을 하는 CLI 명령은 [`wafflebase forms`](https://wafflebase.io/docs/ko/developers/cli/forms.md)입니다.

## 공통 규칙 {#conventions}

- [`POST /documents`](https://wafflebase.io/docs/ko/developers/api/documents-and-folders.md#create-a-document)에 `"type": "form"`을 보내 설문을 만드세요. 복사, 이동, 휴지통으로 이동, 버전 관리는 다른 [문서 엔드포인트](https://wafflebase.io/docs/ko/developers/api/documents-and-folders.md)로 합니다.
- 설문이 아닌 문서에서 호출하면 모든 작성자 엔드포인트가 `400 Forms are only available on form documents; "<id>" is a "<type>" document.`를 반환합니다.
- 응답자에게는 마지막으로 게시한 버전이 보입니다. 정의를 변경하면 다음에 게시할 때 반영되고, [실시간 설정](#change-live-settings)은 즉시 적용됩니다.
- 정의의 JSON 형식은 CLI와 같습니다. [설문 정의](https://wafflebase.io/docs/ko/developers/cli/forms.md#form-definition)를 참고하세요.

## 상태 {#status}

### 설문 상태 조회 {#get-a-form-s-status}

`GET /forms/<documentId>`

```bash
curl -s -H "Authorization: Bearer $WFB_KEY" "$WFB_API/workspaces/$WS/forms/$DOC"
```

설문의 게시 정보, 연결된 시트, 응답 수를 반환합니다.

```json
{
  "documentId": "4b1f0c7e-2d9a-4c1e-9f5b-8a6d3e2c1b0a",
  "publication": { "publicId": "7d2e9a40-1c3b-4f6e-8a5d-0b9c2e4f6a81", "version": 3, "publishedAt": "2026-12-18T09:30:00.000Z", "accepting": true, "audience": "members" },
  "link": { "sheetId": "9c3e5a12-7b44-4f0e-8d1a-2f6b9e0c4d77", "tabId": "tab-2", "sheetTitle": "Team offsite (Responses)" },
  "respondUrl": "https://app.example.com/r/7d2e9a40-1c3b-4f6e-8a5d-0b9c2e4f6a81",
  "counts": { "pending": 1, "applied": 41 },
  "capacity": { "used": 182044, "budget": 8000000 }
}
```

| 필드 | 설명 |
|---|---|
| `publication` | 처음 게시하기 전에는 `null`입니다. `publicId`는 응답자 링크에 들어가는 ID이며 다시 게시해도 바뀌지 않습니다. `audience`는 `members` 또는 `link`입니다. |
| `link` | 연결된 시트와 응답 탭 또는 `null` |
| `respondUrl` | `<FRONTEND_URL>/r/<publicId>`. 게시하기 전이거나 서버에 `FRONTEND_URL`이 없으면 `null`입니다. |
| `counts` | `pending`: 접수했지만 아직 시트에 쓰지 않은 응답. `applied`: 시트에 쓴 응답. |
| `capacity` | 연결된 시트에서 사용 중인 바이트와 설문이 경고를 표시하는 기준 용량. 측정 전에는 `null` |

게시, 실시간 설정, 연결도 같은 상태를 반환합니다.

## 정의 {#definition}

### 정의 읽기 {#read-the-definition}

`GET /forms/<documentId>/definition`

초안 정의를 반환합니다. 게시하지 않은 편집 내용을 포함해 공동 작업자가 지금 설문 편집기에서 보는 내용입니다.

### 정의 바꾸기 {#replace-the-definition}

`PUT /forms/<documentId>/definition`

[정의](https://wafflebase.io/docs/ko/developers/cli/forms.md#form-definition) 전체를 보내세요. 초안을 바꾸고 저장된 정의를 반환합니다.

```bash
curl -s -X PUT \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d @offsite.json \
  "$WFB_API/workspaces/$WS/forms/$DOC/definition"
```

초안을 `offsite.json`의 내용으로 바꿉니다.

- 생략한 필드에는 기본값이 들어가고, 알 수 없는 필드는 버려집니다. 생략한 항목은 제거됩니다.
- 기존 질문과 옵션의 ID를 유지해야 답변이 시트의 같은 열에 계속 들어갑니다.
- 잘못된 정의는 `400 Invalid form definition: <path> <problem>`입니다. 예: `Invalid form definition: items[1].type is not a question type`. 1 MB를 넘는 정의는 `400 Form definition is too large`입니다.
- 질문이 없는 초안도 저장할 수 있지만, 게시하려면 질문이 하나 이상 필요합니다.

::: warning 초안 전체를 바꿉니다
팀원이 같은 순간에 설문 편집기에서 편집한 내용이 사라질 수 있습니다. 변경하기 직전에 정의를 읽으세요.
:::

## 게시 {#publish}

### 설문 게시 {#publish-a-form}

`POST /forms/<documentId>/publish`

현재 초안을 게시하고 [상태](#get-a-form-s-status)를 반환합니다. 처음 게시하면 `publicId`가 생깁니다. 그다음부터는 `publicId`는 그대로이고 `version`만 1씩 늘어납니다. 게시해도 응답 시트가 연결되지는 않으므로 [응답 시트 연결](#link-a-response-sheet)을 호출하세요.

| 상태 | 원인 |
|---|---|
| `400 A form needs at least one question` | 초안에 질문이 없습니다 |
| `400 Invalid form definition: items[<n>].dateTime.weekdays match no day between start and end` | `datetime` 질문에서 선택할 수 있는 날짜가 없습니다. `dateTime.end must not be before start`도 같은 종류의 오류입니다 |
| `400 Invalid form definition: items[<n>].dateTime.capacity may be set on at most 20 questions` | 인원 제한이 있는 질문이 20개를 넘습니다 |

### 실시간 설정 변경 {#change-live-settings}

`PUT /forms/<documentId>/live-settings`

초안을 게시하지 않고 게시된 설문의 설정을 즉시 변경합니다. 필드를 하나 이상 보내세요.

| 필드 | 유형 | 설명 |
|---|---|---|
| `accepting` | boolean | `false`면 설문을 마감하고, `true`면 다시 엽니다 |
| `closedMessage` | string | 설문이 마감된 동안 표시할 메시지. 최대 10,000자 |
| `notify` | boolean | 새 응답이 오면 작성자에게 알립니다 |
| `timeZone` | string 또는 `null` | 시트의 **타임스탬프** 열과 `datetime` 질문에 사용할 IANA 시간대. `null`은 UTC입니다 |

```bash
curl -s -X PUT \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"accepting": false, "closedMessage": "Registration is closed."}' \
  "$WFB_API/workspaces/$WS/forms/$DOC/live-settings"
```

설문을 마감하고 응답자에게 표시할 메시지를 설정합니다. 상태를 반환합니다.

| 상태 | 원인 |
|---|---|
| `400 Give at least one of 'accepting', 'closedMessage', 'notify', 'timeZone'` | 본문에 알려진 필드가 없습니다 |
| `400 'accepting' must be a boolean` | 필드의 유형이 잘못되었습니다. `'timeZone' must be an IANA time zone or null`과 `'closedMessage' is too long`도 비슷한 오류입니다 |
| `409` `{ "code": "not-published" }` | 한 번도 게시하지 않은 설문입니다. 대신 초안의 `settings`를 변경하세요 |

`PUT /forms/<documentId>/accepting`은 이 엔드포인트의 예전 이름이며 같은 본문을 받습니다.

## 응답 {#responses}

### 응답 시트 연결 {#link-a-response-sheet}

`POST /forms/<documentId>/link`

| 필드 | 유형 | 필수 | 설명 |
|---|---|---|---|
| `sheetId` | string | 아니요 | 워크스페이스에 있는 기존 스프레드시트. 생략하면 설문이 있는 폴더에 `<설문 제목> (응답)`이라는 새 스프레드시트를 만듭니다 |

**타임스탬프** 열과 질문마다 열이 하나씩 있는 **설문 응답** 탭을 추가하고 상태를 반환합니다. 다시 연결하면 연결 대상이 바뀝니다. 이전 탭의 행은 유지되지만 새 행은 추가되지 않습니다.

- 스프레드시트가 아닌 `sheetId`는 `400 Form responses can only be linked to a sheet; ...`입니다.
- 빈 `sheetId`는 `400 'sheetId' must be a non-empty string`입니다.

### 응답 목록 조회 {#list-responses}

`GET /forms/<documentId>/responses`

| 쿼리 | 설명 |
|---|---|
| `offset` | 건너뛸 응답 수. 기본값 0 |
| `limit` | 1~1,000. 기본값 50 |

```bash
curl -s -H "Authorization: Bearer $WFB_KEY" \
  "$WFB_API/workspaces/$WS/forms/$DOC/responses?limit=2"
```

연결된 탭에서 처음 두 응답을 읽습니다.

```json
{
  "columns": [
    { "key": "timestamp", "title": "Timestamp" },
    { "key": "q-name", "title": "Your name" },
    { "key": "q-mode", "title": "How will you join?" }
  ],
  "rows": [
    ["2026-12-18 10:02:11", "Alice", "In person"],
    ["2026-12-18 10:05:47", "Bob", "Remotely"]
  ],
  "rowIds": ["r8", "r9"],
  "anchorColId": "c1",
  "total": 42
}
```

| 필드 | 설명 |
|---|---|
| `columns` | `key`는 `timestamp` 또는 질문 ID이고, `title`은 머리글 셀의 텍스트입니다 |
| `rows` | 셀 텍스트. 응답마다 배열이 하나씩 있고, 오래된 순이며, 값은 `columns` 순서를 따릅니다 |
| `rowIds` | `rows`의 각 항목에 해당하는 시트 행 |
| `anchorColId` | 탭의 열 ID. 행 링크를 만들 때 사용합니다. 연결된 시트가 없으면 `null` |
| `total` | 탭에 있는 응답 수 |

값은 시트에서 읽으므로 편집한 셀은 편집된 값으로 반환되고, 직접 추가한 열은 제외됩니다. 연결된 시트가 없는 설문은 빈 배열과 `total` `0`을 반환합니다. 상태에서 아직 `pending`인 응답은 탭에 없습니다. 범위를 벗어난 `limit`은 `400 'limit' must be an integer from 1 to 1000`입니다.

## 공개 엔드포인트 {#public-endpoints}

응답자가 게시된 설문을 불러오고 답할 때 사용합니다. 경로는 `$WFB_API/public/forms/<publicId>`를 기준으로 합니다.

`audience`가 `members`인 설문에서는 호출자가 세션 쿠키나 `wafflebase login`의 Bearer 토큰으로 로그인해야 하고, 설문의 워크스페이스에 속해야 합니다. 여기서는 API 키를 사용할 수 없습니다. 세션이 없으면 `401` `{ "code": "sign-in-required" }`가, 로그인했지만 멤버가 아니면 `404 Form not found`가 반환됩니다. `audience`가 `link`인 설문은 누구나 응답할 수 있으며 누가 응답했는지 기록하지 않습니다.

### 설문 불러오기 {#load-a-form}

`GET /`

```json
{
  "publicId": "7d2e9a40-1c3b-4f6e-8a5d-0b9c2e4f6a81",
  "version": 3,
  "workspaceName": "Acme",
  "definition": { "title": "Team offsite", "items": [ ... ], "theme": { ... }, "settings": { ... } },
  "accepting": true,
  "alreadyResponded": false
}
```

`definition`은 게시된 정의입니다. 설문이 마감된 동안 `accepting`은 `false`입니다. 한 번만 응답할 수 있는 설문에 멤버가 이미 답했다면 `alreadyResponded`가 `true`입니다. 알 수 없거나 삭제된 설문은 `404 Form not found`입니다.

### 예약된 시간대 집계 {#count-booked-slots}

`GET /slots?from=<YYYY-MM-DD>&to=<YYYY-MM-DD>`

인원 제한이 있는 `datetime` 질문의 예약 수를 질문 ID별, 시간대별로 반환합니다. 예약이 없는 시간대는 생략됩니다.

```json
{ "q-arrival": { "2027-03-01 09:00": { "booked": 4, "waiting": 1 }, "2027-03-01 09:30": { "booked": 2, "waiting": 0 } } }
```

- `from`과 `to`는 해당 날짜를 포함하며, 간격은 최대 31일입니다. 이를 벗어나면 `400`입니다. 예: `The window may span at most 31 days`
- 마감된 설문도 응답하므로, 예약된 시간대를 페이지에 표시할 수 있습니다.

### 응답 제출 {#submit-a-response}

`POST /responses`

| 필드 | 유형 | 필수 | 설명 |
|---|---|---|---|
| `answers` | object | 예 | 질문 ID별 답변. 각 답변은 문자열이며, 체크박스는 옵션 ID의 배열입니다. 형식은 [응답 제출](https://wafflebase.io/docs/ko/developers/cli/forms.md#submit-a-response)을 참고하세요 |
| `website` | string | 아니요 | 예약된 필드입니다. 보내지 마세요 |
| `version` | integer | 아니요 | 응답자가 불러온 `version`. 현재 버전과 다르면 응답을 거부해 응답자가 업데이트된 설문을 확인하게 합니다 |

```bash
curl -s -X POST -H "Content-Type: application/json" \
  -d '{"answers": {"q-name": "Carol", "q-mode": "o-remote"}, "version": 3}' \
  "$WFB_API/public/forms/7d2e9a40-1c3b-4f6e-8a5d-0b9c2e4f6a81/responses"
```

링크가 있는 누구나 응답할 수 있는 설문에 응답 하나를 제출합니다. `202`가 반환됩니다.

```json
{ "accepted": true, "seq": 43 }
```

인원 제한이 있는 `datetime` 질문이 있으면 반환값에 `bookings`도 포함됩니다. 예: `{ "q-arrival": { "status": "confirmed" } }` 또는 `{ "status": "waitlisted", "position": 2 }`. 제출한 응답은 몇 초 안에 시트에 들어갑니다. 알 수 없는 ID나 분기로 건너뛴 질문의 답변은 버려집니다.

| 상태 | 본문 또는 메시지 | 원인 |
|---|---|---|
| `400` | `'answers' must be an object`, `'answers.<id>' must be a string or an array of strings`, `'version' must be an integer` | 본문의 형식이 잘못되었습니다 |
| `401` | `{ "code": "sign-in-required" }` | 멤버 전용 설문에 세션 없이 요청했습니다 |
| `404` | `Form not found` | 알 수 없거나 삭제된 설문이거나, 멤버가 아닌 사람이 멤버 전용 설문에 요청했습니다 |
| `409` | `{ "code": "closed" }` | 설문이 응답을 받지 않습니다 |
| `409` | `{ "code": "already-responded" }` | 한 번만 응답할 수 있는 설문에 이 멤버가 이미 답했습니다 |
| `409` | `{ "code": "form-updated", "version": 4 }` | 그사이 설문을 다시 게시했습니다. `version`은 현재 버전입니다. 설문을 불러와 다시 제출하세요 |
| `409` | `{ "code": "slot-full", "questionId": "q-arrival" }` | 선택한 시간대가 가득 찼고 대기 신청을 받지 않습니다 |
| `413` | `Response is too large` | 본문이 64 KB를 넘습니다 |
| `422` | `{ "errors": { "q-name": "required" } }` | 답변이 설문에 맞지 않습니다. 각 값은 `required`, `invalid-option`, `invalid-value`, `too-long`, `number`, `length`, `email`, `url`, `out-of-range` 중 하나입니다 |
| `429` | `Too many responses; try again in a minute` | 요청 한도를 넘었습니다 |

`regex` 종류의 유효성 검사 규칙은 응답자 페이지에서만 확인하며 여기서는 확인하지 않습니다.

## 요청 한도 {#rate-limits}

일반 한도인 IP 주소당 분당 120개는 모든 경로에 적용됩니다. 공개 엔드포인트에는 설문별 한도가 추가됩니다.

| 경로 | 한도 |
|---|---|
| `POST /responses`, 멤버 전용 설문 | 멤버당 분당 10개 |
| `POST /responses`, 링크 공개 설문 | IP 주소당 분당 60개 |
| `GET /slots` | 멤버당 분당 60개. 로그인하지 않았으면 IP 주소당 분당 60개 |

CAPTCHA는 없습니다.

## 제한 사항 {#limits}

- 정의에는 항목을 최대 500개, 질문마다 옵션을 최대 500개까지 넣을 수 있습니다. ID는 최대 64자입니다. 제목, 설명, 메시지는 최대 10,000자입니다. 정의 전체는 최대 1 MB입니다.
- 단답형 답변은 최대 1,000자, 장문형 답변은 최대 10,000자입니다.
- 새 응답이 와도 웹훅 이벤트는 발생하지 않습니다. [설문 상태 조회](#get-a-form-s-status)를 반복 호출해 `counts`를 비교한 다음 [응답](#list-responses)을 읽으세요.

## 관련 문서 {#related}

- [`wafflebase forms`](https://wafflebase.io/docs/ko/developers/cli/forms.md): 터미널에서 같은 작업을 하고 정의 형식을 확인합니다.
- [설문 게시하고 응답 모으기](https://wafflebase.io/docs/ko/forms/collect-responses.md): 브라우저에서 같은 작업을 합니다.
- [문서와 폴더](https://wafflebase.io/docs/ko/developers/api/documents-and-folders.md): 설문을 만들고, 복사하고, 버전을 관리합니다.
- [MCP 서버 사용하기](https://wafflebase.io/docs/ko/developers/mcp.md): 에이전트가 설문을 만들고 게시하게 합니다.
