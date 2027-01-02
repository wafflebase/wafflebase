# 문서와 폴더

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

문서 목록 조회, 검색, 만들기, 이름 바꾸기, 복사, 폴더로 정리, 휴지통으로 이동, 복원과 템플릿으로 문서 만들기, 버전 저장과 복원, 폴더 관리, 파일과 이미지 업로드에 사용하는 엔드포인트입니다.

경로는 `$WFB_API/workspaces/$WS`를 기준으로 합니다. 인증, 권한 범위, 오류 형식은 [REST API 개요](https://wafflebase.io/docs/ko/developers/api/index.md)를 참고하세요. CLI에서는 [`wafflebase docs`](https://wafflebase.io/docs/ko/developers/cli/documents.md#manage-any-document)와 [`wafflebase folders`](https://wafflebase.io/docs/ko/developers/cli/documents.md#folders)로 같은 작업을 할 수 있습니다.

## 작업별 권한 {#who-can-do-what}

워크스페이스 멤버는 누구나 문서 목록을 조회하고, 문서를 읽고, 만들고, 이름을 바꾸고, 복사할 수 있으며, 폴더를 만들고 이름을 바꿀 수 있습니다. 문서나 폴더를 *관리*하려면 추가 권한이 필요합니다.

| 작업 | 할 수 있는 사람 |
|---|---|
| 문서를 다른 폴더로 이동, 휴지통으로 이동, 복원, 영구 삭제 | 워크스페이스 소유자 또는 문서를 만든 멤버 |
| 폴더 이동 또는 삭제 | 워크스페이스 소유자 또는 폴더를 만든 멤버 |

API 키의 역할은 키를 만든 사람과 같습니다. 그 외의 사람에게는 `403`이 반환됩니다. 예: `Only the workspace owner or document owner can delete this document`

## 문서 {#documents}

문서 행은 다음과 같은 형식입니다.

```json
{
  "id": "4b1f0c7e-2d9a-4c1e-9f5b-8a6d3e2c1b0a",
  "title": "Q1 Sales",
  "type": "sheet",
  "fileId": null,
  "fileSize": null,
  "mimeType": null,
  "authorID": 12,
  "workspaceId": "a8e2...",
  "folderId": null,
  "deletedAt": null,
  "createdAt": "2026-11-02T09:14:03.120Z",
  "updatedAt": "2026-11-02T09:20:45.000Z"
}
```

`type`에 따라 문서를 여는 편집기가 정해집니다.

| `type` | 문서 |
|---|---|
| `sheet` | 스프레드시트 |
| `doc` | 텍스트 문서 |
| `slides` | 프레젠테이션 |
| `note` | Markdown 노트 |
| `board` | 보드 |
| `form` | 설문 |
| `pdf` | 업로드한 PDF |
| `image` | 업로드한 PNG, JPEG, GIF, WebP 이미지 |
| `file` | 그 밖의 업로드한 파일 |

워크스페이스 루트에 있는 문서는 `folderId`가 `null`입니다. 문서가 휴지통에 있는 동안에는 `deletedAt`에 값이 있습니다.

### 문서 목록 조회 {#list-documents}

`GET /documents`

모든 폴더를 포함해 워크스페이스의 모든 문서를 최근에 수정한 순서대로 문서 행 배열로 반환합니다. 휴지통에 있는 문서는 제외됩니다.

각 문서를 누가 편집 중인지 보려면 `?include=editors`를 추가하세요. 그러면 누군가 편집기에서 열어 둔 문서에는 `{ username, photo?, email? }`의 배열인 `editors`도 포함됩니다. 특히 큰 워크스페이스에서는 요청이 느려지므로 필요할 때만 사용하세요. 편집자가 있을 수 있는 문서 중 최근에 수정한 50개만 확인합니다. 이미지와 파일 문서에는 편집자가 없으므로 50개에 포함되지 않습니다. 50개를 넘는 문서에는 `editors`가 포함되지 않습니다.

```bash
curl -s -H "Authorization: Bearer $WFB_KEY" "$WFB_API/workspaces/$WS/documents"
```

제목으로 문서를 찾거나 목록을 좁히려면 다음 쿼리 매개변수를 추가하세요.

| 매개변수 | 설명 |
|---|---|
| `q` | 제목 검색어. 최대 200자이며 대소문자를 구분하지 않습니다. 결과는 제목이 정확히 일치하는 문서, `q`로 시작하는 문서, `q`를 포함하는 문서 순으로 정렬됩니다 |
| `type` | 쉼표로 구분한 [유형](#documents) 목록. 예: `doc,note`. `q`가 없어도 사용할 수 있습니다. 알 수 없는 유형은 `400`입니다 |
| `limit` | `q`와 함께 사용하며, 반환할 최대 결과 수. 1~100, 기본값 50 |

```bash
curl -s -H "Authorization: Bearer $WFB_KEY" \
  "$WFB_API/workspaces/$WS/documents?q=launch&type=doc,slides&limit=10"
```

제목에 "launch"가 포함된 문서와 프레젠테이션을 최대 10개까지 문서 행으로 반환합니다.

### 문서 만들기 {#create-a-document}

`POST /documents`

| 필드 | 유형 | 필수 | 설명 |
|---|---|---|---|
| `title` | string | 예 | 1~200자 |
| `type` | string | 아니요 | `doc`, `slides`, `note`, `board`, `form` 중 하나. 다른 값을 보내거나 생략하면 `sheet`를 만듭니다 |
| `folderId` | string | 아니요 | 문서를 만들 폴더. 워크스페이스 루트에 만들려면 생략하세요 |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"title": "Launch plan", "type": "doc"}' \
  "$WFB_API/workspaces/$WS/documents"
```

워크스페이스 루트에 빈 문서를 만들고 해당 행을 반환합니다. 호출자가 작성자가 됩니다.

- `folderId`는 같은 워크스페이스에 있는 폴더의 ID(UUID)여야 합니다. `null`은 `400`이므로 대신 필드를 생략하세요.
- 다른 필드를 보내면 `400 property <name> should not exist`가 반환됩니다.
- PDF, 이미지, 기타 파일은 [업로드](#upload-a-file)해서 만듭니다.
- 새 `form`에는 질문이 없습니다. [`PUT /forms/<documentId>/definition`](https://wafflebase.io/docs/ko/developers/api/forms.md#replace-the-definition)이나 설문 편집기에서 추가하세요.

### 문서 조회 {#get-a-document}

`GET /documents/<documentId>`

문서 행 하나를 반환합니다. 휴지통에 있는 문서는 `404`입니다.

### 문서 수정 {#update-a-document}

`PATCH /documents/<documentId>`

변경할 필드만 보내세요.

| 필드 | 유형 | 설명 |
|---|---|---|
| `title` | string | 새 제목. 1~200자. 모든 멤버가 이름을 바꿀 수 있습니다 |
| `folderId` | string 또는 `null` | 같은 워크스페이스의 이 폴더로 문서를 옮깁니다. `null`이면 루트로 옮깁니다. 관리 권한이 필요합니다 |

```bash
curl -s -X PATCH \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"title": "Launch plan (final)", "folderId": "9c3e5a12-7b44-4f0e-8d1a-2f6b9e0c4d77"}' \
  "$WFB_API/workspaces/$WS/documents/$DOC"
