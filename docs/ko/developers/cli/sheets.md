# 스프레드시트

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

`sheets` 명령의 참조 문서입니다. 탭, 셀, CSV와 JSON 가져오기 및 내보내기, 행과 열, 그 밖에 탭에 있는 모든 요소를 다룹니다.

표기 규칙: 스프레드시트는 `wafflebase docs create "<title>"`로 만듭니다([문서와 노트](https://wafflebase.io/docs/ko/developers/cli/documents.md#manage-any-document) 참고). `<doc-id>`는 스프레드시트의 문서 ID입니다. 탭을 다루는 명령은 `--tab <tab-id>`를 받으며, 기본값은 새 스프레드시트의 첫 탭인 `tab-1`입니다. 다른 탭의 ID는 `sheets tabs list`로 확인하세요. 행, 열, 탭의 위치는 1부터 셉니다. 모든 쓰기 명령에 `--dry-run`을 붙일 수 있습니다. 스프레드시트가 아닌 문서에 쓰면 `400`으로 실패합니다.

## 탭 관리하기 {#manage-tabs}

```bash
wafflebase sheets tabs list <doc-id>
wafflebase sheets tabs create <doc-id> "Q2"
wafflebase sheets tabs rename <doc-id> <tab-id> "Q2 actuals"
wafflebase sheets tabs move <doc-id> <tab-id> 1
wafflebase sheets tabs duplicate <doc-id> <tab-id> "Q2 forecast"
wafflebase sheets tabs delete <doc-id> <tab-id>
```

| 명령 | 하는 일 |
|---|---|
| `tabs list <doc-id>` | 탭을 `id`, `name`, `type`과 함께 나열합니다. |
| `tabs create <doc-id> [name]` | 탭을 추가합니다. 이름을 생략하면 비어 있는 다음 `SheetN`을 쓰고, 이미 있는 이름이면 겹치지 않게 바꿉니다. `--type`에는 `sheet`만 쓸 수 있습니다. |
| `tabs rename <doc-id> <tab-id> <name>` | 탭 이름을 바꿉니다. 탭이 없으면 `404`, 이름이 비어 있으면 `400`, 이미 쓰는 이름이면 `409`로 실패합니다. |
| `tabs move <doc-id> <tab-id> <index>` | 탭을 탭 표시줄의 지정한 위치로 옮깁니다. |
| `tabs duplicate <doc-id> <tab-id> [name]` | 탭과 셀을 바로 옆에 복사합니다. 기본 이름은 `<tab> (copy)`입니다. 댓글은 복사하지 않습니다. |
| `tabs delete <doc-id> <tab-id>` | 탭과 셀을 삭제합니다. 마지막 탭은 삭제할 수 없습니다. |

## 셀 읽고 쓰기 {#read-and-write-cells}

```bash
wafflebase sheets cells get <doc-id>
wafflebase sheets cells get <doc-id> A1:C10 --tab tab-2
wafflebase sheets cells set <doc-id> A1 "Revenue"
wafflebase sheets cells set <doc-id> B12 "=SUM(B2:B11)" --formula
wafflebase sheets cells delete <doc-id> A1
```

범위 없이 `cells get`을 실행하면 비어 있지 않은 모든 셀을 반환합니다. 셀마다 `ref`, `value`, `formula`, `style`이 있습니다. `--format csv`를 지정하면 `ref,value,formula,style` 머리글과 셀마다 한 행을 출력합니다.

### 여러 셀 한꺼번에 쓰기 {#write-many-cells-at-once}

`cells batch`는 셀 참조를 키로 하는 JSON 맵을 `--data`나 표준 입력에서 받습니다. `=`로 시작하는 값은 수식이고, `null`은 셀을 삭제합니다.

```bash
wafflebase sheets cells batch <doc-id> --data '{
  "A1": "Name",  "B1": "Amount",
  "A2": "Alice", "B2": "1200",
  "A3": "Bob",   "B3": "950",
  "A4": "Total", "B4": "=SUM(B2:B3)"
}'
```

출력은 `{ "updated": 8 }`입니다. 값, 객체, `null` 중 어느 것도 아닌 항목이 있으면 `400`으로 실패합니다. 항목에는 `{ "value": "…", "formula": "…", "style": { … } }` 형태의 객체도 쓸 수 있으며, 스타일은 [셀 스타일 키](#cell-style-keys) 표를 따릅니다. CLI가 해석할 수 없는 참조가 있으면 전체가 `400`으로 실패하고 아무것도 쓰지 않습니다.

## CSV 또는 JSON 가져오고 내보내기 {#import-and-export-csv-or-json}

```bash
wafflebase sheets import <doc-id> sales.csv
wafflebase sheets import <doc-id> sales.csv --tab tab-2 --start C5
cat sales.json | wafflebase sheets import <doc-id> - --file-format json
wafflebase sheets export <doc-id> sales.csv --range A1:D100
wafflebase sheets export <doc-id> - --file-format csv | head -20
```

| 명령 | 플래그 | 설명 | 기본값 |
|---|---|---|---|
| `import` | `--tab <tab-id>` | 데이터를 쓸 탭 | `tab-1` |
| | `--file-format <fmt>` | `csv` 또는 `json` | `.json` 파일이면 `json`, 그 외에는 `csv` |
| | `--start <ref>` | 데이터의 왼쪽 위 셀 | `A1` |
| `export` | `--tab <tab-id>` | 읽을 탭 | `tab-1` |
| | `--range <range>` | 내보낼 셀. 예: `A1:D100` | 모든 셀 |
| | `--file-format <fmt>` | `csv` 또는 `json` | `.json` 파일이면 `json`, 그 외에는 `csv` |
| | `--raw` | CSV 전용. `sheets import`로 복원할 수 있도록 수식을 그대로 남깁니다 | 꺼짐 |

`import`는 쓴 셀의 수인 `imported`와 `mode`를 출력합니다. `mode`는 `--start`부터 채운 일반 데이터면 `grid`, 아래에서 설명하는 내보내기 형식의 파일이면 `cells`입니다. 새로 생기는 빈 행이 10,000개를 넘는 가져오기는 `400`으로 실패합니다. 이때는 행을 한 번에 10,000개씩 먼저 삽입하세요.

JSON 입력은 배열의 배열이거나 객체의 배열입니다. 객체의 키는 머리글 행이 됩니다.

```json
[
  { "Name": "Alice", "Amount": 1200 },
  { "Name": "Bob", "Amount": 950 }
]
```

내보내기는 격자가 아니라 셀마다 한 행을 씁니다. CSV의 열은 `ref,value,formula,style`이고, JSON은 셀 객체의 배열입니다. 빈 셀은 제외합니다.

CSV로 내보낼 때는 `=`, `+`, `-`, `@`로 시작하는 값 앞에 `'`를 붙여, 파일을 여는 스프레드시트 앱이 값을 수식으로 실행하지 못하게 합니다. 일반 숫자는 바꾸지 않습니다. 파일을 바로 `sheets import`에 다시 넣을 때는 `--raw`를 사용하세요. 가져오기는 `ref,value,formula` 형식을 알아보고 각 셀을 원래 참조 위치에 넣으며, `--start`를 무시하고 수식을 복원합니다.

## 행과 열 삽입, 삭제, 이동, 비우기 {#insert-delete-move-and-clear-rows-and-columns}

다음 명령은 JSON 본문을 `--data`나 표준 입력에서 받습니다. `axis`는 `"row"` 또는 `"column"`입니다.

```bash
wafflebase sheets insert <doc-id> --data '{"axis": "row", "index": 2, "count": 3}'
wafflebase sheets delete <doc-id> --data '{"axis": "column", "index": 2, "count": 2}'
wafflebase sheets move <doc-id> --data '{"axis": "row", "srcIndex": 2, "count": 1, "dstIndex": 5}'
wafflebase sheets clear <doc-id> --data '{"range": "A1:C10"}'
```

| 명령 | 본문 | 하는 일 |
|---|---|---|
| `insert` | `{ axis, index, count }` | `index` 앞에 행이나 열을 `count`개 삽입합니다 |
| `delete` | `{ axis, index, count }` | `index`부터 행이나 열을 `count`개 삭제합니다 |
| `move` | `{ axis, srcIndex, count, dstIndex }` | 연속된 행이나 열을 옮깁니다. 병합된 셀이 나뉘거나 고정된 행 또는 열의 경계에 걸치게 되면 `409`로 실패합니다. |
| `clear` | `{ range }` | 범위의 셀을 비우고 행과 열은 유지합니다 |

수식, 병합된 셀, 서식, 데이터 확인 규칙, 댓글, 차트 범위는 편집기에서처럼 편집에 맞춰 따라갑니다. `insert` 한 번에 추가할 수 있는 행이나 열은 최대 10,000개이고, `move` 한 번에 옮길 수 있는 행이나 열도 최대 10,000개입니다. `delete`에는 이런 제한이 없습니다. 피벗 테이블의 출력 탭이나 데이터베이스에 연결된 탭의 구조는 바꿀 수 없습니다(`400`).

::: warning 수식 결과가 지워집니다
`insert`, `delete`, `move`를 실행한 뒤 수식 셀을 읽으면 `value: null`이 나옵니다. 누군가 편집기에서 스프레드시트를 열면 다시 계산됩니다.
:::

## 탭 서식 지정하고 보기 바꾸기 {#format-a-tab-and-change-its-view}

서식과 보기 설정은 `get`과 `set` 명령이 짝을 이루며 형태가 모두 같습니다.

```bash
wafflebase sheets <setting> get <doc-id> [--tab <tab-id>]
wafflebase sheets <setting> set <doc-id> [--tab <tab-id>] [--data <json>]
```

`set`은 `--data`나 표준 입력에서 JSON을 읽습니다. 짝이 되는 `get`의 출력을 그대로 받으므로 읽고, 편집하고, 다시 쓸 수 있습니다.

```bash
wafflebase sheets merges get <doc-id> > merges.json
# merges.json 편집
wafflebase sheets merges set <doc-id> < merges.json
```

| 설정 | 페이로드 | `set`이 쓰는 방식 |
|---|---|---|
| `styles` | `{ range, style }` 배열. `range`는 `{ r, c }` 모서리 두 개입니다 | 모든 범위 스타일을 교체합니다. 생략한 범위는 스타일이 사라집니다 |
| `sheet-style` | 스타일 객체 하나 또는 `null` | 탭의 스타일에 병합합니다. `null`은 스타일을 지웁니다 |
| `column-styles`, `row-styles` | 1부터 세는 번호와 스타일(또는 `null`)의 맵 | 번호별로 병합합니다. `null`은 해당 번호의 스타일을 지웁니다 |
| `column-widths`, `row-heights` | 1부터 세는 번호와 픽셀 값(또는 `null`)의 맵 | 번호별로 병합합니다. `null`은 해당 번호를 기본값으로 되돌립니다 |
| `freeze` | `{ "rows": n, "cols": n }` | 둘 다 교체합니다. 생략한 키는 `0`이 됩니다 |
| `hidden` | `{ "rows": [ … ], "columns": [ … ] }`. 1부터 셉니다 | 숨긴 행과 열 전체를 교체합니다 |
| `merges` | 왼쪽 위 셀과 `{ "rs": rows, "cs": columns }`의 맵 | 모든 병합을 교체합니다 |
| `conditional-formats` | 규칙 배열 | 모든 규칙을 교체합니다 |
| `data-validations` | 규칙 배열 | 모든 규칙을 교체합니다 |
| `charts` | 차트 배열 | 모든 차트를 교체합니다. 하나만 바꾸려면 `update`와 `delete`를 씁니다 |
| `images` | 떠 있는 이미지의 배열 | 모든 이미지를 교체합니다 |
| `filter` | 필터 또는 `null` | 필터를 교체합니다. `null`은 필터를 제거합니다 |
| `pivot` | 피벗 테이블 정의 또는 `null` | 피벗 테이블을 교체합니다. `null`은 피벗 테이블을 제거합니다 |

별칭: `styles`는 `style`과 `range-styles`로도 쓸 수 있고, 다른 복수형 이름에도 대부분 `merge`, `chart` 같은 단수형이 있습니다.

다음 예시는 머리글 행을 굵게 하고 음영을 넣은 다음, 그 행을 고정하고 A열을 넓힙니다.

```bash
wafflebase sheets styles set <doc-id> --data '[
  {"range": [{"r": 1, "c": 1}, {"r": 1, "c": 4}], "style": {"b": true, "bg": "#fff2cc"}}
]'
wafflebase sheets freeze set <doc-id> --data '{"rows": 1, "cols": 0}'
wafflebase sheets column-widths set <doc-id> --data '{"1": 160}'
```

::: warning set은 생략한 항목을 삭제할 수 있습니다
`styles`, `merges`, `conditional-formats`, `data-validations`, `charts`, `images`, `hidden`은 저장된 내용을 모두 교체합니다. 짝이 되는 `get`을 먼저 실행하고 그 출력을 편집하세요.
:::

나머지 차트를 유지하면서 하나만 바꾸거나 삭제하려면 `charts get`에서 확인한 차트 ID를 지정하세요. 중첩된 객체는 병합하고, `null`은 선택 필드를 자동으로 되돌립니다.

```bash
wafflebase sheets charts update <doc-id> <chart-id> --data '{"title": "Q3 sales", "valueAxis": {"min": 0, "max": null}}'
wafflebase sheets charts delete <doc-id> <chart-id>
```

차트의 필드는 `wafflebase schema sheets.charts.get`으로, 규칙, 필터, 피벗 테이블의 필드는 해당 `set` 명령의 스키마로 확인하세요. 이미지를 배치하려면 먼저 업로드하세요. [스프레드시트에 이미지 넣기](https://wafflebase.io/docs/ko/developers/cli/files-and-images.md#put-an-image-on-a-sheet)를 참고하세요.

### 셀 스타일 키 {#cell-style-keys}

`cells batch`, `styles`, `sheet-style`, `column-styles`, `row-styles`의 스타일에는 다음과 같은 짧은 키를 씁니다. 다른 키를 쓰면 `400 Unknown style field`로 실패합니다.

| 키 | 타입 | 의미 |
|---|---|---|
| `b`, `i`, `u`, `st` | boolean | 굵게, 기울임꼴, 밑줄, 취소선 |
| `bt`, `br`, `bb`, `bl` | boolean | 위쪽, 오른쪽, 아래쪽, 왼쪽 테두리 |
| `tc` | string | 텍스트 색상. 예: `#1a73e8` |
| `bg` | string | 채우기 색상 |
| `al` | `left`, `center`, `right` | 가로 정렬 |
| `va` | `top`, `middle`, `bottom` | 세로 정렬 |
| `nf` | `plain`, `number`, `currency`, `percent`, `date`, `scientific`, `accounting`, `financial`, `time`, `datetime` | 숫자 형식 |
| `cu` | string | `currency`와 `accounting`에 쓰는 통화 코드. 예: `USD`, `KRW` |
| `dp` | number | 소수 자릿수 |
| `ff` | string | 글꼴. 예: `Roboto`. 기본값은 `Arial`입니다 |
| `fs` | number | 포인트 단위 글꼴 크기. 1~400이며 기본값은 `10`입니다 |

예: `{"nf": "currency", "cu": "USD", "dp": 2, "al": "right"}`.

## 관련 문서 {#related}

- [문서와 노트](https://wafflebase.io/docs/ko/developers/cli/documents.md): 스프레드시트를 만들고, 복사하고, 옮깁니다
- [자동화와 에이전트](https://wafflebase.io/docs/ko/developers/cli/automation.md): 스크립트나 CI 작업에서 이 명령을 실행합니다
- [스프레드시트 API](https://wafflebase.io/docs/ko/developers/api/sheets.md): 이 명령이 사용하는 HTTP 엔드포인트를 알아봅니다
- [수식 작성하기](https://wafflebase.io/docs/ko/sheets/formulas.md): 셀에 쓸 수 있는 수식을 알아봅니다
