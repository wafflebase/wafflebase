# 프레젠테이션과 보드

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

`slides`와 `board` 명령의 참조 문서입니다.

표기 규칙: `<doc-id>`는 프레젠테이션이나 보드의 문서 ID입니다. 슬라이드 위치는 1부터 셉니다. 모든 쓰기 명령에 `--dry-run`을 붙일 수 있습니다. 다른 유형의 문서에 쓰면 대개 `400`이나 `TYPE_MISMATCH`로 실패합니다.

## 프레젠테이션 관리하기 {#manage-decks}

```bash
wafflebase slides list
wafflebase slides create "Kickoff"
wafflebase slides get <doc-id>
wafflebase slides rename <doc-id> "Kickoff (v2)"
wafflebase slides delete <doc-id>
```

`slides list`는 프레젠테이션만 보여 줍니다. `slides delete`는 프레젠테이션을 휴지통으로 옮깁니다. 프레젠테이션을 복사하거나 폴더에 넣으려면 [`docs copy`와 `docs move`](https://wafflebase.io/docs/ko/developers/cli/documents.md#manage-any-document)를 사용하세요.

## 프레젠테이션 읽기 {#read-a-deck}

```bash
wafflebase slides content <doc-id> --format md --notes
wafflebase slides content <doc-id> > deck.json
```

| 플래그 | 설명 | 기본값 |
|---|---|---|
| `--format <fmt>` | `json`은 프레젠테이션 전체를 출력합니다. `md`와 `text`는 텍스트 상자, 도형 텍스트, 표 셀 등 슬라이드별 텍스트를 출력합니다. | `json` |
| `--notes` | `md`와 `text`에 발표자 노트를 포함합니다 | 꺼짐 |
| `--out <file>` | 파일에 씁니다. `-`를 넘기면 표준 출력에 씁니다. | 표준 출력 |
| `--force` | 이미 있는 `--out` 파일을 덮어씁니다 | 꺼짐 |

JSON에는 [슬라이드 명령](#add-move-and-delete-slides)에 쓰는 슬라이드별 `id`가 들어 있습니다.

## PowerPoint로 내보내기 {#export-to-powerpoint}

```bash
wafflebase slides export <doc-id> kickoff.pptx
wafflebase slides export <doc-id> - --format pptx > kickoff.pptx
```

텍스트, 도형, 이미지, 표, 연결선, 그룹, 효과, 테마와 레이아웃, 발표자 노트, 전환 효과, 애니메이션을 내보냅니다. `.pptx` 확장자가 형식을 정합니다. 표준 출력으로 내보내려면 `-`와 `--format pptx`를 넘기세요. `--force`는 이미 있는 파일을 덮어씁니다. 프레젠테이션에 삽입된 이미지는 내보내는 동안 가져옵니다. 가져올 수 없는 이미지는 표준 오류로 알리고 제외합니다. 가져온 프레젠테이션에 포함되어 있던 글꼴은 똑같이 다시 포함됩니다.

## PowerPoint 파일 가져오기 {#import-a-powerpoint-file}

```bash
wafflebase slides import kickoff.pptx --title "Kickoff"
wafflebase slides import kickoff-v2.pptx --replace <doc-id> --yes
```

| 플래그 | 설명 | 기본값 |
|---|---|---|
| `--title <title>` | 새 프레젠테이션의 제목 | 확장자를 뺀 파일 이름. 표준 입력이면 `Untitled` |
| `--replace <doc-id>` | 기존 프레젠테이션의 콘텐츠를 교체합니다 | |
| `--yes` | `--replace`의 확인 메시지를 건너뜁니다 | 꺼짐 |

파일에 포함된 글꼴은 프레젠테이션에서 사용하고 글꼴이 포함을 허용하면 서버에 저장합니다. 프레젠테이션을 열 수 있는 사람은 누구나 글꼴을 다운로드할 수 있으므로, 글꼴을 사용할 권리가 있어야 합니다.

새 프레젠테이션을 만들면 `{ "id", "title", "report" }`를, 교체하면 `{ "id", "replaced": true, "report" }`를 출력합니다. `report`는 그대로 옮기지 못한 항목의 수를 셉니다.

카운터는 `groupsFlattened`, `textBoxesPreScaled`, `unknownShapes`, `unknownLayoutTypes`, `skippedImages`, `svgFallbacks`(파일에 든 저해상도 PNG로 표시한 SVG 그림), `skippedFonts`(읽을 수 없거나, 포함을 허용하지 않거나, 저장하지 못한 포함 글꼴), `paintsApproximated`(단색으로 그린 알 수 없는 채우기 패턴), `picturesApproximated`(단색으로 표시했거나, 파일에서는 바둑판식인데 늘여서 표시한 그림 채우기), `effectsApproximated`(더 단순하게 그리거나 제외한 그림자, 흐림 효과, 3차원 서식), `smartArtApproximated`(저장된 도형이 없어 텍스트 크기를 추정해 다시 배치한 SmartArt), `hiddenObjectsSkipped`(PowerPoint의 선택 창에서 숨긴 개체)이며, 차트, SmartArt, 포함된 개체, 애니메이션, 댓글, 섹션 카운터도 있습니다. 모든 카운터가 항상 나오며, 알릴 내용이 없으면 `0`입니다.

`-`를 넘기면 표준 입력에서 파일을 읽습니다. 터미널에서는 `--replace`가 덮어쓰기 전에 확인을 요청합니다. 스크립트에서는 `--yes`를 붙이지 않으면 `CONFIRMATION_REQ`로 실패합니다.

## JSON으로 프레젠테이션 교체하기 {#replace-a-deck-from-json}

```bash
wafflebase slides content <doc-id> > deck.json
# deck.json 편집
wafflebase slides set-content <doc-id> < deck.json
```

::: danger 프레젠테이션 전체를 교체합니다
`slides set-content`는 모든 슬라이드를 덮어씁니다. 병합하지 않으며 먼저 확인을 요청하지도 않습니다. `docs copy <doc-id>`로 되돌릴 사본을 만들고, `--dry-run`으로 요청을 확인하세요.
:::

## 슬라이드 추가, 이동, 삭제하기 {#add-move-and-delete-slides}

```bash
wafflebase slides layouts <doc-id>
wafflebase slides slide add <doc-id> --layout <layout-id> --index 4
wafflebase slides slide duplicate <doc-id> <slide-id>
wafflebase slides slide move <doc-id> <slide-id> 2
wafflebase slides slide delete <doc-id> <slide-id>
```

| 명령 | 하는 일 |
|---|---|
| `slides layouts <doc-id>` | 이 프레젠테이션의 슬라이드에 쓸 수 있는 레이아웃을 `id`, `name`, 자리표시자와 함께 나열합니다. |
| `slides slide add <doc-id>` | 맨 끝이나 `--index <n>` 위치에 슬라이드를 추가합니다. 레이아웃은 `--layout <layout-id>`로 고르며 기본값은 `blank`입니다. |
| `slides slide duplicate <doc-id> <slide-id>` | 슬라이드를 복사해 바로 뒤에 넣습니다. |
| `slides slide move <doc-id> <slide-id> <index>` | 슬라이드를 지정한 위치로 옮깁니다. |
| `slides slide delete <doc-id> <slide-id>` | 슬라이드를 삭제합니다. 마지막 남은 슬라이드는 삭제할 수 없습니다. |

각 명령은 슬라이드의 `id`와 `index`, 프레젠테이션의 `slideCount`를 출력합니다. 레이아웃별 모양은 [테마와 레이아웃 바꾸기](https://wafflebase.io/docs/ko/slides/themes-and-layouts.md)를 참고하세요.

## 공유하기 전에 프레젠테이션 검사하기 {#check-a-deck-before-you-share-it}

`lint`로 문제가 있어 보이는 슬라이드를 찾고, `render`로 직접 확인하세요.

1. 브라우저를 열지 않고 문제를 찾으세요.

   ```bash
   wafflebase slides lint <doc-id> --format table
   ```

2. 보고서에 나온 슬라이드를 편집기나 위의 명령으로 고치고 `lint`를 다시 실행하세요.
3. 슬라이드를 PNG 파일로 렌더링해 확인하세요.

   ```bash
   wafflebase slides render <doc-id> --out ./shots
   ```

`lint`는 해결되지 않은 문제마다 `slide`, `rule`, `severity`, `element`, `text`, `message`가 담긴 행을 하나씩 출력합니다. `render`는 편집기와 같은 렌더러로 너비가 1920픽셀인 `slide-1.png`, `slide-2.png` 등을 만듭니다.

### slides lint {#slides-lint}

```bash
wafflebase slides lint <doc-id>
wafflebase slides lint --file kickoff.pptx --rules overflow,contrast --fail-on warning
```

| 플래그 | 설명 | 기본값 |
|---|---|---|
| `--file <path>` | 문서 대신 로컬 `.pptx` 파일이나 프레젠테이션 `.json` 파일을 검사합니다 | |
| `--slide <n>` | 슬라이드 하나만 검사합니다 | 모든 슬라이드 |
| `--rules <list>` | 쉼표로 구분한 규칙: `overflow`, `out-of-bounds`, `overlap`, `contrast`, `min-font`, `edge-margin` | 모든 규칙 |
| `--allowlist <file>` | 일부러 허용한 문제의 JSON 배열: `[{ "rule", "slideId", "elementId" 또는 "text", "reason" }]`. 항목마다 이유가 필요합니다. | |
| `--fail-on <severity>` | `error`, `warning`, `info` 중 지정한 심각도 이상의 문제가 있으면 코드 `1`로 종료합니다. `never`는 항상 `0`으로 종료합니다. | `never` |

검사 결과는 조언입니다. 일부러 규칙을 어기는 슬라이드도 있습니다. 이런 문제는 규칙을 끄지 말고 허용 목록에 기록하세요.

### slides layout-report {#slides-layout-report}

```bash
wafflebase slides layout-report <doc-id> --slide 3 --format table
```

렌더링하지 않고, 배치된 요소마다 한 행을 출력합니다. 행에는 `slide`, `element`, `type`, 상자의 위치와 크기(`x`, `y`, `w`, `h`), 슬라이드 안에 보이는 비율인 `visible`, `autofit`, `lines`, `textHeight`, `boxHeight`, `shrink`, `overflows`가 들어 있습니다. `lint`처럼 `--file`과 `--slide`를 받습니다.

### slides render {#slides-render}

| 플래그 | 설명 | 기본값 |
|---|---|---|
| `--out <dir>` | PNG 파일을 저장할 폴더. 필수입니다. | |
| `--slide <n>` | 슬라이드 하나만 렌더링합니다 | 모든 슬라이드 |
| `--frontend <url>` | 웹 앱 URL | `--server`로 알아낸 주소 또는 `WAFFLEBASE_FRONTEND_URL` |
| `--force` | 이미 있는 PNG 파일을 덮어씁니다 | 꺼짐 |

`render`에는 `wafflebase login`으로 만든 브라우저 세션이 필요합니다. API 키로는 브라우저에 로그인할 수 없습니다. Playwright와 Chromium도 필요하지만 CLI가 설치해 주지는 않습니다. `render`를 실행할 폴더에 설치하세요.

```bash
npm install playwright
npx playwright install chromium
```

`--frontend`가 없으면 `localhost`의 API 서버는 `http://localhost:5173`에 대응하고, `api.`로 시작하는 호스트는 `api.`를 뺀 호스트에 대응합니다. 예를 들어 `https://api.example.com`은 `https://example.com`이 됩니다. 그 밖의 서버라면 `--frontend https://office.example.com`처럼 직접 지정하세요. CLI는 세션을 `https` 주소나 사용자의 컴퓨터로만 보냅니다.

## 보드 {#boards}

보드는 웹 앱에서 만드세요. CLI로는 만들 수 없습니다. 다음 명령은 기존 보드를 읽고 바꿉니다. 좌표 단위는 캔버스 픽셀입니다.

```bash
wafflebase board elements <doc-id> --kind sticky
wafflebase board add-stickies <doc-id> --text "Faster onboarding" --text "Dark mode" --color yellow
wafflebase board add-section <doc-id> --title "Ideas" --ids <id1>,<id2> --grid
wafflebase board move <doc-id> --data '[{"id": "<id1>", "x": 400, "y": 200}]'
wafflebase board add-text <doc-id> --text "Top theme: onboarding" --near <section-id> --bold
```

### board elements {#board-elements}

요소마다 `id`, `kind`, 일반 텍스트인 `text`, `color`, `frame`, 요소를 담은 가장 안쪽 섹션인 `section`, `stamps`, 끝난 투표의 `votes`, `author`를 나열합니다. `--kind`에 `sticky`, `section`, `shape`, `freeform`, `text`, `connector`, `image`, `group` 중 하나를 지정하면 그 종류만 나열합니다.

### board add-stickies {#board-add-stickies}

빈 공간에 스티커 메모를 격자로 배치해 추가합니다. `--text`마다 하나씩, 또는 `--file`의 줄마다 하나씩 만듭니다. 새 `ids`를 입력 순서대로 출력합니다.

| 플래그 | 설명 | 기본값 |
|---|---|---|
| `--text <text>` | 스티커 메모의 텍스트. 여러 개를 추가하려면 반복해서 쓰세요. | |
| `--file <path>` | 파일에서 한 줄에 하나씩 텍스트를 읽습니다. `-`를 넘기면 표준 입력을 읽습니다. | |
| `--color <color>` | `yellow`, `green`, `blue`, `pink`, `orange`, `purple` 또는 `#RRGGBB` | |
| `--near <element-id>` | 이 요소 옆에 격자를 배치합니다 | 보드 콘텐츠 옆 |
| `--columns <n>` | 격자의 열 수 | 정사각형에 가깝게 |

### board add-section {#board-add-section}

제목이 있는 섹션을 추가합니다. 섹션의 `id`, `frame`, `members`와, 격자로 배치하면서 옮긴 요소의 ID인 `moved`를 출력합니다.

| 플래그 | 설명 |
|---|---|
| `--title <title>` | 섹션 제목 |
| `--ids <ids>` | 섹션으로 감쌀 요소의 ID. 쉼표로 구분합니다 |
| `--grid` | `--ids`의 요소를 먼저 빈 공간에 격자로 배치한 다음 감쌉니다 |
| `--at <x,y>` | 왼쪽 위 모서리. `--grid`와 함께 쓰거나 빈 섹션에 씁니다 |
| `--columns <n>` | 격자의 열 수. `--grid`와 함께 씁니다 |
| `--frame <x,y,w,h>` | 요소를 감싸는 대신 섹션의 위치와 크기를 직접 지정합니다 |
| `--color <color>` | `gray`, `yellow`, `green`, `blue`, `pink`, `purple` 중 하나 |

### board move {#board-move}

`{ "id", "x", "y", "w"?, "h"? }`의 JSON 배열에 따라 요소를 옮기거나 크기를 바꿉니다. 배열은 `--data`, `--file`, 표준 입력에서 읽습니다. 섹션을 옮기면 안에 있는 요소도 함께 움직이고, 옮긴 요소에 붙은 연결선도 따라갑니다. `moved`와 `carried`를 출력합니다. 잠긴 섹션이나 그 안의 요소를 옮기면 `409`로 실패합니다.

### board add-text {#board-add-text}

제목이나 요약에 쓸 텍스트 상자를 추가합니다. 줄바꿈마다 새 단락이 시작됩니다. 텍스트 상자의 `id`와 `frame`을 출력합니다.

| 플래그 | 설명 | 기본값 |
|---|---|---|
| `--text <text>` 또는 `--file <path>` | 텍스트 또는 텍스트가 담긴 파일(표준 입력은 `-`) | |
| `--near <element-id>` | 이 요소 옆에 배치합니다 | 보드 콘텐츠 옆 |
| `--side <side>` | `--near` 요소를 기준으로 한 방향: `right`, `left`, `below`, `above` | `right` |
| `--x <x>`, `--y <y>` | 요소 옆 대신 지정할 왼쪽 위 모서리 | |
| `--width <w>` | 상자 너비 | `400` |
| `--font-size <n>` | 글꼴 크기 | `18` |
| `--bold` | 굵은 텍스트 | 꺼짐 |

### 보드 전체 읽거나 교체하기 {#read-or-replace-a-whole-board}

`board content <doc-id>`는 보드를 JSON으로 출력합니다. `board set-content <doc-id>`는 그 JSON을 `--data`나 표준 입력에서 읽어, 확인을 요청하지 않고 보드의 모든 내용을 교체합니다. 편집할 때는 위의 명령을 우선 사용하세요.

## 관련 문서 {#related}

- [자동화와 에이전트](https://wafflebase.io/docs/ko/developers/cli/automation.md): 에이전트로 보드의 스티커 메모를 주제별로 묶습니다
- [문서와 노트](https://wafflebase.io/docs/ko/developers/cli/documents.md): 프레젠테이션과 보드를 복사하고, 옮기고, 삭제합니다
- [파일과 이미지](https://wafflebase.io/docs/ko/developers/cli/files-and-images.md#workspace-images): 프레젠테이션에 쓸 이미지를 업로드합니다
- [보드 API](https://wafflebase.io/docs/ko/developers/api/board.md): 보드 명령이 사용하는 HTTP 엔드포인트를 알아봅니다
- [프레젠테이션](https://wafflebase.io/docs/ko/slides/index.md)과 [보드](https://wafflebase.io/docs/ko/board/index.md): 편집기에서 작업하는 방법을 알아봅니다