```

문서 이름을 바꾸고 폴더로 옮깁니다.

- `folderId`는 폴더 ID(UUID) 또는 `null`이어야 합니다. 다른 워크스페이스의 폴더는 `400 Folder must belong to the same workspace`입니다.
- `type`, `createdAt`, `editors`를 포함한 다른 필드는 모두 `400`입니다. 문서 행 전체를 그대로 다시 보내지 마세요.
- 빈 본문 `{}`는 아무것도 변경하지 않으며 `updatedAt`도 갱신하지 않습니다.

### 문서 복사 {#copy-a-document}

`POST /documents/<documentId>/copy`

같은 폴더에 사본을 만듭니다. 제목은 `<title> (copy)`이며, 그다음부터는 `<title> (copy 2)`와 같이 번호가 붙습니다. 모든 멤버가 복사할 수 있고, 호출자가 사본의 작성자가 됩니다. 댓글, 공유 링크, 버전 기록은 복사되지 않습니다.

새 문서 행을 반환합니다.

### 문서를 휴지통으로 이동 {#move-a-document-to-the-trash}

`DELETE /documents/<documentId>`

문서를 휴지통으로 옮기고 `deletedAt`이 설정된 행을 반환합니다. 휴지통에 있는 문서는 복원할 때까지 목록과 다른 모든 엔드포인트에서 보이지 않습니다. 관리 권한이 필요합니다.

### 문서 복원 {#restore-a-document}

`POST /documents/<documentId>/restore`

휴지통에서 문서를 꺼내고 해당 행을 반환합니다. 휴지통에 없는 문서는 `404 Document not found in trash`입니다. 관리 권한이 필요합니다.

### 문서 영구 삭제 {#delete-a-document-permanently}

`DELETE /documents/<documentId>?permanent=true`

이미 휴지통에 있는 문서를 업로드한 파일과 함께 삭제합니다. 휴지통에 없는 문서는 `404`이므로 먼저 휴지통으로 옮기세요. 관리 권한이 필요합니다.

::: danger 위험
영구 삭제는 되돌릴 수 없습니다. 문서와 콘텐츠, 업로드한 파일이 모두 사라집니다.
:::

휴지통의 문서 목록을 조회하는 API는 없습니다. 브라우저에서 문서를 찾아 복원하려면 [휴지통](https://wafflebase.io/docs/ko/collaborate/trash.md)을 참고하세요.

## 템플릿 {#templates}

템플릿은 [템플릿 갤러리](https://wafflebase.io/docs/ko/collaborate/templates.md)에 있는 문서입니다. 템플릿을 사용하면 이 워크스페이스에 새 문서가 생깁니다.

### 템플릿 목록 조회 {#list-templates}

`GET /templates`

| 쿼리 | 설명 |
|---|---|
| `scope` | 이 워크스페이스의 템플릿은 `workspace`(기본값), 공개 갤러리는 `public` |
| `type` | 이 문서 유형의 템플릿만. 예: `sheet`, `slides` |
| `locale` | 이 언어의 템플릿만. `en` 또는 `ko` |
| `category` | 이 카테고리의 템플릿만 |
| `q` | 제목과 설명에서 찾을 텍스트. 1~200자 |
| `sort` | `popular` 또는 `recent` |
| `limit` | 1~50, 기본값 24 |
| `cursor` | 이전 페이지의 `nextCursor` |

`{ "items": [ ... ], "nextCursor" }`를 반환합니다. 각 항목에는 `id`, `documentType`, `title`, `description`, `category`, `tags`, `locale`, `useCount`, `fillable`이 있습니다. [필드를 조회하고 채울](https://wafflebase.io/docs/ko/developers/api/content.md#form-fields) 수 있는 서식이면 `fillable`이 `true`입니다. 마지막 페이지에서는 `nextCursor`가 `null`입니다.

### 템플릿으로 문서 만들기 {#create-a-document-from-a-template}

`POST /templates/<templateId>/use`

| 필드 | 유형 | 필수 | 설명 |
|---|---|---|---|
| `folderId` | string | 아니요 | 문서를 만들 폴더. 워크스페이스 루트에 만들려면 생략하세요 |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{}' \
  "$WFB_API/workspaces/$WS/templates/$TEMPLATE/use"
```

