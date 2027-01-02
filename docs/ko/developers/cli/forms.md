# 설문

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

[설문](https://wafflebase.io/docs/ko/forms/index.md)을 만들고 게시하고 응답을 읽는 `forms` 명령의 참조 문서입니다.

표기 규칙: `<doc-id>`는 설문의 문서 ID입니다. `<public-id>`는 설문지 링크에 들어 있는 ID이며, `forms status` 출력의 `publication.publicId`와 같습니다. `form`도 별칭으로 쓸 수 있어서 `wafflebase form status`는 `wafflebase forms status`와 같습니다. 모든 명령에 `--dry-run`을 붙일 수 있습니다. 설문이 아닌 문서에 쓰면 `400 Forms are only available on form documents; ...`로 실패합니다.

```bash
wafflebase forms create --title "Team offsite" --from-json offsite.json
wafflebase forms publish <doc-id>
wafflebase forms status <doc-id>
wafflebase forms responses <doc-id> --format table
```

이 네 명령은 차례로 정의 파일로 설문을 만들고, 게시하고, 링크와 응답 수를 출력하고, 응답을 나열합니다.

## 설문 만들기 {#create-a-form}

```bash
wafflebase forms create --title "Equipment request"
wafflebase forms create --title "Team offsite" --from-json offsite.json
```

| 플래그 | 설명 | 기본값 |
|---|---|---|
| `--title <title>` | 문서 제목. 필수입니다. 정의에 제목이 없으면 설문 제목으로도 씁니다. | |
| `--from-json <file>` | 새 설문에 저장할 [정의](#form-definition) | 빈 설문 |

새 문서의 정보를 출력합니다. `--from-json`을 붙이면 서버가 저장한 정의가 `definition`에 함께 나옵니다.

- 문서를 만들기 전에 파일을 읽고 JSON인지 검사하므로, 파일이 잘못되어도 빈 설문이 남지 않습니다.
- 서버가 정의를 거부해도 설문은 남아 있습니다. CLI가 표준 오류에 설문의 ID를 출력하니, 파일을 고친 다음 `forms set`을 실행하세요.
- `--dry-run`을 붙이면 요청 두 개를 모두 출력합니다. 아직 ID가 없으므로 두 번째 요청에는 설문이 `:id`로 표시됩니다.

`POST /documents`에 `"type": "form"`을 넘겨도 설문을 만들 수 있습니다. [문서 만들기](https://wafflebase.io/docs/ko/developers/api/documents-and-folders.md#create-a-document)를 참고하세요.

## 정의 읽고 교체하기 {#read-and-replace-the-definition}

```bash
wafflebase forms get <doc-id> > form.json
# form.json 편집
wafflebase forms set <doc-id> --from-json form.json
```

| 명령 | 하는 일 |
|---|---|
| `forms get <doc-id>` | 초안 정의를 출력합니다. 아직 게시하지 않은 편집까지 포함해 지금 설문 편집기에 보이는 내용입니다. |
| `forms set <doc-id> --from-json <file>` | 초안 전체를 파일 내용으로 교체하고 저장된 정의를 출력합니다. |

`forms set`은 병합하지 않습니다. 생략한 필드는 기본값이 되고, 생략한 항목은 제거됩니다. 변경 사항은 다음에 `forms publish`를 실행하면 응답자에게 보입니다. 정의가 잘못되면 `400 Invalid form definition: <path> <problem>`으로 실패합니다. 예: `Invalid form definition: items[2].options[0].id is a duplicate`.

::: warning 같은 시점에 설문 편집기에서 편집한 내용은 사라질 수 있습니다
`forms set`은 초안을 통째로 교체합니다. 편집하기 직전에 `forms get`을 실행하고, 브라우저에서 설문을 편집하는 팀원에게 미리 알리세요.
:::

## 설문 게시하기 {#publish-a-form}

```bash
wafflebase forms publish <doc-id>
```

현재 초안을 게시하고 [상태](#form-status)를 출력합니다. 처음 게시하면 설문지 링크가 생깁니다. 다시 게시하면 링크는 그대로이고 `publication.version`이 1 늘어납니다. 게시할 때 응답 시트를 만들지는 않습니다. 응답 시트가 필요하면 [`forms link`](#link-a-response-sheet)를 실행하세요.

- 질문이 없는 초안은 `400 A form needs at least one question`으로 실패합니다.
- 날짜와 요일 조건에 맞는 날이 하루도 없는 `datetime` 질문이 있으면 `400`으로 실패합니다. 예: `Invalid form definition: items[3].dateTime.weekdays match no day between start and end`.
- 정원(`capacity`)은 설문 하나에서 질문 20개까지만 지정할 수 있습니다.

설문을 마감하거나 다시 여는 명령, 알림이나 시간대를 바꾸는 명령은 없습니다. [`PUT /live-settings`](https://wafflebase.io/docs/ko/developers/api/forms.md#change-live-settings)나 설문의 **설정** 탭을 사용하세요.

## 응답 시트 연결하기 {#link-a-response-sheet}

```bash
wafflebase forms link <doc-id>
wafflebase forms link <doc-id> --sheet <sheet-id>
```

| 플래그 | 설명 | 기본값 |
|---|---|---|
| `--sheet <sheet-id>` | 이 기존 스프레드시트에 응답 탭을 추가합니다 | 새 스프레드시트 |

`--sheet`가 없으면 설문과 같은 폴더에 `<설문 제목> (응답)`이라는 스프레드시트를 만듭니다. 어느 쪽이든 **타임스탬프** 열과 질문별 열이 있는 **설문 응답** 탭을 추가하고 [상태](#form-status)를 출력합니다. 다시 연결하면 새 탭으로 연결을 옮깁니다. 이전 탭의 행은 그대로 남지만 새 응답은 들어오지 않습니다. `--sheet`가 스프레드시트가 아니면 `400 Form responses can only be linked to a sheet; ...`로 실패합니다.

## 설문 상태 {#form-status}

```bash
wafflebase forms status <doc-id>
```

```json
{
  "documentId": "4b1f0c7e-2d9a-4c1e-9f5b-8a6d3e2c1b0a",
  "publication": {
    "publicId": "7d2e9a40-1c3b-4f6e-8a5d-0b9c2e4f6a81",
    "version": 3,
    "publishedAt": "2026-12-18T09:30:00.000Z",
    "accepting": true,
    "audience": "members"
  },
  "link": { "sheetId": "9c3e5a12-...", "tabId": "tab-2", "sheetTitle": "Team offsite (Responses)" },
  "respondUrl": "https://app.example.com/r/7d2e9a40-1c3b-4f6e-8a5d-0b9c2e4f6a81",
  "counts": { "pending": 1, "applied": 41 },
  "capacity": { "used": 182044, "budget": 8000000 }
}
```

| 필드 | 설명 |
|---|---|
| `publication` | 게시된 버전. 처음 게시하기 전에는 `null`입니다. `audience`는 `members` 또는 `link`입니다. |
| `link` | 연결된 스프레드시트와 탭. 연결하지 않았으면 `null`입니다. |
| `respondUrl` | 설문지 링크. 게시하기 전이거나 서버에 `FRONTEND_URL`을 설정하지 않았으면 `null`입니다. |
| `counts` | `pending`은 접수했지만 아직 시트에 쓰지 않은 응답 수, `applied`는 시트에 쓴 응답 수입니다. |
| `capacity` | 연결된 스프레드시트의 사용량(바이트)과, 설문이 경고를 표시하는 기준 용량. 측정하기 전에는 `null`입니다. |

`forms publish`와 `forms link`도 같은 구조로 출력합니다.

## 응답 읽기 {#read-responses}

```bash
wafflebase forms responses <doc-id> --limit 100 --offset 200
wafflebase forms responses <doc-id> --format csv > responses.csv
```

| 플래그 | 설명 | 기본값 |
|---|---|---|
| `--limit <n>` | 페이지당 응답 수. 1~1,000 | `50` |
| `--offset <n>` | 건너뛸 응답 수 | `0` |

연결된 탭을 오래된 응답부터 읽습니다. `--format json`이나 `yaml`을 지정하면 서버가 보낸 페이지를 그대로 출력합니다. 페이지에는 `columns`(`key`와 `title`, 첫 열은 **타임스탬프**), 셀 텍스트가 담긴 `rows`, `rowIds`, `anchorColId`, `total`이 들어 있습니다. `--format table`이나 `csv`를 지정하면 응답마다 한 행씩, 열 제목을 키로 삼아 출력합니다. 제목이 겹치면 `Notes (2)`처럼 번호가 붙습니다.

- 답변은 시트에 있는 텍스트이므로 셀을 편집했다면 편집한 값으로 읽힙니다. 객관식 답변은 옵션 레이블이고, 체크박스 답변은 쉼표로 이어집니다.
- 탭에 직접 추가한 열은 제외합니다.
- 연결된 스프레드시트가 없는 설문은 `total`이 `0`인 빈 페이지를 반환합니다.

## 응답 제출하기 {#submit-a-response}

```bash
wafflebase forms submit <public-id> --answers '{"q-name": "Alice", "q-mode": "o-person"}'
wafflebase forms submit <public-id> --answers answers.json
```

| 플래그 | 설명 |
|---|---|
| `--answers <json\|file>` | 질문 ID와 답변을 짝지은 JSON 객체 또는 그 객체가 담긴 파일의 경로. 필수입니다. |

게시된 설문에 응답 하나를 제출하고 `{ "accepted": true, "seq": 42 }`를 출력합니다. 정원이 있는 `datetime` 질문이면 `bookings`도 출력합니다. 예: `{ "q-arrival": { "status": "waitlisted", "position": 2 } }`.

답변은 문자열로 쓰고, 체크박스 답변은 문자열 배열로 쓰세요.

| 질문 유형 | 답변 |
|---|---|
| `short`, `paragraph` | 텍스트. 각각 최대 1,000자와 10,000자 |
| `choice`, `dropdown` | 옵션 ID 하나 |
| `checkboxes` | 옵션 ID 배열 |
| `scale`, `rating` | `"4"`처럼 문자열로 쓴 정수 |
| `date` | `YYYY-MM-DD` |
| `time` | `HH:MM` |
| `datetime` | 설문 시간대 기준의 `YYYY-MM-DD HH:MM` |

- `{`로 시작하는 인수는 JSON으로 읽고, 그 밖의 인수는 파일 경로로 봅니다. 저장한 요청 본문 `{ "answers": { ... } }`도 쓸 수 있습니다.
- 알 수 없는 ID의 답변과 분기가 건너뛴 질문의 답변은 무시합니다.
- 워크스페이스 멤버용 설문에는 `wafflebase login`으로 만든 브라우저 세션이 필요합니다. 여기서는 API 키를 받지 않습니다. 키로 보낸 요청은 익명 요청으로 보고 `AUTH_ERROR`로 실패합니다.

## 설문 정의 {#form-definition}

정의는 JSON 객체 하나입니다. 브라우저에서 만든 설문에 `forms get`을 실행하면 가장 쉽게 얻을 수 있습니다. 내용이 꼭 필요한 필드는 `items`뿐이며, 나머지 필드에는 모두 기본값이 있습니다.

```json
{
  "title": "Team offsite",
  "description": "Tell us how you'll join.",
  "items": [
    { "id": "q-name", "kind": "question", "type": "short", "title": "Your name", "required": true },
    {
      "id": "q-mode", "kind": "question", "type": "choice", "title": "How will you join?", "required": true,
      "options": [
        { "id": "o-person", "label": "In person", "goTo": { "kind": "section", "sectionId": "s-travel" } },
        { "id": "o-remote", "label": "Remotely", "goTo": { "kind": "submit" } }
      ]
    },
    { "id": "s-travel", "kind": "section", "title": "Travel", "next": { "kind": "submit" } },
    {
      "id": "q-arrival", "kind": "question", "type": "datetime", "title": "Pick an arrival slot", "required": true,
      "dateTime": {
        "start": "2027-03-01", "end": "2027-03-05", "weekdays": [1, 2, 3, 4, 5],
        "from": "09:00", "to": "17:00", "step": 30, "capacity": 4, "waitlist": true
      }
    }
  ],
  "theme": { "preset": "denim", "fonts": "sans", "background": "tinted" },
  "settings": {
    "audience": "members", "oneResponsePerMember": true, "accepting": true,
    "confirmationMessage": "Thanks, see you there.", "closedMessage": "Registration is closed.",
    "timeZone": "America/New_York", "notify": true
  }
}
```

이 설문은 이름과 참석 방법을 묻습니다. 직접 참석한다고 답하면 도착 시간을 예약하는 **Travel** 페이지로 넘어가고, 원격으로 참석한다고 답하면 바로 제출됩니다.

### ID 유지하기 {#keep-ids-stable}

모든 항목과 옵션에는 답변을 시트의 열과 연결하는 `id`가 있습니다. 정의를 편집할 때 기존 질문과 옵션의 ID는 유지하고, 새 항목에는 이 설문에서 쓴 적 없는 ID를 지정하세요. ID를 바꾸면 새 열이 생깁니다. ID는 비어 있지 않은 최대 64자의 문자열이며 설문 안에서 고유해야 합니다(옵션은 질문 안에서 고유해야 합니다).

### 항목 {#items}

`items`는 질문과 섹션을 순서대로 담습니다. 섹션은 새 페이지를 시작하고 뒤에 오는 질문을 그 페이지에 담습니다. 첫 섹션 앞의 질문은 첫 페이지에 들어갑니다.

| 필드 | 적용 대상 | 설명 |
|---|---|---|
| `id` | 전체 | 바뀌지 않는 ID |
| `kind` | 전체 | `question` 또는 `section` |
| `title`, `description` | 전체 | 제목과 도움말 |
| `type` | 질문 | `short`, `paragraph`, `choice`, `checkboxes`, `dropdown`, `scale`, `rating`, `date`, `time`, `datetime` 중 하나 |
| `required` | 질문 | 기본값 `false` |
| `options` | `choice`, `checkboxes`, `dropdown` | `{ id, label, goTo? }` 배열 |
| `branching` | `choice`, `dropdown` | `false`이면 `goTo` 대상을 유지하지만 무시합니다. 생략하면 `goTo`가 있는 옵션이 하나라도 있을 때 분기가 켜집니다. |
| `scale` | `scale` | `{ min, max, minLabel?, maxLabel? }`: `min`은 0 또는 1, `max`는 2~10. 기본값은 1~5입니다. |
| `rating` | `rating` | `{ max }`: 별 3~10개. 기본값은 5입니다. |
| `validation` | `short`, `paragraph` | `{ "kind": "number" \| "length", min?, max? }`, `{ "kind": "email" }`, `{ "kind": "url" }` 또는 최대 200자의 패턴을 쓰는 `{ "kind": "regex", "pattern" }`. `regex`는 서버가 검사하지 않고 응답자가 보는 설문지에서만 검사합니다. |
| `dateTime` | `datetime` | [날짜와 시간 범위](#date-and-time-ranges)를 참고하세요 |
| `next` | 섹션 | 분기하는 답변이 없을 때 이 페이지에서 이동할 곳 |

`goTo`와 `next`에는 `{ "kind": "next" }`, `{ "kind": "submit" }`, `{ "kind": "section", "sectionId": "<id>" }` 중 하나를 씁니다. 서버는 `sectionId`가 실제 섹션을 가리키는지 검사하지 않습니다. 대상이 없으면 설문 편집기의 개요에 경고가 표시됩니다. [섹션과 분기 추가하기](https://wafflebase.io/docs/ko/forms/sections-and-branching.md)를 참고하세요.

### 날짜와 시간 범위 {#date-and-time-ranges}

| 필드 | 설명 |
|---|---|
| `start` | 선택할 수 있는 첫 날짜. `YYYY-MM-DD` 또는 `today`. 생략하면 시작 제한이 없습니다. |
| `end` | 선택할 수 있는 마지막 날짜. 생략하면 종료 제한이 없습니다. |
| `weekdays` | 선택할 수 있는 요일. `0`(일요일)부터 `6`까지입니다. 생략하면 모든 요일입니다. |
| `from`, `to` | 첫 시간대의 시작과 마지막 시간대의 끝. `HH:MM` 형식이며 `to`에는 `24:00`도 쓸 수 있습니다. |
| `step` | 시간대 간격(분): `15`, `30`, `60` |
| `capacity` | 시간대별 정원. 1~1,000명입니다. 생략하면 제한이 없습니다. |
| `waitlist` | `capacity`와 함께 쓰면 정원이 찬 시간대도 대기 신청을 계속 받습니다 |

시간은 설문의 시간대를 따릅니다. [날짜와 시간 묻기](https://wafflebase.io/docs/ko/forms/date-and-time.md)를 참고하세요.

### 테마와 설정 {#theme-and-settings}

| 필드 | 설명 | 기본값 |
|---|---|---|
| `theme.preset` | `maple`, `denim`, `leaf`, `berry`, `charcoal`, `plain` 중 하나 | `maple` |
| `theme.headerImage` | 이 워크스페이스에 업로드한 이미지. [`POST /images`](https://wafflebase.io/docs/ko/developers/api/documents-and-folders.md#upload-an-image)가 반환한 `url`을 씁니다 | 없음 |
| `theme.accent` | 설문 편집기의 견본에 있는 강조 색상. 다른 값을 쓰면 프리셋의 색상을 적용합니다 | 프리셋의 색상 |
| `theme.fonts` | `sans`(모던), `serif-title`(에디토리얼), `rounded`(친근) | 모던 |
| `theme.background` | `plain` 또는 `tinted` | |
| `settings.audience` | `members`(로그인 필요) 또는 `link`(링크가 있는 모든 사용자) | `members` |
| `settings.oneResponsePerMember` | 멤버마다 응답을 한 번만 받습니다. 멤버용 설문에만 적용됩니다. | `false` |
| `settings.accepting` | 응답을 받습니다 | `true` |
| `settings.confirmationMessage`, `settings.closedMessage` | 제출한 뒤와 설문이 마감된 동안 표시하는 메시지 | 비어 있음 |
| `settings.timeZone` | `Asia/Seoul` 같은 IANA 시간대 | UTC |
| `settings.notify` | 새 응답이 오면 작성자에게 알립니다 | 꺼짐 |

## 오류 {#errors}

| 코드 | 의미 | 해결 방법 |
|---|---|---|
| `INVALID_ARGUMENT` | `--from-json`이나 `--answers` 파일을 읽을 수 없거나 JSON 객체가 아닙니다. 답변이 문자열이나 문자열 배열이 아니거나, `--limit` 또는 `--offset`이 정수가 아닐 때도 발생합니다 | 파일이나 플래그를 고치세요. |
| `INVALID_ANSWERS` | 설문이 답변을 거부했습니다. `message`에 질문 ID별 문제가 나열됩니다: `required`, `invalid-option`, `invalid-value`, `too-long`, `number`, `length`, `email`, `url`, `out-of-range`. | 표시된 답변을 고쳐 다시 제출하세요. |
| `HTTP_ERROR` | 그 밖의 이유로 거부된 요청입니다. `message`는 `HTTP 409: This form is no longer accepting responses`처럼 상태 코드로 시작합니다. | 아래의 상태 코드를 확인하세요. |
| `AUTH_ERROR` | 브라우저 세션 없이 멤버용 설문에 응답했거나, 서버가 인증 정보를 거부했습니다 | `wafflebase login`을 실행하세요. |

`forms submit`은 다음 상태 코드로 실패합니다.

| 상태 코드 | 원인 |
|---|---|
| `404` | 이 ID로 게시된 설문이 없거나, 설문이 삭제되었거나, 멤버용 설문의 워크스페이스 멤버가 아닙니다 |
| `409` | 설문이 마감되었거나, 한 번만 응답할 수 있는 설문에 이미 응답했거나, 고른 시간대의 정원이 찼고 대기를 받지 않습니다 |
| `413` | 요청이 64KB를 넘습니다 |
| `429` | 제출이 너무 많습니다. 설문마다 멤버당 분당 10회, 링크가 있는 모든 사용자용 설문은 IP 주소당 분당 60회까지입니다 |

그 밖의 오류와 종료 코드는 [자동화와 에이전트](https://wafflebase.io/docs/ko/developers/cli/automation.md#handle-errors-and-exit-codes)에 있습니다.

## 제한 {#limits}

- 정의에는 항목 500개, 질문당 옵션 500개, 전체 1MB까지 담을 수 있습니다. 제목, 설명, 메시지는 각각 최대 10,000자입니다.
- `forms responses`는 페이지당 응답을 1,000개까지 읽습니다.
- 제출된 응답은 몇 초 안에 시트에 들어갑니다. 그 전까지는 `pending`으로 셉니다.

## 관련 문서 {#related}

- [설문 만들기](https://wafflebase.io/docs/ko/forms/build-a-form.md): 설문 편집기에서 질문을 구성합니다
- [설문 게시하고 응답 모으기](https://wafflebase.io/docs/ko/forms/collect-responses.md): 게시와 응답 시트를 알아봅니다
- [설문 API](https://wafflebase.io/docs/ko/developers/api/forms.md): 이 명령이 사용하는 HTTP 엔드포인트를 알아봅니다
- [문서와 노트](https://wafflebase.io/docs/ko/developers/cli/documents.md): 설문을 복사하고, 옮기고, 삭제합니다
