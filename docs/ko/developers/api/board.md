# 보드

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

보드 전체를 바꾸지 않고 보드의 요소를 읽고, 스티커 메모, 섹션, 텍스트를 추가하고, 요소를 이동하거나 크기를 조절하는 엔드포인트입니다.

경로는 `$WFB_API/workspaces/$WS/documents/$DOC/board`를 기준으로 하며, `$DOC`는 `board` 유형의 문서입니다. 인증과 오류 형식은 [REST API 개요](https://wafflebase.io/docs/ko/developers/api/index.md)를 참고하세요. 같은 작업을 하는 CLI 명령은 `wafflebase board elements`, `add-stickies`, `add-section`, `move`, `add-text`입니다. CLI 참조의 [보드](https://wafflebase.io/docs/ko/developers/cli/slides-and-board.md#boards)를 참고하세요.

## 공통 규칙 {#conventions}

- 위치와 크기는 캔버스와 같은 보드 단위를 사용합니다. `x`는 오른쪽으로, `y`는 아래로 갈수록 커집니다. `x`와 `y`는 요소의 왼쪽 위 모서리입니다.
- 좌표는 ±10,000,000 이내여야 하고, 너비와 높이는 0보다 크고 100,000 이하여야 합니다.
- 요청 하나로 요소를 최대 500개까지 만들거나 옮길 수 있습니다. 빈 목록은 `400`입니다.
- 요청은 지정하거나 추가한 요소만 변경합니다. 같은 시간에 다른 사람이 다른 요소를 편집한 내용은 유지됩니다.
- 추가한 요소의 모양과 동작은 캔버스에서 만든 요소와 똑같습니다.
- 보드가 아닌 문서에서 호출하면 모든 엔드포인트가 `400 Board operations are only available on board documents; ...`를 반환합니다.
- 최상위 요소가 50,000개를 넘거나, 겹친 섹션이 너무 많아 요소가 속한 섹션을 계산하는 데 너무 오래 걸리는 보드는 `400`입니다.

보드 전체를 JSON으로 읽거나 바꾸려면 [`GET` 및 `PUT /content`](https://wafflebase.io/docs/ko/developers/api/content.md#read-and-replace-content)를 사용하세요.

### 섹션과 소속 {#sections-and-membership}

섹션은 제목이 있는 영역입니다. 요소의 경계 상자가 절반 이상 섹션 안에 있으면 그 섹션에 속합니다. 소속은 항상 위치로 계산하므로 요소를 섹션 안이나 밖으로 옮기면 소속도 바뀝니다. 섹션은 중첩할 수 있으며, 요소에는 자신이 속한 가장 작은 섹션이 표시됩니다.

## 요소 {#elements}

### 요소 목록 조회 {#list-elements}

`GET /elements`

`{ "elements": [ ... ] }`를 반환합니다. 요소마다 요약이 하나씩 있으며, 맨 뒤에서 맨 앞 순서입니다.

```json
{
  "elements": [
    { "id": "s1", "kind": "section", "title": "Went well", "color": "#DCFCE7", "frame": { "x": 0, "y": 0, "w": 800, "h": 560, "rotation": 0 } },
    { "id": "k1", "kind": "sticky", "text": "Shipped on time", "color": "#FFF8B8", "frame": { "x": 48, "y": 48, "w": 180, "h": 180, "rotation": 0 }, "section": "s1", "author": "alice", "stamps": { "plus1": 2 } }
  ]
}
```

| 필드 | 포함되는 요소 | 설명 |
|---|---|---|
| `id` | 전체 | 요소 ID |
| `kind` | 전체 | `sticky`, `section`, `shape`, `freeform`, `text`, `connector`, `image`, `group`, `table`, `chart` 중 하나 |
| `frame` | 전체 | `{ x, y, w, h, rotation }` |
| `text` | 텍스트가 있는 요소 | 일반 텍스트. 단락은 `\n`으로 연결됩니다 |
| `color` | 단색으로 채운 도형 | `#RRGGBB` |
| `section` | 섹션 안의 요소 | 요소가 속한 가장 작은 섹션의 ID |
| `title` | 섹션 | 섹션 제목 |
| `hidden`, `locked` | 섹션 | 섹션이 숨겨져 있거나 잠겨 있으면 `true` |
| `from`, `to` | 연결선 | 양 끝이 연결된 요소의 ID |
| `stamps` | 스탬프가 찍힌 요소 | 스탬프별 개수. 예: `{ "plus1": 2, "heart": 1 }` |
| `votes` | 표를 받은 요소, 투표가 끝난 뒤 | 득표수 |
| `author` | 스티커 메모 | 만든 사람. 익명 보드에서는 생략됩니다 |

### 요소 이동 또는 크기 조절 {#move-or-resize-elements}

`PATCH /elements`

`{ id, x, y, w?, h? }`의 배열이나 `{ "moves": [ ... ] }`를 보내세요. `x`와 `y`는 새 왼쪽 위 모서리이고, `w`와 `h`는 크기를 바꿉니다.

```bash
curl -s -X PATCH \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '[{"id": "k1", "x": 900, "y": 120}, {"id": "s1", "x": 0, "y": 700}]' \
  "$WFB_API/workspaces/$WS/documents/$DOC/board/elements"
```

스티커 메모 하나와 섹션 하나를 옮깁니다.

- 섹션을 옮기면 섹션에 속한 요소도 함께 이동합니다. 이동한 요소에 연결된 연결선도 따라갑니다.
- `{ "moved": [지정한 ID], "carried": [함께 이동한 ID] }`를 반환합니다.
- 항목이 하나라도 실패하면 전체가 실패하고 아무것도 이동하지 않습니다.

| 상태 | 원인 |
|---|---|
| `404 Element not found: <ids>` | 알 수 없는 ID |
| `400` | 같은 요소를 두 번 지정했거나 연결선을 지정했습니다(연결된 요소를 대신 옮기세요) |
| `409` | 잠긴 섹션이거나 그 안의 요소입니다. 먼저 잠금을 해제하세요 |

## 스티커 메모 {#sticky-notes}

### 스티커 메모 추가 {#add-sticky-notes}

`POST /stickies`

다음 두 형식 중 하나로 보내세요.

**스티커 메모 목록**: 각각 지정한 위치에 놓이고, `x`와 `y`가 없으면 빈 공간에 격자로 놓입니다.

```json
[
  { "text": "Shipped on time", "color": "green", "x": 0, "y": 0 },
  { "text": "Too many meetings", "color": "pink" }
]
```

**한 가지 색상의 여러 텍스트**: 빈 공간에 격자로 배치됩니다.

| 필드 | 필수 | 설명 |
|---|---|---|
| `texts` | 예 | 스티커 메모 텍스트의 배열 |
| `color` | 아니요 | 전체에 적용할 색상 |
| `near` | 아니요 | 격자를 옆에 놓을 요소 ID 또는 격자의 중심이 될 `{ "x", "y" }`. 생략하면 기존 콘텐츠 옆에 놓입니다 |
| `columns` | 아니요 | 격자의 열 수. 1~100. 기본값은 개수의 제곱근에 가까운 값 |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"texts": ["Faster reviews", "Fewer meetings", "Better docs"], "color": "yellow", "near": "s1"}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/board/stickies"
```

섹션 `s1` 옆에 노란색 스티커 메모 세 개를 격자로 추가합니다. 텍스트를 보낸 순서대로 `{ "ids": [ ... ] }`를 반환합니다.

- `color`는 `yellow`(기본값), `green`, `blue`, `pink`, `orange`, `purple` 또는 임의의 `#RRGGBB`입니다.
- 스티커 메모의 크기는 180×180이고, 격자 칸 사이의 간격은 24입니다. 격자는 기존 요소를 피해서 놓입니다.
- 텍스트는 최대 10,000자입니다. 익명 보드가 아니면 새 스티커 메모에 호출자가 작성자로 표시됩니다.

## 섹션 {#sections}

### 섹션 추가 {#add-a-section}

`POST /sections`

| 필드 | 필수 | 설명 |
|---|---|---|
| `title` | 예 | 섹션 제목. 비워 둘 수 없습니다 |
| `elementIds` | 아니요 | 섹션에 넣을 요소 |
| `layout` | 아니요 | `wrap`(기본값)은 `elementIds`를 옮기지 않고 섹션으로 둘러쌉니다. `grid`는 먼저 빈 공간에 격자로 배치한 다음 둘러쌉니다 |
| `at` | 아니요 | `{ "x", "y" }`: 섹션의 왼쪽 위 모서리. `grid` 레이아웃이나 빈 섹션에 사용합니다 |
| `columns` | 아니요 | `grid`의 열 수. 1~100 |
| `frame` | 아니요 | 빈 섹션의 `{ x, y, w, h }`. `elementIds`와 함께 사용할 수 없습니다 |
| `color` | 아니요 | `gray`, `yellow`, `green`, `blue`, `pink`, `purple` 중 하나 |

`elementIds`와 `frame`이 모두 없으면 800×560 크기의 빈 섹션이 콘텐츠 옆 빈 공간에 놓입니다.

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"title": "Process", "elementIds": ["k2", "k5", "k7"], "layout": "grid", "color": "blue"}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/board/sections"
```

스티커 메모 세 개를 격자로 모으고 제목이 **Process**인 파란색 섹션으로 둘러쌉니다.

`{ "id", "frame", "members", "moved" }`를 반환합니다. 각각 섹션, 섹션의 프레임, 현재 섹션 안에 있는 모든 요소, 격자 레이아웃으로 이동한 요소입니다.

- 섹션 도구로 그린 섹션과 마찬가지로, 섹션이 아닌 모든 요소와 더 작은 섹션의 뒤에 놓입니다.
- 요소를 둘러싼 섹션과 요소 사이의 여백은 48단위입니다.
- `grid`에는 `elementIds`가 필요하며 섹션을 포함할 수 없습니다. 섹션은 기본 레이아웃으로 둘러싸세요.
- 알 수 없는 ID는 `404 Element not found: <ids>`입니다.

## 텍스트 {#text}

### 텍스트 상자 추가 {#add-a-text-box}

`POST /text`

| 필드 | 필수 | 설명 |
|---|---|---|
| `text` | 예 | 텍스트. 비워 둘 수 없으며 최대 10,000자 |
| `x`, `y` | 아니요 | 왼쪽 위 모서리. `near`와 함께 사용할 수 없습니다 |
| `near` | 아니요 | 텍스트를 옆에 놓을 요소 ID |
| `side` | 아니요 | `near`와 함께 사용: `right`(기본값), `left`, `below`, `above` |
| `w` | 아니요 | 너비. 기본값 400. 높이는 텍스트에 맞춰집니다 |
| `fontSize` | 아니요 | 6~200 |
| `bold` | 아니요 | Boolean |

`x`, `y`, `near`가 모두 없으면 텍스트는 기존 콘텐츠 옆에 놓입니다. `x`와 `y`를 지정하지 않으면 다른 요소를 가리지 않는 위치로 텍스트 상자를 옮깁니다.

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"text": "Summary: the team wants faster reviews and fewer meetings.", "near": "s1", "side": "below", "fontSize": 24, "bold": true}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/board/text"
```

섹션 `s1` 아래에 굵은 글씨로 요약을 씁니다. `{ "id", "frame" }`을 반환합니다.

## 관련 문서 {#related}

- [섹션](https://wafflebase.io/docs/ko/board/sections.md): 캔버스에서 섹션이 어떻게 동작하는지 알아봅니다.
- [보드에서 회고 진행하기](https://wafflebase.io/docs/ko/board/run-a-retro.md): 이 엔드포인트로 자동화할 수 있는 세션입니다.
- [문서 콘텐츠](https://wafflebase.io/docs/ko/developers/api/content.md#read-and-replace-content): 보드 전체를 읽거나 바꿉니다.
- [`wafflebase board`](https://wafflebase.io/docs/ko/developers/cli/slides-and-board.md#boards): 터미널에서 같은 작업을 합니다.