템플릿을 워크스페이스로 복사하고 `fillable`이 포함된 새 문서 행을 반환합니다. 호출자가 작성자가 됩니다.

- 볼 수 없는 템플릿은 `404 Template not found`입니다.
- 멤버마다 1분에 템플릿을 최대 20개까지 사용할 수 있습니다.

## 버전 {#revisions}

버전(revision)은 `sheet`, `doc`, `slides`, `note`, `board`, `form` 문서를 저장한 상태이며, [버전 기록](https://wafflebase.io/docs/ko/collaborate/version-history.md) 패널의 버전과 같습니다. 스크립트로 대량 편집하기 전에 문서의 버전을 저장하고, 편집이 잘못되면 복원하세요. PDF, 이미지, 파일 문서에서는 `400 Revisions are only available on sheet, doc, slides, note, board and form documents; ...`가 반환됩니다.

버전은 다음과 같은 형식입니다.

```json
{
  "id": "rev_8f2a1c",
  "label": "Before bulk import",
  "description": "Nightly sync, run 42",
  "kind": "named",
  "createdAt": "2026-12-14T09:00:00.000Z"
}
```

| 필드 | 설명 |
|---|---|
| `id` | 버전 ID |
| `label` | 버전 기록에 표시되는 이름 |
| `description` | 함께 저장한 메모(있는 경우) |
| `kind` | 사람이나 API가 저장한 버전은 `named`, 복원 직전에 자동으로 저장된 버전은 `safety`, 서버가 스스로 저장한 버전은 `automatic` |
| `createdAt` | 저장된 시각 |

### 버전 목록 조회 {#list-revisions}

`GET /documents/<documentId>/revisions`

`{ "revisions": [ ... ] }`를 최신순으로 반환합니다. `limit`(1~100, 기본값 50)과 `offset`(기본값 0)으로 페이지를 나눠 조회하세요.

### 버전 저장 {#save-a-revision}

`POST /documents/<documentId>/revisions`

| 필드 | 유형 | 필수 | 설명 |
|---|---|---|---|
| `label` | string | 아니요 | 최대 200자. 기본값 `API snapshot` |
| `description` | string | 아니요 | 메모. 최대 1,000자 |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"label": "Before bulk import"}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/revisions"
```

현재 서버에 있는 상태 그대로 문서를 저장하고 새 버전을 반환합니다. 버전 기록에는 이름이 지정된 버전으로 표시됩니다.

### 버전 복원 {#restore-a-revision}

`POST /documents/<documentId>/revisions/<revisionId>/restore`

문서의 콘텐츠를 해당 버전으로 바꿉니다. 바꾸기 전에 현재 콘텐츠를 `Before restore` 버전으로 저장하므로 복원 자체도 되돌릴 수 있습니다. 반환값은 다음과 같습니다.

```json
{ "restored": "rev_8f2a1c", "safetyRevision": { "id": "rev_9b3d2e", "label": "Before restore", "kind": "safety", "createdAt": "2026-12-14T09:05:00.000Z" } }
```

문서를 연 모든 사람에게 바뀐 내용이 보입니다. 알 수 없는 버전은 `404 Revision not found`입니다.

## 폴더 {#folders}

폴더는 문서를 정리하는 용도이며, 문서를 열 수 있는 사람을 바꾸지 않습니다. 폴더 행에는 `id`, `name`, `workspaceId`, `parentId`(루트에서는 `null`), `authorID`, `createdAt`이 있습니다.

### 폴더 목록 조회 {#list-folders}

`GET /folders`

워크스페이스의 모든 폴더를 이름순으로 정렬한 평면 배열로 반환합니다. 트리는 `parentId`로 구성하세요.

### 폴더 만들기 {#create-a-folder}

`POST /folders`

| 필드 | 유형 | 필수 | 설명 |
|---|---|---|---|
| `name` | string | 예 | 1~200자 |
| `parentId` | string | 아니요 | 상위 폴더 ID. 루트에 폴더를 만들려면 생략하세요 |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"name": "Reports"}' \
  "$WFB_API/workspaces/$WS/folders"
```

