# 문서 콘텐츠

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

문서, 프레젠테이션, 노트, 보드의 콘텐츠를 읽고 바꾸고, 블록과 텍스트를 제자리에서 편집하고, 프레젠테이션의 슬라이드를 편집하고, 댓글 스레드를 다루는 엔드포인트입니다.

경로는 `$WFB_API/workspaces/$WS/documents/$DOC`를 기준으로 합니다. 인증과 오류 형식은 [REST API 개요](https://wafflebase.io/docs/ko/developers/api/index.md)를 참고하세요. 스프레드시트에는 [스프레드시트](https://wafflebase.io/docs/ko/developers/api/sheets.md) 엔드포인트를 대신 사용하세요. 같은 작업을 하는 CLI 명령은 `wafflebase docs content`와 `docs set-content`입니다. [JSON으로 문서 콘텐츠 바꾸기](https://wafflebase.io/docs/ko/developers/cli/documents.md#replace-a-doc-s-content-from-json)를 참고하세요.

## 콘텐츠 읽고 바꾸기 {#read-and-replace-content}

### 콘텐츠 읽기 {#read-content}

`GET /content`

문서 전체를 JSON으로 반환합니다. 형식은 문서 유형에 따라 다릅니다.

| 유형 | 응답 |
|---|---|
| `doc` | `{ blocks, header?, footer?, pageSetup?, styles? }`: 본문 블록, 머리글과 바닥글, 페이지 크기와 여백, 이름이 지정된 단락 스타일 |
| `slides` | `{ meta, themes, masters, layouts, slides, guides }` |
| `note` | `{ content }`: 노트 전체를 담은 Markdown 문자열 하나 |
| `board` | `{ meta, elements }`: 보드 제목과 보드의 모든 요소 |

스프레드시트, PDF, 이미지, 파일 문서는 [개요](https://wafflebase.io/docs/ko/developers/api/index.md#errors)에 나온 `TYPE_MISMATCH` 본문과 함께 `409`를 반환합니다.

```bash
curl -s -H "Authorization: Bearer $WFB_KEY" \
  "$WFB_API/workspaces/$WS/documents/$DOC/content" > launch-plan.json
```

문서의 콘텐츠를 파일로 저장합니다. 이 파일을 편집해 다시 보낼 수 있습니다.

### 콘텐츠 바꾸기 {#replace-content}

`PUT /content`

문서 전체를 보낸 JSON으로 바꾸고 그 결과를 반환합니다. 요청 본문의 크기 제한은 기본 25 MB입니다.

::: warning PUT은 모든 내용을 바꿉니다
`GET`과 `PUT` 사이에 공동 작업자가 변경한 내용은 사라지고, 생략한 선택 필드는 모두 지워집니다. 항상 `GET`으로 콘텐츠를 가져와 편집한 다음 전체를 `PUT`으로 보내세요. 문서의 나머지는 바꾸지 않고 일부만 변경하려면 [문서와 노트](#edit-docs-and-notes-in-place), [슬라이드](#slides), [보드](https://wafflebase.io/docs/ko/developers/api/board.md) 엔드포인트를 대신 사용하세요.
:::

```bash
curl -s -X PUT \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d @launch-plan.json \
  "$WFB_API/workspaces/$WS/documents/$DOC/content"
```

본문의 형식은 문서 유형과 일치해야 합니다.

| 본문에 있는 항목 | 처리하는 유형 | 필수 필드 |
|---|---|---|
| `slides` 배열 | 프레젠테이션 | `title`, `themeId`, `masterId`가 있는 `meta`와 `themes`, `masters`, `layouts`, `slides` 배열 |
| `blocks` 배열 | 문서 | `blocks` |
| `elements` 배열 | 보드 | 비어 있지 않은 `title`이 있는 `meta`와 `elements` |
| `content` 문자열 | 노트 | `content` |

이 중 아무것도 없는 본문은 `400 Invalid content payload: ...`입니다. 다른 유형의 문서에 보낸 본문은 `400 Body shape '<shape>' does not match document type '<type>'`입니다.

필드를 생략하면 결과는 다음과 같습니다.

| 유형 | 생략한 필드 | 결과 |
|---|---|---|
| 문서 | `header`, `footer` | 제거됩니다 |
| 문서 | `pageSetup` | 기본 페이지 크기와 여백으로 재설정됩니다 |
| 문서 | `styles` 또는 `{}` | 이름이 지정된 스타일이 기본값으로 재설정됩니다 |
| 프레젠테이션 | `guides` | 눈금자 안내선이 모두 제거됩니다 |
| 프레젠테이션 | `meta.unit`, `meta.pxPerPt`, `meta.slideHeight`, `meta.recentColors` | 제거됩니다. PowerPoint에서 가져온 프레젠테이션은 글꼴 배율과 슬라이드 크기를 잃습니다 |
| 보드 | `meta.unit`, `meta.recentColors` | 제거됩니다 |

### 검사 항목 {#what-is-checked}

API는 콘텐츠를 저장하는 데 필요한 구조를 검사하고, 맞지 않으면 경로를 알려 주는 `400`으로 거부합니다. 예: `Invalid block at blocks[3]: 'style.alignment' must be one of ...`

- **문서.** `header`와 `footer`가 있으면 `{ blocks, marginFromEdge? }` 형식이어야 합니다. 머리글, 바닥글, 표 셀의 블록을 포함한 모든 블록에는 비어 있지 않은 `id`, `type`, `style` 객체가 필요합니다. 표가 아닌 블록에는 `text`와 `style`이 있는 항목으로 이루어진 `inlines` 배열이 필요합니다. `table` 블록에는 `columnWidths`와 `rows`가 있는 `tableData`가 필요하고, 모든 셀에는 `blocks`와 `style`이 필요합니다.
- **프레젠테이션.** 모든 슬라이드에는 `id`, `layoutId`, `background` 객체, `elements`와 `notes` 배열이 필요합니다. 슬라이드의 모든 요소에는 `id`, `type`, `frame` 객체가 필요합니다. 슬라이드 요소, 그룹의 하위 요소, 레이아웃 자리표시자 안의 텍스트에는 문서와 같은 블록 검사를 적용합니다. 그룹은 최대 32단계까지 중첩할 수 있습니다. `themes`와 `masters`의 항목은 검사하지 않고 저장합니다. `blocks`가 없는 텍스트 상자처럼 비어서 빠진 부분은 API가 채우므로 보내지 않은 필드가 응답에 포함될 수 있습니다. 유형이 잘못된 필드는 여전히 `400`입니다.
- **보드.** 모든 요소를 프레젠테이션 요소와 같은 방식으로 검사합니다. `meta.unit`은 `in` 또는 `cm`이어야 합니다.

중첩된 형식은 편집기가 사용하는 형식 그대로입니다. 형식을 가장 확실하게 확인하려면 편집기에서 콘텐츠를 만들고 `GET`으로 가져온 다음 필요한 부분만 바꾸세요.

## 문서와 노트를 제자리에서 편집하기 {#edit-docs-and-notes-in-place}

이 엔드포인트는 지정한 블록이나 텍스트만 변경하므로, 같은 시간에 공동 작업자가 다른 곳을 편집한 내용은 유지됩니다. 맞지 않는 문서 유형에서 호출하면 `400 content/<route> supports 'doc' documents only; this document is '<type>'`이 반환됩니다(replace-text에서는 `'doc' and 'note'`).

문서에는 본문이 하나뿐이고 탭이 없습니다. 문서 경로는 `tabId`를 받지만, 비어 있지 않은 값은 모두 `400 This document has a single body and no tabs; omit tabId`입니다.

### 블록 목록 조회 {#list-blocks}

`GET /content/blocks`

문서 본문의 최상위 블록을 순서대로 반환합니다. 각 블록에는 변하지 않는 ID가 있습니다.

```json
{
  "blocks": [
    { "id": "block-1762075200000-1", "type": "heading", "text": "Launch plan", "headingLevel": 1 },
    { "id": "block-1762075200000-2", "type": "paragraph", "text": "We ship on Friday." },
    { "id": "block-1762075200000-3", "type": "list-item", "text": "Write the notes", "listKind": "unordered", "listLevel": 0 }
  ]
}
```

| 필드 | 설명 |
|---|---|
| `id` | [블록 삽입](#insert-blocks)과 [블록 삭제](#delete-a-block)에 사용하는 블록 ID |
| `type` | 블록 유형. 예: `paragraph`, `heading`, `list-item`, `table` |
| `text` | 일반 텍스트. 표는 셀을 `\t`로, 행을 `\n`으로 연결합니다 |
| `headingLevel` | 제목에만 포함 |
| `listKind`, `listLevel` | 목록 항목에만 포함 |

머리글, 바닥글, 표 셀 안의 블록은 목록에 나오지 않습니다.

### 블록 삽입 {#insert-blocks}

`POST /content/blocks`

Markdown을 블록으로 변환해 삽입합니다. 다른 블록은 바꾸지 않습니다.

| 필드 | 유형 | 필수 | 설명 |
|---|---|---|---|
| `markdown` | string | 예 | 1~200,000자 |
| `afterBlockId` | string | 아니요 | 이 블록 뒤에 삽입합니다 |
| `position` | string | 아니요 | `start` 또는 `end`. 기본값 `end` |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"markdown": "## Risks\n\n- Vendor delay\n- Budget", "afterBlockId": "block-1762075200000-2"}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/content/blocks"
```

두 번째 블록 뒤에 제목과 항목이 두 개인 목록을 추가합니다. 새 블록 ID를 순서대로 담아 `201`로 응답합니다.

```json
{ "blockIds": ["block-1765702800000-81726354", "block-1765702800000-90817263", "block-1765702800000-11223344"] }
```

- `afterBlockId`와 `position`을 함께 보내면 `400`입니다.
- 블록이 하나도 나오지 않는 Markdown은 `400 markdown produced no blocks`입니다.
- 요청 하나로 표 셀 안의 단락을 포함해 최대 500개의 블록을 삽입할 수 있습니다. 더 많으면 `400`입니다.
- 알 수 없는 `afterBlockId`는 `404`입니다.

### 블록 삭제 {#delete-a-block}

`DELETE /content/blocks/<blockId>`

최상위 블록 하나를 제거하고 `{ "id": "<blockId>", "deleted": true }`를 반환합니다. 알 수 없는 블록은 `404`입니다. 본문에 하나뿐인 블록은 삭제할 수 없습니다(`409`).

### 텍스트 바꾸기 {#replace-text}

`POST /content/replace-text`

문서나 노트에서 일반 텍스트를 찾아 바꿉니다. 일치하는 텍스트 주변의 서식은 유지됩니다.

| 필드 | 유형 | 필수 | 설명 |
|---|---|---|---|
| `find` | string | 예 | 찾을 텍스트. 1~10,000자. 대소문자를 구분합니다 |
| `replace` | string | 예 | 바꿀 텍스트. 최대 100,000자. 비워 둘 수 있습니다 |
| `all` | boolean | 아니요 | 일치하는 텍스트를 모두 바꿉니다. 기본값은 첫 번째만 바꾸기입니다 |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"find": "Friday", "replace": "Monday", "all": true}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/content/replace-text"
```

`{ "replacements": 2 }`처럼 바꾼 횟수를 반환합니다.

- 문서에서는 표 셀을 포함해 블록 하나 안에 있는 텍스트만 찾습니다. 두 블록에 걸친 텍스트와 머리글이나 바닥글의 텍스트는 찾지 않습니다.
- 일치하는 텍스트가 없으면 `{ "replacements": 0 }`과 함께 `200`으로 응답합니다.
- 일치하는 텍스트가 1,000개를 넘으면 `400`이며 아무것도 변경되지 않습니다.

### 노트 끝에 추가 {#append-to-a-note}

`POST /content/append`

`note` 끝에 Markdown을 추가하고 `{ "length": 1824 }`처럼 노트의 새 길이를 반환합니다.

| 필드 | 유형 | 필수 | 설명 |
|---|---|---|---|
| `markdown` | string | 예 | 1~200,000자 |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"markdown": "\n## 2026-12-14\n\n- Deployed 0.7.0\n"}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/content/append"
```

텍스트는 보낸 그대로 추가되므로, 노트가 줄바꿈으로 끝나지 않으면 줄바꿈으로 시작하세요.

## 서식 필드 {#form-fields}

`fillable` 템플릿으로 만든 문서는 이름이 있는 필드를 갖춘 서식입니다. 이 엔드포인트는 필드 목록을 조회하고 필드에 답을 씁니다. 서식 자체의 문구와 배치는 그대로 유지됩니다. 다른 문서에서는 `NO_FIELD_LIST` 코드와 함께 `404`로 응답합니다.

### 필드 목록 조회 {#list-fields}

`GET /fields`

`{ "source": { "name", "revised", "url" }, "fields": [ ... ], "problems": [ ... ] }`를 반환합니다. 각 필드에는 `id`, `label`, `type`과 현재 `value`가 있고, 해당하는 경우 `group`, `help`, `required`, `options`도 있습니다. `personOnly`가 있는 필드는 사용자가 손으로 쓰거나 편집기에서 직접 써야 합니다. `atLeastOne`이 있으면 전화번호나 휴대전화처럼 그중 하나는 답해야 하는 필드 ID 묶음의 목록입니다. `problems`는 서식에서 자리가 바뀐 필드의 목록입니다.

### 필드 채우기 {#fill-fields}

`POST /fields/fill`

| 필드 | 유형 | 필수 | 설명 |
|---|---|---|---|
| `values` | object | 예 | 필드 ID별 답. 텍스트, 숫자, 날짜(`YYYY-MM-DD`)는 문자열, 선택은 선택지 하나나 선택지 목록, 행은 열을 키로 하는 객체의 목록입니다 |
| `clear` | string[] | 아니요 | 다시 비울 필드 ID |
| `overwrite` | boolean | 아니요 | 서식에 이미 있는 답을 바꿉니다. 기본값은 `false`입니다 |
| `allowOverflow` | boolean | 아니요 | 칸에 들어가지 않는 답도 씁니다. 서식이 길어질 수 있습니다. 기본값은 `false`입니다 |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"values": {"applicant_name": "Kim Minji", "request_date": "2026-12-31"}}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/fields/fill"
```

`{ "filled", "shrunk", "missingRequired", "personOnly", "pages" }`를 반환합니다. 차례대로 채운 필드, 칸에 맞추려고 글자를 줄인 필드, 아직 비어 있는 필수 필드, 사용자가 직접 써야 하는 필드, 페이지 수입니다. `missingOneOf`가 있으면 `atLeastOne`의 묶음 가운데 아직 답이 하나도 없는 것의 목록입니다. 서식의 문구를 그대로 되풀이하는 답을 쓰면 그 줄을 읽지 못하게 될 수 있습니다. 이때 `problems`는 다시 읽을 수 없는 필드의 목록입니다.

답은 모두 쓰거나 하나도 쓰지 않습니다. 거부되면 `errors`에 필드마다 `{ "field", "code", "message" }`가 들어 있습니다.

- 서식에 이미 답이 있거나(`ALREADY_FILLED`), 서식의 문구가 바뀌었거나(`FIELD_BROKEN`), 채우는 동안 누군가 그 줄을 편집했으면(`CHANGED_MEANWHILE`) `409`입니다.
- `BAD_VALUE`, `UNKNOWN_OPTION`, `OVERFLOW`, `PERSON_ONLY`처럼 답이 필드에 맞지 않으면 `422`입니다.

사용자마다 1분에 20번까지 채울 수 있습니다.

## 슬라이드 {#slides}

이 엔드포인트는 `slides` 문서에서 한 번에 슬라이드 하나를 편집합니다. 다른 사람이 다른 슬라이드를 편집한 내용은 유지됩니다. 다른 문서 유형에서는 `400 Slide operations are only available on slides documents; ...`가 반환됩니다.

슬라이드를 추가, 복제, 이동, 삭제하면 모두 `{ "id", "index", "slideCount" }`를 반환합니다. 각각 슬라이드 ID, 1부터 시작하는 위치, 프레젠테이션의 슬라이드 수입니다.

### 레이아웃 목록 조회 {#list-layouts}

`GET /layouts`

`{ "layouts": [{ "id", "name", "masterId", "placeholders" }], "slideWidth", "slideHeight" }`를 반환합니다. `placeholders`는 `["title", "body"]`처럼 자리표시자 유형을 순서대로 나열합니다. PowerPoint에서 가져온 프레젠테이션처럼 자체 레이아웃을 저장하는 프레젠테이션에서는 그 레이아웃을, 그렇지 않으면 기본 제공 레이아웃을 반환합니다.

`slideWidth`와 `slideHeight`는 요소 위치의 기준이 되는 슬라이드 크기입니다. 너비는 항상 1920입니다. 높이는 16:9 프레젠테이션에서 1080, 4:3 프레젠테이션에서 1440입니다.

### 슬라이드 추가 {#add-a-slide}

`POST /slides`

| 필드 | 유형 | 설명 |
|---|---|---|
| `layoutId` | string | [레이아웃 목록 조회](#list-layouts)에서 얻은 레이아웃. 기본값 `blank` |
| `index` | integer | 1부터 시작하는 위치. 끝에 추가하려면 생략하세요 |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"layoutId": "title-body", "index": 2}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/slides"
```

제목과 본문이 있는 슬라이드를 두 번째 위치에 추가합니다. PowerPoint에서 가져온 프레젠테이션은 레이아웃 ID가 다르므로 먼저 `GET /layouts`로 확인하세요.

### 슬라이드 복제 {#duplicate-a-slide}

`POST /slides/<slideId>/duplicate`

슬라이드를 복사해 바로 뒤에 놓습니다.

### 슬라이드 이동 {#move-a-slide}

`POST /slides/<slideId>/move`, 본문 `{ "index": 1 }`

슬라이드를 1부터 시작하는 위치로 옮깁니다. 끝을 넘는 위치를 지정하면 맨 끝으로 옮깁니다.

### 슬라이드 삭제 {#delete-a-slide}

`DELETE /slides/<slideId>`

슬라이드를 삭제합니다. 응답에 `index`가 없습니다. 마지막 남은 슬라이드는 삭제할 수 없습니다(`409`). 대신 문서를 삭제하세요.

알 수 없는 슬라이드는 `404 Slide not found`입니다.

### 슬라이드의 요소 목록 조회 {#list-a-slide-s-elements}

`GET /slides/<slideId>/elements`

`{ "elements": [ ... ] }`를 반환합니다. 슬라이드의 요소마다 항목이 하나씩 있으며, 맨 뒤에서 맨 앞 순서입니다. 그룹의 하위 요소는 그룹 다음에 나옵니다.

```json
{
  "elements": [
    { "id": "el-title", "kind": "text", "text": "Q4 review", "x": 120, "y": 80, "width": 1680, "height": 160, "placeholder": "title" },
    { "id": "el-chart", "kind": "image", "x": 120, "y": 300, "width": 800, "height": 600 }
  ]
}
```

| 필드 | 설명 |
|---|---|
| `id` | 요소 ID |
| `kind` | `text`, `shape`, `image`, `table`, `group` 등 |
| `text` | 일반 텍스트. 단락마다 한 줄입니다. 텍스트가 있는 요소에만 포함됩니다 |
| `x`, `y`, `width`, `height` | 슬라이드에서의 위치와 크기 |
| `placeholder` | 요소가 채우는 레이아웃 자리. 예: `title`, `body` |
| `parentId` | 중첩된 요소가 속한 그룹. 위치는 그 그룹을 기준으로 합니다 |

슬라이드 ID는 [`GET /content`](#read-content)에서 확인하세요.

### 요소의 텍스트 설정 {#set-an-element-s-text}

`PATCH /slides/<slideId>/elements/<elementId>`, 본문 `{ "text": "..." }`

텍스트 상자나 도형 하나의 텍스트를 바꿉니다. 각 줄은 요소의 현재 첫 줄과 같은 스타일의 단락이 되므로 제목의 글꼴, 크기, 색상이 유지됩니다. 슬라이드의 다른 부분은 바뀌지 않습니다.

```bash
curl -s -X PATCH \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"text": "Q4 review\nRevenue up 12%"}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/slides/$SLIDE/elements/el-title"
```

수정된 요소의 요약을 목록과 같은 형식으로 반환합니다.

- `text`는 필수이며 최대 100,000자입니다.
- 이미지, 표, 연결선처럼 텍스트가 없는 요소는 `400`입니다.
- 알 수 없는 요소는 `404 Element not found`입니다.

### 요소 추가 {#add-an-element}

`POST /slides/<slideId>/elements`

텍스트 상자, 도형, 이미지를 슬라이드의 다른 요소 위에 추가합니다.

| 필드 | 유형 | 설명 |
|---|---|---|
| `type` | string | `text`, `shape`, `image` 중 하나. 필수 |
| `x`, `y`, `width`, `height` | number | [레이아웃 목록 조회](#list-layouts)의 슬라이드 단위로 나타낸 위치와 크기. 필수 |
| `text` | string | 텍스트. 한 줄이 한 단락입니다. `text`에는 필수이고, `shape`에서는 라벨입니다 |
| `fontSize` | number | 포인트. 1~400 |
| `bold` | boolean | 굵은 텍스트 |
| `color` | string | 텍스트 색상. `#RRGGBB` |
| `align` | string | `left`, `center`, `right` 중 하나 |
| `shape` | string | 도형 종류. 예: `rect`, `roundRect`, `ellipse`, `rightArrow`, `star5`. 기본값 `rect` |
| `fill` | string | 도형 채우기 색상. `#RRGGBB` |
| `imageId` | string | [이미지 업로드](https://wafflebase.io/docs/ko/developers/api/documents-and-folders.md#upload-an-image)로 올린 워크스페이스 이미지 |
| `src` | string | `https` 이미지 URL |
| `alt` | string | 이미지 설명. 최대 1,000자 |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"type": "text", "x": 120, "y": 900, "width": 1680, "height": 100, "text": "Source: finance team", "fontSize": 20}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/slides/$SLIDE/elements"
```

16:9 슬라이드의 아래쪽에 캡션을 추가하고 새 요소의 요약을 목록과 같은 형식으로 반환합니다. `color`나 `fill`이 없으면 프레젠테이션의 테마 색상을 사용합니다.

- 이미지에는 `imageId`와 `src` 중 정확히 하나가 필요합니다. `https`가 아닌 `src`는 `400`입니다.
- `src`로 지정한 이미지는 보는 사람의 브라우저가 해당 사이트에서 불러옵니다.
- 알 수 없는 슬라이드는 `404 Slide not found`입니다.

### 발표자 노트 설정 {#set-speaker-notes}

`PUT /slides/<slideId>/notes`, 본문 `{ "text": "..." }`

슬라이드의 발표자 노트를 바꿉니다. 각 줄이 단락이 되며, 빈 텍스트를 보내면 노트가 지워집니다. 노트를 일반 텍스트로 담아 `{ "id", "notes" }`를 반환합니다. `text`는 최대 100,000자입니다.

### 프레젠테이션의 레이아웃 문제 검사 {#check-a-deck-for-layout-problems}

`GET /lint`

`{ "findings": [ ... ] }`를 반환합니다. 상자를 넘치는 텍스트, 슬라이드를 벗어나거나 겹치는 요소, 낮은 대비, 너무 작은 텍스트, 가장자리에 너무 가까운 요소를 찾습니다. 렌더링하지 않고 텍스트 크기를 추정하므로 결과는 제안으로 참고하세요.

| 쿼리 | 설명 |
|---|---|
| `slide` | 이 슬라이드만. 1부터 시작합니다 |
| `rules` | 쉼표로 구분한 규칙 일부: `overflow`, `out-of-bounds`, `overlap`, `contrast`, `min-font`, `edge-margin`, `token-wrap`, `empty-region`, `inset-inconsistent`, `vertical-budget`, `fake-table` |

각 결과에는 `rule`, `severity`(`error`, `warning`, `info` 중 하나), `slideId`, `slide`(1부터 시작), `message`가 있습니다. 요소 하나에 관한 결과에는 `elementId`와 `text`의 처음 40자도 포함됩니다. 프레젠테이션의 끝을 넘는 `slide`는 `404`입니다.

## 댓글 {#comments}

댓글 스레드는 `sheet`, `doc`, `pdf` 문서에서 사용할 수 있습니다. 다른 유형은 `400 Comments are available on sheet / doc / pdf documents; ...`입니다.

호출자가 댓글의 작성자가 됩니다. 댓글에서 `@[username](userId)`로 워크스페이스 멤버를 멘션하면 그 멤버에게 알림이 갑니다. 편집기에서와 마찬가지로 답글을 달면 먼저 스레드에 참여한 사람에게, 스레드를 해결하면 참여자에게 알림이 갑니다.

스레드는 다음과 같은 형식입니다.

```json
{
  "id": "6d0b9c1e-4f2a-4b8e-9a37-2c5e1f8d7a90",
  "anchor": { "kind": "sheet-cell", "tabId": "tab-1", "rowId": "r3", "colId": "c2", "ref": "B3" },
  "comments": [
    {
      "id": "b8e4a2f0-1c3d-4e5f-8a9b-0c1d2e3f4a5b",
      "body": "Is this number final?",
      "author": { "userId": "12", "username": "alice" },
      "createdAt": 1762075200000
    }
  ],
  "resolved": false,
  "createdAt": 1762075200000
}
```

`anchor`는 스레드의 위치를 나타냅니다.

| `kind` | 문서 | 위치 |
|---|---|---|
| `sheet-cell` | 스프레드시트 | 셀. `ref`는 셀의 현재 주소이며, 행이나 열이 이동하면 스레드도 셀을 따라갑니다. 행이나 열이 삭제되면 `ref`는 `null`입니다 |
| `pdf-region` | PDF | `pageIndex`(0부터 시작)와 `rect` `{ x, y, w, h }`. 각 값은 페이지를 기준으로 0~1입니다 |
| `pdf-text` | PDF | 선택한 텍스트 |
| `docs-range` | 문서 | 편집기에서 선택한 텍스트 |

### 스레드 목록 조회 {#list-threads}

`GET /comments`

`{ "threads": [ ... ] }`를 오래된 순으로 반환합니다. 스프레드시트에서는 모든 탭의 스레드를 탭 순서에 따라 탭별로 반환합니다. 프레젠테이션에서는 각 스레드에 1부터 시작하는 슬라이드 번호인 `slide`(슬라이드가 삭제되면 `null`)와 `orphaned`도 있습니다.

### 스레드 시작 {#start-a-thread}

`POST /comments`

| 필드 | 문서 | 설명 |
|---|---|---|
| `body` | 전체 | 댓글 텍스트. 필수이며 비워 둘 수 없습니다 |
| `tabId`, `ref` | 스프레드시트 | 탭과 셀. 예: `tab-1`, `B3` |
| `slideId` | 프레젠테이션 | 댓글을 달 슬라이드 |
| `elementId`, `x`, `y` | 프레젠테이션 | 선택 사항. 스레드가 따라갈 해당 슬라이드의 개체, 슬라이드 픽셀 단위의 지점 또는 둘 다 |
| `pageIndex`, `rect` | PDF | 0부터 시작하는 페이지와 각 값이 0~1인 영역 `{ x, y, w, h }` |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"tabId": "tab-1", "ref": "B3", "body": "Is this number final? @[bob](14)"}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/comments"
```

셀 `B3`에 댓글을 달고 Bob에게 알립니다. 새 스레드를 반환합니다.

- `doc`에서는 스레드를 시작할 수 없으며 `400`이 반환됩니다. 문서 댓글은 편집기에서 선택한 텍스트에 연결해야 합니다. 문서의 스레드는 목록 조회, 답글, 해결, 삭제를 할 수 있습니다.
- 스프레드시트에서는 셀이 이미 저장된 그리드 영역 안에 있어야 합니다. 마지막으로 저장된 행이나 열을 벗어난 셀은 `400`이므로, 먼저 그 행과 열에 값을 쓰세요.

### 스레드에 답글 달기 {#reply-to-a-thread}

`POST /comments/<threadId>/replies`, 본문 `{ "body": "Yes, confirmed." }`

`{ "threadId", "comment" }`를 반환합니다.

### 스레드 해결 또는 다시 열기 {#resolve-or-reopen-a-thread}

`PATCH /comments/<threadId>`, 본문 `{ "resolved": true }`

다시 열려면 `false`를 보내세요. 스레드를 반환합니다.

### 댓글 수정 {#edit-a-comment}

`PATCH /comments/<threadId>/comments/<commentId>`, 본문 `{ "body": "..." }`

댓글 작성자만 수정할 수 있으며, 다른 사람에게는 `403 Only the author of a comment can edit or delete it.`가 반환됩니다. 수정해도 알림은 가지 않습니다. `{ "threadId", "comment" }`를 반환합니다.

### 댓글 또는 스레드 삭제 {#delete-a-comment-or-a-thread}

`DELETE /comments/<threadId>/comments/<commentId>`는 댓글 하나를 삭제합니다. 스레드의 첫 댓글을 삭제하면 스레드 전체가 삭제됩니다. `{ "id", "threadId", "deleted" }`를 반환하며, `deleted`는 `comment` 또는 `thread`입니다.

`DELETE /comments/<threadId>`는 스레드를 삭제하고 `{ "id", "deleted": "thread" }`를 반환합니다.

댓글의 작성자 또는 스레드 첫 댓글의 작성자만 삭제할 수 있습니다. 알 수 없는 스레드나 댓글은 `404`입니다.

## 관련 문서 {#related}

- [댓글](https://wafflebase.io/docs/ko/collaborate/comments.md): 편집기에서 스레드가 어떻게 보이는지 확인합니다.
- [버전 기록](https://wafflebase.io/docs/ko/collaborate/version-history.md): 잘못된 `PUT` 이후 문서를 복원합니다.
- [보드](https://wafflebase.io/docs/ko/developers/api/board.md): 보드 전체를 바꾸지 않고 스티커 메모와 섹션을 추가합니다.
- [버전](https://wafflebase.io/docs/ko/developers/api/documents-and-folders.md#revisions): 대량 편집하기 전에 문서의 버전을 저장합니다.
- [`wafflebase slides`](https://wafflebase.io/docs/ko/developers/cli/slides-and-board.md): 터미널에서 프레젠테이션을 만들고 검사합니다.
