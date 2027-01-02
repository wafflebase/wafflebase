# 파일과 이미지

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

`files`와 `images` 명령의 참조 문서입니다.

두 네임스페이스는 서로 다른 대상을 저장합니다.

- `files`는 파일을 워크스페이스 목록의 문서로 저장합니다. PDF와 이미지는 뷰어에서 열리고, 다른 파일은 다운로드할 수 있습니다. [파일 업로드하기](https://wafflebase.io/docs/ko/files/upload.md)를 참고하세요.
- `images`는 스프레드시트, 프레젠테이션, 보드, 문서에 표시할 그림을 저장합니다. 문서 목록에는 나타나지 않습니다.

모든 쓰기 명령에는 `--dry-run`을 붙일 수 있습니다.

## 파일 업로드하기 {#upload-a-file}

```bash
wafflebase files upload report.pdf
wafflebase files upload backup.zip --title "Q3 backup" --folder <folder-id>
```

| 플래그 | 설명 | 기본값 |
|---|---|---|
| `--title <title>` | 문서 제목 | 확장자를 포함한 파일 이름 |
| `--folder <id>` | 업로드할 폴더 | 워크스페이스 최상위 |

파일은 원본 그대로 저장됩니다. 확장자가 문서 유형을 정합니다.

| 확장자 | 유형 | 여는 방법 |
|---|---|---|
| `.pdf` | `pdf` | PDF 뷰어 |
| `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp` | `image` | 이미지 뷰어 |
| 그 외 | `file` | 다운로드만 가능 |

파일은 최대 100MB, 이미지는 최대 25MB까지 올릴 수 있습니다. CLI는 업로드하기 전에 크기를 확인합니다. `files upload`에는 실제 파일 경로가 필요하며 표준 입력은 읽지 않습니다(`STDIN_UNSUPPORTED`).

`.docx`, `.pptx`, `.md`, `.markdown`, `.csv`, `.xlsx` 파일을 업로드하면 원본을 그대로 저장하고 안내를 출력합니다. 편집할 수 있는 문서로 만들려면 업로드하지 말고 [`docs import`](https://wafflebase.io/docs/ko/developers/cli/documents.md#import-a-word-or-hangul-file), [`slides import`](https://wafflebase.io/docs/ko/developers/cli/slides-and-board.md#import-a-powerpoint-file), [`notes import`](https://wafflebase.io/docs/ko/developers/cli/documents.md#import-a-markdown-file)로 가져오세요. CSV는 [`sheets import`](https://wafflebase.io/docs/ko/developers/cli/sheets.md#import-and-export-csv-or-json)로 가져옵니다. CLI는 `.xlsx` 파일을 스프레드시트로 변환할 수 없으므로 웹 앱에서 가져오세요([파일 가져오고 내보내기](https://wafflebase.io/docs/ko/files/import-export.md) 참고).

## 파일 다운로드하기 {#download-a-file}

```bash
wafflebase files download <doc-id>
wafflebase files download <doc-id> ./q3-backup.zip --force
wafflebase files download <doc-id> - > report.pdf
```

출력 경로를 지정하지 않으면 파일의 원래 이름으로 저장합니다. `-`를 넘기면 표준 출력으로 내보냅니다. `--force`를 붙이면 이미 있는 파일을 덮어씁니다.

## 저장된 파일 관리하기 {#manage-stored-files}

```bash
wafflebase files list --type pdf --format table
wafflebase files get <doc-id>
wafflebase files rename <doc-id> "Q3 board report.pdf"
wafflebase files delete <doc-id>
```

| 명령 | 하는 일 |
|---|---|
| `files list` | PDF, 이미지, 파일 문서를 나열합니다. `--type`에 `file`, `pdf`, `image` 중 하나를 지정하면 그 유형만 나열합니다. |
| `files get <doc-id>` | 문서의 메타데이터를 출력합니다. |
| `files rename <doc-id> <title>` | 문서 이름을 바꿉니다. 파일을 구분할 수 있도록 제목에 확장자를 남기세요. |
| `files delete <doc-id>` | 문서를 휴지통으로 옮깁니다. [문서 삭제하고 복원하기](https://wafflebase.io/docs/ko/collaborate/trash.md)를 참고하세요. |

## 워크스페이스 이미지 {#workspace-images}

이미지는 문서가 아니라 워크스페이스 단위로 저장되므로, 이 명령은 문서 ID 대신 이미지 ID를 받습니다.

```bash
wafflebase images upload logo.png
wafflebase images get <image-id> ./logo.png
wafflebase images get <image-id> - > logo.png
wafflebase images delete <image-id>
```

| 명령 | 하는 일 |
|---|---|
| `images upload <file>` | 최대 10MB의 PNG, JPEG, GIF, WebP 이미지를 업로드합니다. 이미지 문서의 한도인 25MB보다 작습니다. 이미지의 `id`와 `url`을 출력합니다. |
| `images get <image-id> [out]` | 이미지를 다운로드합니다. 출력 경로를 지정하지 않으면 이미지 ID가 파일 이름이 됩니다. `--force`를 붙이면 덮어씁니다. |
| `images delete <image-id>` | 이미지를 영구 삭제합니다. 이 이미지를 표시하던 문서에서는 더 이상 불러올 수 없습니다. |

`images upload`는 업로드하기 전에 형식과 크기를 확인하며 표준 입력은 읽지 않습니다.

## 스프레드시트에 이미지 넣기 {#put-an-image-on-a-sheet}

1. 이미지를 업로드하고 `url`을 기록하세요.

   ```bash
   wafflebase images upload chart-logo.png
   ```

   출력은 `{ "id": "3f2a…", "url": "/api/v1/workspaces/<workspace-id>/images/3f2a…" }`와 같은 형태입니다.
2. 탭에 이미 있는 이미지를 유지할 수 있도록 먼저 읽으세요.

   ```bash
   wafflebase sheets images get <doc-id> > images.json
   ```

3. `images.json`의 `images` 배열에 항목을 추가하고 `src`에 `url` 값을 넣으세요.

   ```json
   {
     "images": [
       {
         "id": "logo",
         "src": "/api/v1/workspaces/<workspace-id>/images/3f2a…",
         "anchor": "E2",
         "offsetX": 0,
         "offsetY": 0,
         "width": 160,
         "height": 48,
         "alt": "Company logo"
       }
     ]
   }
   ```

4. 목록을 다시 쓰세요.

   ```bash
   wafflebase sheets images set <doc-id> < images.json
   ```

이미지의 왼쪽 위 모서리가 **E2** 셀에 맞춰 표시됩니다. `sheets images set`은 탭의 모든 이미지를 교체하므로 파일에 없는 이미지는 제거합니다. 각 이미지의 `id`는 고유해야 합니다.

## 관련 문서 {#related}

- [스프레드시트](https://wafflebase.io/docs/ko/developers/cli/sheets.md): 탭에 쓸 수 있는 다른 `get`, `set` 명령을 알아봅니다
- [문서와 노트](https://wafflebase.io/docs/ko/developers/cli/documents.md): 저장된 파일을 옮기거나 복사합니다
- [파일 업로드하기](https://wafflebase.io/docs/ko/files/upload.md): 브라우저에서 업로드합니다
- [PDF 읽고 댓글 달기](https://wafflebase.io/docs/ko/files/pdfs.md): PDF를 보고 댓글을 답니다
