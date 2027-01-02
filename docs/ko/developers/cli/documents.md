# 문서와 노트

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

`docs`, `notes`, `folders`, `comments`, `templates` 명령의 참조 문서입니다.

표기 규칙: `<doc-id>`는 `wafflebase docs list`에서 확인한 문서 ID입니다. `--format`을 지정하지 않으면 모든 명령이 JSON을 출력합니다. 모든 쓰기 명령에는 요청을 보내지 않고 출력만 하는 `--dry-run`을 붙일 수 있습니다. 명령의 정확한 매개변수와 출력은 `wafflebase schema <command>`로 확인하세요. 예: `wafflebase schema docs.import`.

## 모든 유형의 문서 관리하기 {#manage-any-document}

다음 `docs` 명령은 스프레드시트, 문서, 프레젠테이션, 노트, 보드, 설문, PDF, 이미지, 파일 등 모든 문서 유형에서 작동합니다.

```bash
wafflebase docs list --format table
wafflebase docs create "Q3 budget"
wafflebase docs create "Launch plan" --type doc
wafflebase docs get <doc-id>
wafflebase docs rename <doc-id> "Q3 budget (final)"
wafflebase docs copy <doc-id>
wafflebase docs move <doc-id> <folder-id>
wafflebase docs delete <doc-id>
```

| 명령 | 하는 일 |
|---|---|
| `docs list` | 워크스페이스의 모든 문서를 나열합니다. `--type doc`이나 `--type sheet`를 붙이면 해당 유형만 나열합니다. |
| `docs create <title>` | 스프레드시트를 만듭니다. `--type doc`을 붙이면 문서(doc)를 만듭니다. |
| `docs get <doc-id>` | 문서의 메타데이터를 출력합니다. |
| `docs rename <doc-id> <title>` | 문서 이름을 바꿉니다. 워크스페이스 멤버라면 누구나 바꿀 수 있습니다. |
| `docs copy <doc-id>` | 같은 폴더에 `<title> (copy)`라는 이름의 사본을 만듭니다. 이미 있는 이름이면 사본에 번호가 붙습니다. 댓글, 공유 링크, 버전 기록은 복사하지 않습니다. 멤버라면 누구나 복사할 수 있습니다. |
| `docs move <doc-id> [folder-id]` | 문서를 폴더에 넣습니다. 폴더를 생략하면 워크스페이스 최상위로 옮깁니다. 관리 권한이 필요합니다. 워크스페이스 소유자나 문서 작성자에게 이 권한이 있습니다. |
| `docs delete <doc-id>` | 문서를 휴지통으로 옮깁니다. |

