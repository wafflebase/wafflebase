# 스프레드시트

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

스프레드시트의 탭을 관리하고, 셀을 읽고 쓰고, 행과 열을 편집하고, 워크시트의 서식, 규칙, 차트, 이미지, 필터, 피벗을 설정하는 엔드포인트입니다.

경로는 `$WFB_API/workspaces/$WS/documents/$DOC`를 기준으로 하며, `$DOC`는 `sheet` 유형의 문서입니다. 대부분의 경로에는 `$TAB`으로 표시한 탭도 들어갑니다(예: `tab-1`). 인증과 오류 형식은 [REST API 개요](https://wafflebase.io/docs/ko/developers/api/index.md)를 참고하세요. 같은 작업을 하는 CLI 명령은 [`wafflebase sheets`](https://wafflebase.io/docs/ko/developers/cli/sheets.md)입니다.

## 공통 규칙 {#conventions}

- 셀 참조는 A1 표기법을 사용합니다. 셀은 `A1`, `C10`, 범위는 `A1:C10`과 같이 씁니다. 해석할 수 없는 참조는 `400`입니다.
- 행과 열 인덱스는 1부터 시작합니다. 첫 행은 `1`, 첫 열(A열)은 `1`입니다. 그리드는 1,000,000행, 18,278열(A~ZZZ)입니다.
- 스프레드시트가 아닌 문서에서 호출하면 모든 엔드포인트가 문서에 접근하기 전에 `400`을 반환합니다. 셀 읽기와 쓰기의 메시지는 명사만 다릅니다.

  ```
  400 Cell reads are only available on sheet documents; "<id>" is a "doc" document.
  400 Cell writes are only available on sheet documents; "<id>" is a "doc" document.
  ```

  `404 Tab not found`는 문서가 스프레드시트이지만 그 탭이 없다는 뜻입니다.
- 알 수 없는 탭은 셀 읽기와 모든 쓰기에서 `404 Tab not found`입니다. 하지만 워크시트 설정을 `GET`으로 읽을 때는 알 수 없는 탭이어도 빈 기본값을 반환하므로 [탭 목록 조회](#list-tabs)로 ID를 확인하세요.
- 쓴 내용은 스프레드시트를 열어 둔 사람에게 바로 반영됩니다.
- API는 수식을 저장만 하고 계산하지 않습니다. 수식 셀의 `value`는 편집기가 마지막으로 계산한 값이거나 비어 있습니다.

## 탭 {#tabs}

### 탭 목록 조회 {#list-tabs}

`GET /tabs`

탭을 표시 순서대로 반환합니다.

```json
[
  { "id": "tab-1", "name": "Sheet1", "type": "sheet" },
  { "id": "a1b2c3", "name": "Orders", "type": "datasource" }
]
```

일반 탭의 `type`은 `sheet`입니다. 데이터베이스나 레이크하우스에 연결된 탭은 유형이 다릅니다. 탭에 `kind`가 있을 수도 있습니다.

아직 아무도 열거나 쓰지 않은 스프레드시트에는 탭이 없습니다. API로 처음 쓰면 `Sheet1`이라는 이름의 탭 `tab-1`이 생기므로, 새 스프레드시트의 `tab-1`에 바로 쓸 수 있습니다. 이런 스프레드시트에서 다른 탭 ID에 쓰면 그 탭이 생길 때까지 `404`입니다.

### 탭 추가 {#add-a-tab}

`POST /tabs`

| 필드 | 유형 | 필수 | 설명 |
|---|---|---|---|
| `name` | string | 아니요 | 탭 이름. 생략하거나 비워 두면 사용하지 않는 다음 `SheetN`을 사용합니다. 이미 있는 이름에는 번호가 붙습니다 |
| `type` | string | 아니요 | `sheet`만 지원합니다 |

`{ "id", "name", "type" }`을 반환합니다. 보낸 이름과 다를 수 있으니 반환된 `name`을 확인하세요.

### 탭 이름 바꾸기 {#rename-a-tab}

`PATCH /tabs/$TAB`, 본문 `{ "name": "Q1" }`

`{ "id", "name", "type" }`을 반환합니다. 빈 이름은 `400 name is required`이고, 다른 탭이 사용하는 이름은 `409 Tab name "<name>" already exists.`입니다.

### 탭 이동 {#move-a-tab}

`POST /tabs/$TAB/reorder`, 본문 `{ "index": 1 }`

탭을 1부터 시작하는 위치로 옮깁니다. 끝을 넘는 위치를 지정하면 맨 끝으로 옮깁니다. 실제로 놓인 위치를 담아 `{ "id", "index" }`를 반환합니다.

### 탭 복제 {#duplicate-a-tab}

`POST /tabs/$TAB/duplicate`, 선택 본문 `{ "name": "Q1 copy" }`

시트 탭을 복사해 바로 뒤에 놓습니다. 셀, 서식, 차트, 이미지는 복사하지만 댓글과 피벗 테이블은 복사하지 않습니다. 기본 이름은 `<name> (copy)`입니다. `{ "id", "name", "type" }`을 반환합니다. 시트 탭이 아닌 탭은 `400`입니다.

### 탭 삭제 {#delete-a-tab}

`DELETE /tabs/$TAB`

탭을 삭제하고 `{ "id", "name", "deleted": true }`를 반환합니다.

- 마지막 남은 탭은 삭제할 수 없습니다(`409`). 대신 문서를 삭제하세요.
- 피벗 테이블이 원본으로 사용하는 탭은 해당 피벗 탭을 없애기 전까지 삭제할 수 없습니다(`409`).

## 셀 {#cells}

응답의 셀은 다음과 같은 형식입니다.

```json
{ "ref": "B2", "value": "12500", "formula": null, "style": { "b": true } }
```

`value`는 문자열입니다. 셀에 수식이나 스타일이 없으면 `formula`와 `style`은 `null`입니다. API로 쓴 수식 셀은 편집기가 계산할 때까지 `value`가 비어 있습니다.

### 셀 읽기 {#read-cells}

`GET /tabs/$TAB/cells`

탭에 저장된 모든 셀을 반환합니다. 특정 범위의 셀만 받으려면 `?range=A1:C10`을 추가하세요. `range`는 두 모서리로 지정해야 합니다. `A1` 같은 단일 참조나 해석할 수 없는 값을 보내면 모든 셀을 반환합니다.

```bash
curl -s -H "Authorization: Bearer $WFB_KEY" \
  "$WFB_API/workspaces/$WS/documents/$DOC/tabs/tab-1/cells?range=A1:D20"
```

### 셀 하나 읽기 {#read-one-cell}

`GET /tabs/$TAB/cells/<ref>`

셀 하나를 반환합니다. 빈 셀은 `404`가 아니라 `value`, `formula`, `style`이 모두 `null`인 상태로 반환됩니다.

### 셀 하나 쓰기 {#write-one-cell}

`PUT /tabs/$TAB/cells/<ref>`

| 필드 | 유형 | 설명 |
|---|---|---|
| `value` | string | 저장할 값 |
| `formula` | string | 수식. 예: `=SUM(B2:B4)` |
| `style` | object | 설정할 스타일 키. [셀 스타일 키](#cell-style-keys)를 참고하세요. 기존 스타일에 병합됩니다 |

모든 필드는 선택 사항이며 보낸 항목만 변경됩니다. 보낸 내용에 `ref`를 더해 반환합니다.

```bash
curl -s -X PUT \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"value": "Revenue", "style": {"b": true, "al": "center"}}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/tabs/tab-1/cells/B1"
```

`B1`에 굵게, 가운데 정렬한 머리글을 씁니다.

### 셀 하나 지우기 {#clear-one-cell}

`DELETE /tabs/$TAB/cells/<ref>`

셀의 값, 수식, 스타일을 제거합니다. `{ "ref", "deleted": true }`를 반환합니다.

### 여러 셀 쓰기 {#write-many-cells}

`PATCH /tabs/$TAB/cells`, 본문 `{ "cells": { ... } }`

`cells`의 키는 셀 참조이고 값은 항목입니다. 각 항목은 다음 중 하나입니다.

| 항목 | 의미 |
|---|---|
| `{ "value", "formula", "style" }` | [셀 하나 쓰기](#write-one-cell)와 같은 필드 |
| `"Alice"` 또는 `12500` | 값 |
| `"=SUM(B2:B4)"` | `=`로 시작하는 문자열은 수식입니다 |
| `null` | 셀을 지웁니다 |

```bash
curl -s -X PATCH \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"cells": {"A1": "Rep", "B1": {"value": "Revenue", "style": {"b": true}}, "B5": "=SUM(B2:B4)", "C1": null}}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/tabs/tab-1/cells"
```

`{ "updated": <항목 수> }`를 반환합니다. 쓰기 전에 모든 항목을 검사하므로 참조, 항목, 스타일 중 하나라도 잘못되면 요청 전체가 `400`으로 실패하고 아무것도 변경되지 않습니다.

셀을 쓰면 그 셀까지의 모든 행과 열이 생깁니다. 요청 하나로 추가할 수 있는 빈 행은 실제로 쓰는 행을 제외하고 최대 10,000개이며, 더 많으면 `400`입니다. 열도 마찬가지입니다. 빈틈없이 채운 데이터는 길이와 관계없이 가져올 수 있지만, 데이터에서 멀리 떨어진 아래쪽 셀 하나만 쓰는 요청은 거부됩니다. 이때는 먼저 행을 한 번에 10,000개씩 삽입하세요. 셀 하나 쓰기에도 같은 제한이 적용됩니다.

### 셀 스타일 키 {#cell-style-keys}

`style` 객체에는 다음 키만 사용할 수 있습니다. 다른 키는 `400 Unknown style field '<key>'`입니다.

| 키 | 유형 | 의미 |
|---|---|---|
| `b`, `i`, `u`, `st` | boolean | 굵게, 기울임꼴, 밑줄, 취소선 |
| `bt`, `br`, `bb`, `bl` | boolean | 위쪽, 오른쪽, 아래쪽, 왼쪽 테두리 |
| `tc`, `bg` | string | 텍스트 색상, 채우기 색상. 예: `#1D4ED8` |
| `cu` | string | `currency` 형식의 통화 코드. 예: `USD` |
| `al` | `left`, `center`, `right` | 가로 정렬 |
| `va` | `top`, `middle`, `bottom` | 세로 정렬 |
| `nf` | `plain`, `number`, `currency`, `percent`, `date`, `scientific`, `accounting`, `financial`, `time`, `datetime` | 숫자 형식 |
| `dp` | number | 소수 자릿수 |
| `ff` | string | 글꼴. 예: `Roboto`. 기본값은 `Arial` |
| `fs` | number | 글꼴 크기(포인트). 1~400. 기본값은 `10` |

## 행과 열 {#rows-and-columns}

이 엔드포인트는 편집기와 같은 방식으로 그리드를 편집합니다. 수식, 병합, 스타일, 규칙, 댓글, 필터, 숨긴 행과 열, 틀 고정, 다른 탭의 차트나 피벗이 변경에 맞춰 조정됩니다. 모두 `axis`(`"row"` 또는 `"column"`)와 1부터 시작하는 인덱스를 받습니다.

편집기와 다른 점은 두 가지입니다.

- 탭의 수식 결과가 다시 계산되지 않고 지워집니다. 편집기에서 스프레드시트를 다시 계산할 때까지 `GET .../cells`에서 수식 셀의 `value`가 비어 있습니다.
- 병합된 범위를 나누는 이동은 편집기에서는 아무 일도 일어나지 않지만, API에서는 `409`로 거부됩니다.

### 범위 지우기 {#clear-a-range}

`POST /tabs/$TAB/clear`, 본문 `{ "range": "A2:D50" }`

셀을 비우고 행과 열은 유지합니다. `"A1"` 같은 단일 참조도 사용할 수 있습니다. 최대 1,000,000셀까지 지울 수 있습니다. `{ "cleared": <제거한 셀 수> }`를 반환합니다.

### 행 또는 열 삽입 {#insert-rows-or-columns}

`POST /tabs/$TAB/insert`, 본문 `{ "axis": "row", "index": 2, "count": 3 }`

`index` 앞에 행이나 열을 `count`개 삽입합니다. 본문을 그대로 반환합니다.

### 행 또는 열 삭제 {#delete-rows-or-columns}

`POST /tabs/$TAB/delete`, 본문 `{ "axis": "column", "index": 3, "count": 1 }`

`index`부터 행이나 열을 `count`개 삭제합니다. 본문을 그대로 반환합니다.

### 행 또는 열 이동 {#move-rows-or-columns}

`POST /tabs/$TAB/move`, 본문 `{ "axis": "row", "srcIndex": 5, "count": 2, "dstIndex": 2 }`

`srcIndex`에서 시작하는 블록을 `dstIndex` 앞으로 옮깁니다. `dstIndex`가 블록 안에 있으면 `400`입니다. 본문을 그대로 반환합니다.

### 제한 {#limits}

| 규칙 | 결과 |
|---|---|
| 인덱스와 `index + count - 1`은 그리드 안에 있어야 합니다 | `400` |
| 삽입이나 이동 한 번으로 탭에 추가할 수 있는 행이나 열은 `index`까지 채우는 공간을 포함해 최대 10,000개입니다 | `400`. 기존 데이터 가까이에 삽입하거나 요청을 나누세요 |
| 이동의 `count`는 최대 10,000입니다 | `400` |
| 삭제는 그리드 안에서 개수 제한이 없습니다 | 호출 한 번으로 모든 행을 삭제할 수 있습니다 |
| 이동 후 병합된 범위가 고정된 행이나 열의 경계에 걸치게 됩니다 | `409` |
| 데이터베이스, 레이크하우스, 피벗 출력 탭에서 삽입, 삭제, 이동 | `400`. 이런 탭은 원본에서 다시 만들어집니다 |

## 워크시트 설정 {#worksheet-settings}

탭의 각 설정은 `GET`과 `PUT` 쌍으로 이루어집니다. 따로 설명하지 않으면 `PUT`은 설정 전체를 바꿉니다. `GET`은 `PUT`이 받는 형식 그대로 반환하므로 쓰기 전에 먼저 읽으세요.

### 틀 고정 {#freeze-panes}

`GET` 또는 `PUT /tabs/$TAB/freeze`, 본문 `{ "rows": 1, "cols": 0 }`

각 값은 0~1,000이며 생략하면 `0`이므로 `PUT {}`은 고정을 해제합니다. 고정선이 병합된 범위를 가로지르면 범위 뒤로 옮겨지고, 그 위치가 1,000을 넘으면 `0`이 됩니다. 응답은 실제로 저장된 값이므로 보낸 값과 비교하세요.

`PATCH /tabs/$TAB/freeze`에 `{ "rows": 1 }`을 보내면 보낸 축만 변경하고 다른 축은 저장된 대로 유지하므로 먼저 읽을 필요가 없습니다. 고정선은 같은 방식으로 조정되며 두 축을 모두 반환합니다. `rows`와 `cols`가 모두 없는 본문은 `400`입니다.

### 숨긴 행과 열 {#hidden-rows-and-columns}

`GET` 또는 `PUT /tabs/$TAB/hidden`, 본문 `{ "rows": [3, 4], "columns": [2] }`

인덱스는 1부터 시작합니다. 생략한 목록은 빈 목록이므로 `PUT {}`은 모두 표시합니다.

### 병합된 셀 {#merged-cells}

`GET` 또는 `PUT /tabs/$TAB/merges`, 본문 `{ "merges": { "A1": { "rs": 2, "cs": 3 } } }`

각 키는 병합 영역의 왼쪽 위 셀이고, `rs`와 `cs`는 병합할 행 수와 열 수입니다.

- 키는 범위가 아니라 `A1` 같은 단일 셀이어야 합니다.
- 병합 하나는 최대 100,000셀까지 포함할 수 있습니다. 탭 하나에는 병합을 최대 10,000개, 합쳐서 최대 1,000,000셀까지 둘 수 있습니다. 더 많으면 `400`입니다.
- 탭의 고정된 행이나 열의 경계에 걸치는 병합은 `409`입니다. 먼저 고정을 변경하세요.

### 범위 스타일 {#range-styles}

`GET` 또는 `PUT /tabs/$TAB/range-styles`, 본문 `{ "rangeStyles": [ ... ] }`

`POST /tabs/$TAB/range-styles`에 `{ "rangeStyles": [ ... ] }`를 보내면 기존 항목을 바꾸지 않고 그 뒤에 1~100개를 추가하므로, 같은 시간에 다른 사람이 편집한 내용이 유지됩니다. 새 항목이 완전히 덮는 저장된 항목은 제거됩니다. 탭 하나의 항목 한도는 약 10,000개입니다. 추가하면 목록이 한도를 넘을 때는 `409`로 응답하므로, 목록을 읽고 정리한 다음 `PUT`으로 다시 쓰세요. 이 한도는 엄격하지 않습니다. 동시에 보낸 추가 요청은 각각 시작 시점의 목록을 검사하므로 합쳐서 요청마다 최대 100개씩 한도를 넘을 수 있으며, 그다음에 목록을 늘리는 추가 요청은 거부됩니다. 한 가지 예외가 있습니다. 범위 스타일이 아직 없는 탭에서는 첫 추가 요청이 목록을 만들기 때문에, 첫 추가 요청 두 개가 동시에 들어오면 하나만 남습니다. 탭의 첫 조건부 서식도 마찬가지입니다.

범위 스타일은 편집기가 선택 영역의 서식을 저장하는 방식대로 범위에 적용한 스타일입니다. 각 항목은 두 모서리 `{ "r": 행, "c": 열 }`로 이루어진 `range`와 [셀 스타일 키](#cell-style-keys)를 담은 `style`로 구성됩니다. 다음 항목은 `A1:D1`을 채웁니다.

```json
{ "rangeStyles": [{ "range": [{ "r": 1, "c": 1 }, { "r": 1, "c": 4 }], "style": { "bg": "#FEF9C3" } }] }
```

`PUT`은 모든 항목을 바꿉니다. 편집기에서 허용하지 않는 항목은 `400 rangeStyles[<i>] is not a valid range style patch`입니다.

`POST`에 1~100개의 항목을 보내면 편집기에서 선택 영역에 서식을 지정할 때처럼 저장된 항목 위에 추가합니다. 셀 자체의 스타일이 범위 스타일보다 우선하므로, 범위 안에서 항목의 키를 따로 설정한 셀에도 항목의 값을 적용합니다.

### 시트 스타일 {#sheet-style}

`GET` 또는 `PUT /tabs/$TAB/sheet-style`, 본문 `{ "style": { "tc": "#18181B" } }`

탭 전체의 기본 스타일입니다. 객체는 저장된 스타일에 병합되며, `{ "style": null }`은 스타일을 지웁니다. `style`이 없는 본문은 `400`이므로 오타 때문에 서식이 지워지지 않습니다.

### 열과 행의 서식 및 크기 {#column-and-row-formatting-and-sizes}

| 경로 | 본문 필드 | 인덱스별 값 |
|---|---|---|
| `/tabs/$TAB/column-styles` | `columnStyles` | 셀 스타일 객체 또는 `null` |
| `/tabs/$TAB/row-styles` | `rowStyles` | 셀 스타일 객체 또는 `null` |
| `/tabs/$TAB/column-widths` | `columnWidths` | 픽셀 단위 너비 또는 `null` |
| `/tabs/$TAB/row-heights` | `rowHeights` | 픽셀 단위 높이 또는 `null` |

키는 1부터 시작하는 인덱스의 문자열입니다. 다른 설정과 달리 이 `PUT`은 보낸 인덱스만 변경하며, `null`은 해당 인덱스를 재설정합니다. 모두 전체 맵을 반환합니다.

```bash
curl -s -X PUT \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"columnWidths": {"1": 180, "2": null}}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/tabs/tab-1/column-widths"
```

A열의 너비를 180픽셀로 설정하고 B열을 재설정합니다.

### 조건부 서식과 데이터 확인 {#conditional-formats-and-data-validation}

`GET` 또는 `PUT /tabs/$TAB/conditional-formats`, 본문 `{ "rules": [ ... ] }`

`POST /tabs/$TAB/conditional-formats`에 `{ "rule": { ... } }`를 보내면 다른 규칙을 바꾸지 않고 규칙 하나를 추가합니다. 탭에 이미 있는 규칙 `id`는 `409`로 응답합니다.

`GET` 또는 `PUT /tabs/$TAB/data-validations`, 본문 `{ "rules": [ ... ] }`

`PUT`은 모든 규칙을 바꾸며, 생략한 규칙은 삭제됩니다. 편집기에서 허용하지 않는 규칙은 `400 rules[<i>] is not a valid conditional format rule`(또는 `data validation rule`)입니다. 편집기에서 규칙을 하나 만들고 `GET`으로 가져와 형식을 확인하세요.

### 차트 {#charts}

`GET` 또는 `PUT /tabs/$TAB/charts`, 본문 `{ "charts": [ ... ] }`

`PUT`은 탭의 모든 차트를 바꾸며, 생략한 차트는 삭제됩니다.

`POST /tabs/$TAB/charts`에 `{ "chart": { ... } }`를 보내면 나머지는 유지하고 차트 하나를 추가합니다. 탭에 이미 있는 차트 `id`는 `409`로 응답합니다.

`PATCH /tabs/$TAB/charts/<chart-id>`에 `{ "chart": { ... } }`를 보내면 보낸 필드만 변경하고 차트를 `{ "chart": { ... } }`로 반환합니다. 중첩된 객체는 병합되고, 배열은 교체되며, `null`은 선택 필드를 자동으로 되돌립니다. 차트에 없는 필드를 보내거나 `id`를 변경하면 `400`입니다.

`DELETE /tabs/$TAB/charts/<chart-id>`는 차트 하나를 삭제합니다. `PATCH`와 `DELETE` 모두 탭에 없는 차트에는 `404`로 응답합니다.

| 필드 | 필수 | 설명 |
|---|---|---|
| `id` | 예 | 탭에서 고유해야 합니다. ID가 중복되면 `400`입니다 |
| `type` | 예 | `bar`, `line`, `area`, `pie`, `scatter` 중 하나 |
| `sourceTabId`, `sourceRange` | 예 | 데이터의 위치. 예: `tab-1`, `A1:C7` |
| `anchor` | 예 | 차트를 놓는 기준 셀. 예: `E2` |
| `offsetX`, `offsetY` | 예 | 기준 셀에서 떨어진 거리(픽셀) |
| `width`, `height` | 예 | 픽셀 단위 크기. 0보다 커야 합니다 |
| `title`, `xAxisColumn`, `colorPalette` | 아니요 | 문자열 |
| `seriesColumns` | 아니요 | 문자열 배열 |
| `legendPosition` | 아니요 | `top`, `bottom`, `right`, `left`, `none` 중 하나 |
| `showGridlines`, `showDataLabels` | 아니요 | Boolean |
| `stacking` | 아니요 | `none`, `stacked`, `percent` 중 하나. `bar`와 `area`에 사용합니다 |
| `horizontal` | 아니요 | Boolean. `bar` 차트의 막대를 가로로 눕힙니다 |
| `donut` | 아니요 | Boolean. 가운데가 빈 `pie` 차트 |
| `lineColumns` | 아니요 | 문자열 배열. 세로 `bar` 차트에서 선으로 그릴 계열 열 |
| `rightAxisColumns` | 아니요 | 문자열 배열. 오른쪽 보조 축을 사용하는 선으로 그릴 열 |

다음 옵션도 선택 사항이며, 생략하면 자동으로 정해집니다. 값이 잘못되었거나 옵션 안에 알 수 없는 필드가 있으면 `400`이며 메시지에 해당 이름이 나옵니다.

| 옵션 | 설명 |
|---|---|
| `subtitle`, `altText` | 문자열. `altText`는 화면 판독기가 읽습니다 |
| `headerRow` | Boolean. 첫 행이 계열의 이름입니다. 생략하면 자동으로 감지합니다 |
| `seriesInRows` | Boolean. 행이 계열이 되고, `xAxisColumn`이 계열의 이름, `seriesColumns`가 항목이 됩니다 |
| `excludeHidden` | Boolean. 숨기거나 필터링된 행과 열을 제외합니다 |
| `blanks` | 빈 셀을 그리는 방식: `gap`, `zero`, `span` |
| `background` | `#rrggbb` |
| `text`, `titleText`, `legendText` | `{ size, bold, italic, color, font }`. `size`는 6~72포인트입니다 |
| `categoryAxis`, `valueAxis`, `rightAxis` | `{ title, min, max, majorUnit, log, reversed, gridlines, minorGridlines, hideLabels, labelRotation, numberFormat, decimals, currency, text }`. `labelRotation`은 -90~90도입니다. `numberFormat`은 `plain`, `number`, `compact`, `currency`, `percent`, `scientific` 중 하나입니다 |
| `dataLabels` | `{ position, content, numberFormat, decimals, currency, text }`. `position`은 `center`, `insideEnd`, `insideBase`, `outsideEnd`, `above`, `below`, `left`, `right` 중 하나입니다. `content`는 `value`, `percent`, `category`, `series`로 이루어진 배열입니다 |
| `seriesStyles` | 계열마다 스타일 하나. 키는 열 문자이며, `seriesInRows`를 사용하면 행 번호입니다. 아래를 참고하세요 |
| `gapWidth` | `bar`: 그룹 사이의 간격. 막대 너비의 0~500퍼센트 |
| `holeSize` | 도넛: 반지름의 10~90퍼센트 |
| `firstAngle` | `pie`: 첫 조각이 시작하는 위치. 맨 위에서 시계 방향으로 0~360도 |

계열 스타일에는 다음 필드를 사용할 수 있습니다.

| 필드 | 설명 |
|---|---|
| `color`, `colorIndex` | `#rrggbb` 또는 0부터 시작하는 팔레트의 색상 위치 |
| `lineWidth`, `dash` | 0.5~20픽셀. `solid`, `dot`, `dash`, `lgDash`, `dashDot` 중 하나 |
| `marker`, `markerSize` | `none`, `circle`, `square`, `diamond`, `triangle`, `x`, `plus`, `star` 중 하나. 2~72포인트 |
| `smooth`, `showDataLabels` | Boolean |
| `trendline` | `linear`, `exp`, `log`, `power`, `poly`(`trendlineOrder` 2~6과 함께), `movingAvg`(`trendlinePeriod` 2~255와 함께) 중 하나. `trendlineEquation`과 `trendlineRSquared`는 Boolean입니다 |
| `errorBars`, `errorValue` | `fixed`, `percent`, `stdDev`, `stdErr` 중 하나와 그 크기 |
| `points` | 항목별 `{ color, explode }`. 키는 `c:` 뒤에 URI 인코딩한 항목 이름을 붙여 만들며, `.`은 `%2E`로 씁니다. `Q1.5`는 `c:Q1%2E5`입니다 |

```bash
curl -s -X PATCH \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{ "chart": { "title": null, "valueAxis": { "min": 0, "numberFormat": "compact" }, "seriesStyles": { "B": { "color": "#a93f48" } } } }' \
  "$WFB_API/workspaces/$WS/documents/$DOC/tabs/$TAB/charts/chart-1"
```

### 떠 있는 이미지 {#floating-images}

`GET` 또는 `PUT /tabs/$TAB/images`, 본문 `{ "images": [ ... ] }`

그리드 위에 놓이는 이미지입니다. 먼저 [이미지를 업로드](https://wafflebase.io/docs/ko/developers/api/documents-and-folders.md#upload-an-image)하고 반환된 `url`을 `src`로 사용하세요. `PUT`은 탭의 모든 이미지를 바꿉니다.

`POST /tabs/$TAB/images`에 `{ "image": { ... } }`를 보내면 나머지는 유지하고 이미지 하나를 추가합니다. 탭에 이미 있는 이미지 `id`는 `409`로 응답합니다.

| 필드 | 필수 | 설명 |
|---|---|---|
| `id` | 예 | 탭에서 고유해야 합니다 |
| `src` | 예 | 이미지 URL |
| `anchor` | 예 | 이미지를 놓는 기준 셀 |
| `offsetX`, `offsetY` | 예 | 기준 셀에서 떨어진 거리(픽셀) |
| `width`, `height` | 예 | 픽셀 단위 크기. 0보다 커야 합니다 |
| `originalWidth`, `originalHeight` | 아니요 | 이미지의 원래 크기. 비율을 유지할 때 사용합니다. 기본값은 `width`와 `height` |
| `alt` | 아니요 | 대체 텍스트 |

```bash
curl -s -X PUT \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"images": [{"id": "logo", "src": "/api/v1/workspaces/a8e2.../images/0f6c2b8e-5d1a-4e7b-9c3f-1a2b3c4d5e6f.png", "anchor": "E2", "offsetX": 0, "offsetY": 0, "width": 240, "height": 80}]}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/tabs/tab-1/images"
```

240×80픽셀 이미지 하나를 `E2`에 놓습니다.

### 필터 {#filter}

`GET` 또는 `PUT /tabs/$TAB/filter`, 본문 `{ "filter": { ... } }`

| 필드 | 필수 | 설명 |
|---|---|---|
| `startRow`, `endRow`, `startCol`, `endCol` | 예 | 필터링할 범위. 0 이상의 정수입니다. 끝이 시작보다 앞이면 `400`입니다 |
| `columns` | 아니요 | 열별 조건. 받은 그대로 저장합니다 |
| `hiddenRows` | 아니요 | 필터로 숨기는 행. 기본값 `[]` |

`{ "filter": null }`은 필터를 제거합니다. `filter`가 없는 본문은 `400`입니다.

API는 조건을 적용하지 않습니다. `hiddenRows`를 보낸 그대로 저장하므로, 조건만 있고 `hiddenRows`가 없는 필터는 아무것도 숨기지 않습니다. 편집기에서 필터를 설정하고 `GET`으로 가져와 `columns`의 형식을 확인하세요.

### 피벗 테이블 {#pivot-table}

`GET` 또는 `PUT /tabs/$TAB/pivot`, 본문 `{ "pivot": { ... } }`

| 필드 | 필수 | 설명 |
|---|---|---|
| `id`, `sourceTabId`, `sourceRange` | 예 | 비어 있지 않은 문자열 |
| `rowFields`, `columnFields`, `valueFields`, `filterFields` | 아니요 | 배열. 받은 그대로 저장합니다. 기본값 `[]` |
| `showTotals` | 아니요 | `{ "rows": true, "columns": true }`. 각각 기본값은 `false` |

`{ "pivot": null }`은 피벗 정의를 제거합니다. `pivot`이 없는 본문은 `400`입니다. 편집기에서 피벗 테이블을 만들고 `GET`으로 가져와 필드 형식을 확인하세요.

## 관련 문서 {#related}

- [첫 API 호출하기](https://wafflebase.io/docs/ko/developers/api/quickstart.md): 스프레드시트를 처음부터 끝까지 작성합니다.
- [댓글](https://wafflebase.io/docs/ko/developers/api/content.md#comments): 셀에 댓글을 답니다.
- [수식](https://wafflebase.io/docs/ko/sheets/formulas.md): 편집기가 무엇을 계산하는지 확인합니다.
- [`wafflebase sheets`](https://wafflebase.io/docs/ko/developers/cli/sheets.md): CSV 파일을 가져오고 내보냅니다.