루트에 `Reports` 폴더를 만들어 반환합니다. `parentId`가 다른 워크스페이스에 있으면 `400 Folder must belong to the same workspace`입니다.

### 폴더 수정 {#update-a-folder}

`PATCH /folders/<folderId>`

| 필드 | 유형 | 설명 |
|---|---|---|
| `name` | string | 새 이름. 1~200자. 모든 멤버가 이름을 바꿀 수 있습니다 |
| `parentId` | string 또는 `null` | 새 상위 폴더. `null`이면 루트로 옮깁니다. 관리 권한이 필요합니다 |

폴더를 자기 자신이나 자신의 하위 폴더로 옮기면 `400 Cannot move a folder into itself or one of its descendants`가 반환됩니다.

### 폴더 삭제 {#delete-a-folder}

`DELETE /folders/<folderId>`

폴더와 모든 하위 폴더를 삭제합니다. 안에 있던 문서는 삭제되지 않고 워크스페이스 루트로 이동합니다. 관리 권한이 필요합니다. 삭제한 폴더를 반환합니다.

다른 워크스페이스의 폴더는 모든 폴더 경로에서 `404 Folder not found`입니다.

## 파일과 이미지 {#files-and-images}

업로드에는 두 종류가 있습니다.

- **파일**은 `pdf`, `image`, `file` 유형의 문서가 되며 문서 목록에 표시됩니다.
- **이미지**는 스프레드시트, 문서, 프레젠테이션, 보드에 삽입하기 위해 저장됩니다. 문서가 아닙니다.