프레젠테이션, 노트, 설문을 만들려면 [`slides create`](https://wafflebase.io/docs/ko/developers/cli/slides-and-board.md#manage-decks), [`notes create`](#notes), [`forms create`](https://wafflebase.io/docs/ko/developers/cli/forms.md#create-a-form)를 사용하세요. CLI로는 보드를 만들 수 없습니다. 웹 앱에서 보드를 만든 다음 [`board` 명령](https://wafflebase.io/docs/ko/developers/cli/slides-and-board.md#boards)으로 편집하세요.

CLI의 모든 `delete` 명령(`docs`, `slides`, `notes`, `files`)은 문서를 휴지통으로 옮깁니다. 복원하거나 영구 삭제하려면 웹 앱을 사용하세요. [문서 삭제하고 복원하기](https://wafflebase.io/docs/ko/collaborate/trash.md)를 참고하세요.

## 문서 읽기 {#read-a-doc}

`docs content`는 문서(doc)를 JSON, Markdown, 일반 텍스트로 출력합니다.

```bash
wafflebase docs content <doc-id> --format md
wafflebase docs content <doc-id> --format md --pages 1-3,5 --out summary.md
```

| 플래그 | 설명 | 기본값 |
|---|---|---|
| `--format <fmt>` | `json`, `md`, `text` 중 하나 | `json` |
| `--pages <range>` | 포함할 페이지. 1부터 셉니다. 예: `1-3,5`. 마지막 페이지를 넘는 번호는 경고를 출력하고 건너뜁니다. | 모든 페이지 |
| `--include-header-footer` | `md`와 `text`에 머리글과 바닥글을 포함합니다. JSON에는 항상 포함됩니다. | 꺼짐 |
| `--inline-images` | Markdown에 `data:` 이미지 URL을 그대로 남깁니다 | 꺼짐 |
| `--out <file>` | 파일에 씁니다. `-`를 넘기면 표준 출력에 씁니다. | 표준 출력 |
| `--force` | 이미 있는 `--out` 파일을 덮어씁니다 | 꺼짐 |

스프레드시트에 `docs content`를 쓰면 `TYPE_MISMATCH`로 실패합니다. 스프레드시트는 [`sheets cells get`](https://wafflebase.io/docs/ko/developers/cli/sheets.md#read-and-write-cells)으로 읽으세요.

## 문서를 PDF, Word, 한글 파일로 내보내기 {#export-a-doc-to-pdf-word-or-hangul}

```bash
wafflebase docs export <doc-id> proposal.pdf
wafflebase docs export <doc-id> proposal.pdf --pages 1-3
wafflebase docs export <doc-id> proposal.docx
wafflebase docs export <doc-id> proposal.hwpx
wafflebase docs export <doc-id> - --format pdf > proposal.pdf
```

파일 확장자 `.pdf`, `.docx`, `.hwpx`가 형식을 정합니다. 표준 출력으로 내보내려면 `-`와 함께 `--format pdf`, `--format docx`, `--format hwpx` 중 하나를 지정하세요.

| 플래그 | 설명 | 기본값 |
|---|---|---|
| `--pages <range>` | 내보낼 페이지. PDF에만 적용됩니다. `.docx`나 `.hwpx`로 내보낼 때는 경고를 출력하고 무시합니다. | 모든 페이지 |
| `--include-header-footer` | 머리글과 바닥글을 포함합니다. 항상 켜져 있으며 이 플래그로 끌 수 없습니다. | 켜짐 |
| `--force` | 이미 있는 파일을 덮어씁니다 | 꺼짐 |

CLI는 문서에 삽입된 이미지를 가져옵니다. 가져올 수 없는 이미지는 표준 오류로 알리고 제외하며, 나머지 문서는 그대로 내보냅니다. 한국어 텍스트가 있는 문서를 PDF로 내보낼 때는 `cdn.jsdelivr.net`에서 Noto KR 글꼴도 다운로드하므로 이 호스트에 접속할 수 있어야 합니다.

## Word 또는 한글 파일 가져오기 {#import-a-word-or-hangul-file}

```bash
wafflebase docs import draft.docx --title "Final draft"
wafflebase docs import report.hwp
cat draft.docx | wafflebase docs import -
wafflebase docs import revision.docx --replace <doc-id> --yes
```

| 플래그 | 설명 | 기본값 |
|---|---|---|
| `--title <title>` | 새 문서의 제목 | 확장자를 뺀 파일 이름. 표준 입력이면 `Untitled` |
| `--replace <doc-id>` | 새 문서를 만들지 않고 기존 문서의 콘텐츠를 교체합니다 | |
| `--yes` | `--replace`의 확인 메시지를 건너뜁니다 | 꺼짐 |

새 문서를 만들면 `{ "id", "title" }`을, 교체하면 `{ "id", "replaced": true }`를 출력합니다. `-`를 넘기면 표준 입력에서 파일을 읽습니다. 터미널에서는 `--replace`가 덮어쓰기 전에 확인을 요청합니다. 스크립트에서는 `--yes`를 붙이지 않으면 `CONFIRMATION_REQ`로 실패합니다. `--dry-run`은 확인을 요청하지 않습니다.

이 명령은 한글 `.hwp`와 `.hwpx` 파일도 받으며, 파일 내용을 보고 가져오기 방식을 고릅니다. 한글 파일을 가져오면 출력에 `format`(`hwpx`, `hwp5`, `hwp3`)과 `notices`가 추가됩니다. `notices`는 변환하지 못한 콘텐츠를 나타내는 `{ "kind", "count" }` 목록입니다. `--quiet`를 붙이지 않으면 같은 개수를 표준 오류에도 출력합니다. 암호가 걸린 파일은 `ENCRYPTED_HWP`로, 읽을 수 없는 파일은 `INVALID_HWP`로 실패합니다. 명령줄에서는 TIFF 이미지와, 압축되었거나 1,600만 픽셀을 넘는 BMP 이미지가 빠집니다.

Word 파일을 가져올 때는 편집기가 표시할 수 없는 형식의 이미지가 빠진 경우에만 같은 두 필드가 추가되고 `format`은 `docx`가 됩니다. 명령줄에서 빠지는 형식은 WMF, EMF, TIFF와 위와 같은 BMP입니다. 가져올 때 무엇을 유지하는지는 [한글 문서](https://wafflebase.io/docs/ko/files/import-export.md#hangul-documents)를 참고하세요.

## JSON으로 문서 콘텐츠 교체하기 {#replace-a-doc-s-content-from-json}

`docs set-content`는 `docs content` 출력과 같은 구조의 JSON을 `--data`나 표준 입력에서 읽어 문서에 씁니다.

```bash
wafflebase docs content <doc-id> > doc.json
# doc.json 편집
wafflebase docs set-content <doc-id> < doc.json
```

::: danger 문서 전체를 교체합니다
`set-content`는 문서의 모든 내용을 덮어씁니다. 병합하지 않으며 먼저 확인을 요청하지도 않습니다. `docs copy`나 `docs content`로 사본을 저장하고, `--dry-run`으로 요청을 확인하세요.
:::

서버는 문서 유형을 보고 형식을 정합니다. 맞지 않는 페이로드는 `400`으로, 스프레드시트는 `409 TYPE_MISMATCH`로 실패합니다.

## 노트 {#notes}

노트의 콘텐츠는 Markdown 문자열 하나입니다. `notes` 명령은 `docs` 명령과 구성이 같습니다.

```bash
wafflebase notes list
wafflebase notes create "Standup log"
wafflebase notes get <doc-id>
wafflebase notes rename <doc-id> "Standup log 2026"
wafflebase notes delete <doc-id>
```

### 노트 읽고 내보내기 {#read-and-export-a-note}

```bash
wafflebase notes content <doc-id> --format md
wafflebase notes export <doc-id> standup.md
wafflebase notes export <doc-id> - | less
```

| 명령 | 플래그 | 설명 | 기본값 |
|---|---|---|---|
| `notes content` | `--format <fmt>` | `json`은 `{ "content": "…" }`를, `md`와 `text`는 Markdown을 그대로 출력합니다 | `json` |
| `notes content` | `--out <file>`, `--force` | 파일에 쓰기, 덮어쓰기 | 표준 출력 |
| `notes export` | `--format md` | 파일 이름이 `.md`나 `.markdown`으로 끝나지 않을 때만 필요합니다 | 확장자에 따름 |
| `notes export` | `--force` | 이미 있는 파일을 덮어씁니다 | 꺼짐 |

### Markdown 파일 가져오기 {#import-a-markdown-file}

```bash
wafflebase notes import standup.md
cat standup.md | wafflebase notes import - --title "Standup log"
wafflebase notes import standup.md --replace <doc-id> --yes
```

`--title`, `--replace`, `--yes`는 [`docs import`](#import-a-word-or-hangul-file)에서와 똑같이 작동합니다.

### JSON으로 노트 교체하기 {#replace-a-note-from-json}

```bash
wafflebase notes set-content <doc-id> --data '{"content": "# Standup\n\n- Shipped the release\n"}'
```

페이로드는 Markdown 원문이 아니라 `{ "content": "…" }`입니다. `.md` 파일을 기존 노트에 넣으려면 `notes import --replace`를 사용하세요. `docs set-content`와 마찬가지로 노트 전체를 덮어씁니다.

## 폴더 {#folders}

폴더는 문서를 정리하는 용도입니다. 폴더에 넣어도 문서를 열 수 있는 사람은 바뀌지 않습니다.

```bash
wafflebase folders list
wafflebase folders create "Reports"
wafflebase folders create "2026" --parent <folder-id>
wafflebase folders rename <folder-id> "Quarterly reports"
wafflebase folders move <folder-id> <parent-folder-id>
wafflebase folders delete <folder-id>
```

| 명령 | 하는 일 |
|---|---|
| `folders list` | 모든 폴더를 계층 없이 한 목록으로 나열합니다. 폴더 계층은 각 폴더의 `parentId`로 알 수 있습니다. |
| `folders create <name>` | 최상위에 폴더를 만듭니다. `--parent <folder-id>`를 붙이면 그 폴더 안에 만듭니다. |
| `folders rename <folder-id> <name>` | 폴더 이름을 바꿉니다. 멤버라면 누구나 바꿀 수 있습니다. |
| `folders move <folder-id> [parent-folder-id]` | 폴더를 옮깁니다. 상위 폴더를 생략하면 최상위로 옮깁니다. 폴더를 자기 자신 안으로 옮길 수는 없습니다. |
| `folders delete <folder-id>` | 폴더와 하위 폴더를 삭제합니다. 안에 있던 문서는 삭제하지 않고 워크스페이스 최상위로 옮깁니다. |

폴더를 옮기거나 삭제하려면 관리 권한이 필요합니다. 워크스페이스 소유자나 폴더를 만든 사람에게 이 권한이 있습니다. 문서를 폴더에 넣으려면 [`docs move`](#manage-any-document)를, 파일을 폴더에 바로 업로드하려면 [`files upload --folder`](https://wafflebase.io/docs/ko/developers/cli/files-and-images.md#upload-a-file)를 사용하세요.

## 댓글 {#comments}

```bash
wafflebase comments list <doc-id>
wafflebase comments add <doc-id> "Is this total right?" --ref B12 --tab tab-1
wafflebase comments add <doc-id> "Shorten this title" --slide-id <slide-id> --element <element-id>
wafflebase comments add <doc-id> "Check this chart" --page 0 --rect 0.1,0.2,0.5,0.3
wafflebase comments reply <doc-id> <thread-id> "Fixed, thanks"
wafflebase comments resolve <doc-id> <thread-id>
wafflebase comments unresolve <doc-id> <thread-id>
wafflebase comments delete-comment <doc-id> <thread-id> <comment-id>
wafflebase comments delete <doc-id> <thread-id>
```

`comments add`에는 문서 유형에 맞는 위치를 지정해야 합니다.

| 문서 | 플래그 | 설명 |
|---|---|---|
| 스프레드시트 | `--ref <a1>`, `--tab <tab-id>` | 댓글을 달 셀. `--tab`의 기본값은 `tab-1`입니다. |
| 프레젠테이션 | `--slide-id <id>`, `--element <id>`, `--at <x,y>` | 댓글을 달 슬라이드. 슬라이드의 개체를 따라다니게 하려면 `--element`를, 슬라이드 픽셀 단위의 한 지점에 달려면 `--at`을 추가하세요. |
| PDF | `--page <n>`, `--rect <x,y,w,h>` | `0`부터 시작하는 페이지 번호와, 페이지를 기준으로 `0`에서 `1` 사이의 값으로 나타낸 사각형 |

댓글은 스프레드시트, 문서, 프레젠테이션, PDF에서 작동하며, 다른 문서 유형에서는 `400`으로 실패합니다. 텍스트 선택은 편집기에서만 할 수 있으므로 CLI로는 문서(doc)에 새 스레드를 열 수 없습니다. 문서에 이미 있는 스레드는 CLI로 나열하고, 답글을 달고, 해결하고, 삭제할 수 있습니다.

스레드의 첫 댓글에 `delete-comment`를 쓰면 스레드 전체를 삭제합니다. 편집기에서 스레드가 어떻게 보이는지는 [댓글 달고 멘션하기](https://wafflebase.io/docs/ko/collaborate/comments.md)를 참고하세요.

## 템플릿 {#templates}

```bash
wafflebase templates list
wafflebase templates list --scope public --type slides --sort popular
wafflebase templates publish <doc-id> --category work/meeting --tag weekly --visibility workspace
wafflebase templates use <template-id>
```

`templates publish`와 `templates use`에는 `wafflebase login`으로 만든 브라우저 세션이 필요하며 API 키는 받지 않습니다. `templates list --scope public`은 로그인하지 않아도 작동합니다.

| 명령 | 플래그 | 설명 | 기본값 |
|---|---|---|---|
| `templates list` | `--scope <scope>` | `workspace`(현재 워크스페이스) 또는 `public` | `workspace` |
| | `--type <type>` | `sheet`, `doc`, `slides`, `note`, `board` 중 하나 | 전체 |
| | `--category <category>`, `--tag <tag>` | 카테고리 하나 또는 태그 하나로 필터링합니다. `work` 같은 상위 카테고리는 하위 카테고리(`work/meeting` 등)도 포함합니다 | |
| | `--query <text>` | 제목, 설명, 태그에서 검색합니다 | |
| | `--sort <sort>` | `popular` 또는 `recent` | |
| | `--limit <n>`, `--cursor <id>` | 1~50 사이의 페이지 크기와 이전 페이지의 `nextCursor` | 24 |
| `templates publish <doc-id>` | `--title`, `--description` | 템플릿의 제목과 설명 | 문서 제목 |
| | `--category <category>` | 카테고리 슬러그. 상위 카테고리(`work`, `finance`, `education`, `marketing`, `sales`, `people`, `operations`, `personal`, `design`, `other`) 또는 `work/meeting`, `finance/budget` 같은 `top/leaf` 형식 | |
| | `--tag <tag>` | 태그를 추가합니다. 여러 개면 반복해서 쓰며 최대 10개입니다. 태그는 소문자로 저장됩니다. | |
| | `--visibility <visibility>` | `unlisted`(템플릿 ID를 아는 모든 사용자) 또는 `workspace` | |
| `templates use <template-id>` | `--into <workspace>` | 새 문서를 만들 워크스페이스의 ID나 슬러그 | 현재 워크스페이스 |

다시 게시하면 템플릿 정보를 업데이트하며, 생략한 옵션은 기존 값을 유지합니다. 게시하려면 문서의 관리 권한이 필요합니다. 공개 갤러리에 올리려면 검토를 거쳐야 하며, 검토는 웹 앱에서 요청합니다. [템플릿 사용하고 게시하기](https://wafflebase.io/docs/ko/collaborate/templates.md)를 참고하세요.

## 관련 문서 {#related}

- [설치하고 로그인하기](https://wafflebase.io/docs/ko/developers/cli/index.md): 로그인, 프로필, 전역 옵션을 알아봅니다
- [스프레드시트](https://wafflebase.io/docs/ko/developers/cli/sheets.md): 새 스프레드시트에 셀을 씁니다
- [파일과 이미지](https://wafflebase.io/docs/ko/developers/cli/files-and-images.md): PDF나 다른 파일을 저장합니다
- [자동화와 에이전트](https://wafflebase.io/docs/ko/developers/cli/automation.md): 이 명령을 스크립트에서 안전하게 실행합니다
- [문서 콘텐츠 API](https://wafflebase.io/docs/ko/developers/api/content.md): `content`와 `set-content`가 사용하는 HTTP 호출을 알아봅니다