### 파일 업로드 {#upload-a-file}

`POST /files`

`multipart/form-data`로 보내세요.

| 필드 | 필수 | 설명 |
|---|---|---|
| `file` | 예 | 파일 |
| `title` | 아니요 | 최대 200자. 생략하거나 비워 두면 확장자를 포함한 파일 이름이 됩니다 |
| `folderId` | 아니요 | 문서를 넣을 폴더 |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" \
  -F "file=@q1-report.pdf" -F "title=Q1 report" \
  "$WFB_API/workspaces/$WS/files"
```

PDF를 새 `pdf` 문서로 업로드하고 해당 행을 반환합니다.

- 유형은 파일 확장자로 정해집니다. `.pdf`는 `pdf`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`는 `image`, 나머지는 모두 `file`입니다.
- 파일은 그대로 저장됩니다. 업로드한 `.xlsx`나 `.docx`는 `file`로 남습니다. 변환하려면 [`wafflebase docs import`](https://wafflebase.io/docs/ko/developers/cli/documents.md#import-a-word-or-hangul-file)를 사용하거나 브라우저에서 [파일을 가져오세요](https://wafflebase.io/docs/ko/files/import-export.md).
- 크기 제한은 100 MB이며, 파일 이름이나 유형이 이미지이면 25 MB입니다. 더 큰 파일은 `413`이고, 25~100 MB의 이미지는 `400 File too large (max 25 MB)`입니다.
- `file`이 없는 요청은 `400 No file uploaded`입니다.
- `title`과 `folderId`는 파일을 저장하기 전에 확인하므로, 값이 잘못되면 파일을 저장하지 않습니다.

### 파일 다운로드 {#download-a-file}

`GET /files/<documentId>`

업로드한 바이트를 반환합니다. PDF와 PNG, JPEG, GIF, WebP 이미지는 원래 콘텐츠 유형으로 인라인 제공되고, 다른 파일은 모두 `Content-Disposition: attachment`와 함께 `application/octet-stream`으로 제공됩니다. 다운로드 파일 이름은 문서 제목을 따릅니다. 업로드한 파일이 없는 문서는 `404 Document has no file`입니다.

```bash
curl -s -H "Authorization: Bearer $WFB_KEY" -o q1-report.pdf \
  "$WFB_API/workspaces/$WS/files/$DOC"
```

### 이미지 업로드 {#upload-an-image}

`POST /images`

`file`에 이미지를 담아 `multipart/form-data`로 보내세요. 최대 10 MB의 PNG, JPEG, GIF, WebP를 허용합니다. 다른 유형은 `400 Unsupported file type: <type>`이고, 더 큰 파일은 `413`입니다.

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" \
  -F "file=@logo.png" \
  "$WFB_API/workspaces/$WS/images"
```

응답에는 이미지 ID와 삽입할 URL이 있습니다.

```json
{ "id": "0f6c2b8e-5d1a-4e7b-9c3f-1a2b3c4d5e6f.png", "url": "/api/v1/workspaces/a8e2.../images/0f6c2b8e-5d1a-4e7b-9c3f-1a2b3c4d5e6f.png" }
```

`url`을 [스프레드시트](https://wafflebase.io/docs/ko/developers/api/sheets.md#floating-images)나 [문서 콘텐츠](https://wafflebase.io/docs/ko/developers/api/content.md)에 넣는 이미지의 `src`로 사용하세요.

### 이미지 읽기 {#read-an-image}

`GET /images/<imageId>`

이미지 바이트를 반환합니다. 워크스페이스 멤버나 워크스페이스 API 키라면 읽을 수 있습니다. 둘 다 아니면 같은 워크스페이스에 있는 문서의 공유 링크로 `?token=<shareToken>`을 추가하세요.

| 상태 | 의미 |
|---|---|
| `400 Invalid image id` | ID가 `<uuid>.<png\|jpg\|jpeg\|gif\|webp>` 형식이 아닙니다 |
| `403 Not allowed to read this image` | 자격 증명이 없거나, 멤버가 아니거나, 다른 워크스페이스의 공유 링크입니다 |
| `404 Share link not found` / `410 Share link has expired` | `token`을 알 수 없거나 만료되었습니다 |
| `404 Image not found` | 이미지가 없습니다 |

### 이미지 삭제 {#delete-an-image}

`DELETE /images/<imageId>`

이미지를 삭제하고 `{ "deleted": true }`를 반환합니다. 이 이미지를 아직 사용하는 문서에는 깨진 이미지가 표시됩니다.

### 공유 링크로 이미지 업로드 {#upload-an-image-with-a-share-link}

`POST /shared/images?token=<shareToken>`

이 경로는 워크스페이스 아래에 있지 않습니다. API 키 대신 **편집자** 공유 링크를 사용해 공유된 문서의 워크스페이스에 이미지를 업로드합니다. `file` 필드와 제한은 [이미지 업로드](#upload-an-image)와 같으며, 분당 요청 30개로 제한됩니다.

| 상태 | 의미 |
|---|---|
| `403 A share token is required` | `token`이 없습니다 |
| `403 This share link is read-only` | 뷰어 역할의 링크입니다 |
| `404` / `410` | 링크를 알 수 없거나 만료되었습니다 |

## 관련 문서 {#related}

- [폴더로 문서 정리하기](https://wafflebase.io/docs/ko/collaborate/folders.md): 브라우저에서 문서를 정리합니다.
- [휴지통](https://wafflebase.io/docs/ko/collaborate/trash.md): 스크립트로 삭제한 문서를 복원합니다.
- [파일 업로드하기](https://wafflebase.io/docs/ko/files/upload.md): 뷰어에서 열 수 있는 파일 형식을 확인합니다.
- [문서 콘텐츠](https://wafflebase.io/docs/ko/developers/api/content.md): 문서, 프레젠테이션, 노트, 보드의 내용을 작성합니다.
- [설문](https://wafflebase.io/docs/ko/developers/api/forms.md): 설문에 질문을 추가하고 게시합니다.
