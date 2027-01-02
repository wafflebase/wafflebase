# REST API

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

Wafflebase REST API를 사용하면 API 키나 로그인 세션으로 워크스페이스의 문서를 HTTP로 읽고 쓸 수 있습니다.

다음과 같은 작업에 사용하세요.

- 스크립트나 CI 작업에서 스프레드시트에 데이터를 넣고 결과를 다시 읽기
- 템플릿이나 다른 시스템의 데이터로 문서, 노트, 프레젠테이션 생성하기
- 에이전트가 보드의 스티커 메모를 읽고 섹션별로 묶게 하기

코드를 작성하지 않고 Claude, ChatGPT 등 AI 에이전트에서 Wafflebase를 사용하려면 [MCP로 연결](https://wafflebase.io/docs/ko/developers/mcp.md)하세요.

[`wafflebase` CLI](https://wafflebase.io/docs/ko/developers/cli/index.md)도 같은 엔드포인트를 사용합니다. 터미널에서는 CLI를, 클라이언트를 직접 작성할 때는 API를 사용하세요.

## 시작하기 {#get-started}

1. 워크스페이스 설정에서 [API 키를 만드세요](https://wafflebase.io/docs/ko/developers/api/quickstart.md#_1-create-an-api-key).
2. `curl`로 [문서 목록을 조회하세요](https://wafflebase.io/docs/ko/developers/api/quickstart.md#_3-list-your-documents).
3. [새 스프레드시트에 셀을 쓰고](https://wafflebase.io/docs/ko/developers/api/quickstart.md#_4-create-a-sheet-and-write-cells) 다시 읽어 보세요.

[첫 API 호출하기](https://wafflebase.io/docs/ko/developers/api/quickstart.md)에서 이 세 단계를 약 10분 만에 따라 할 수 있습니다.

## 엔드포인트 찾기 {#find-an-endpoint}

| 할 일 | 참고 |
|---|---|
| 문서 목록 조회, 검색, 만들기, 이름 바꾸기, 복사, 폴더로 정리, 휴지통으로 이동, 복원 | [문서와 폴더](https://wafflebase.io/docs/ko/developers/api/documents-and-folders.md#documents) |
| 템플릿 목록 조회, 템플릿으로 문서 만들기 | [문서와 폴더](https://wafflebase.io/docs/ko/developers/api/documents-and-folders.md#templates) |
| 문서 버전 저장과 복원 | [문서와 폴더](https://wafflebase.io/docs/ko/developers/api/documents-and-folders.md#revisions) |
| 폴더 만들기, 이름 바꾸기, 이동, 삭제 | [문서와 폴더](https://wafflebase.io/docs/ko/developers/api/documents-and-folders.md#folders) |
| 파일을 문서로 업로드, 삽입할 이미지 업로드 | [문서와 폴더](https://wafflebase.io/docs/ko/developers/api/documents-and-folders.md#files-and-images) |
| 탭 관리, 셀 읽기와 쓰기, 행과 열 삽입 또는 이동 | [스프레드시트](https://wafflebase.io/docs/ko/developers/api/sheets.md) |
| 틀 고정, 병합, 스타일, 크기, 규칙, 차트, 이미지, 필터, 피벗 설정 | [스프레드시트](https://wafflebase.io/docs/ko/developers/api/sheets.md#worksheet-settings) |
| 문서, 프레젠테이션, 노트, 보드를 JSON으로 읽거나 바꾸기 | [문서 콘텐츠](https://wafflebase.io/docs/ko/developers/api/content.md#read-and-replace-content) |
| 문서 블록 삽입과 삭제, 문서나 노트의 텍스트 바꾸기, 노트 끝에 추가 | [문서 콘텐츠](https://wafflebase.io/docs/ko/developers/api/content.md#edit-docs-and-notes-in-place) |
| 슬라이드 추가, 복제, 이동, 삭제, 요소 추가, 요소 텍스트와 발표자 노트 설정, 프레젠테이션 린트 | [문서 콘텐츠](https://wafflebase.io/docs/ko/developers/api/content.md#slides) |
| 댓글 목록 조회, 추가, 답글, 해결, 삭제 | [문서 콘텐츠](https://wafflebase.io/docs/ko/developers/api/content.md#comments) |
| 보드에 스티커 메모, 섹션, 텍스트 추가, 요소 이동 | [보드](https://wafflebase.io/docs/ko/developers/api/board.md) |
| 설문 편집과 게시, 열기와 마감, 응답 시트 연결, 응답 읽기와 제출 | [설문](https://wafflebase.io/docs/ko/developers/api/forms.md) |
| 채팅 채널 목록 조회, 메시지 보내기 | [채팅](https://wafflebase.io/docs/ko/developers/api/chat.md) |

## 기본 URL {#base-url}

모든 엔드포인트는 `/api/v1/` 아래에 있으며, 대부분 워크스페이스 하나를 대상으로 합니다.

```text
https://api.wafflebase.io/api/v1/workspaces/<workspace>
```

`https://api.wafflebase.io`는 호스팅 서비스의 주소입니다. 직접 호스팅하는 서버에서는 백엔드가 제공되는 오리진을 사용하세요. 자세한 내용은 [직접 호스팅](https://wafflebase.io/docs/ko/developers/self-hosting/index.md)을 참고하세요.

`<workspace>`는 워크스페이스 ID 또는 슬러그입니다. 슬러그는 브라우저에서 워크스페이스를 열었을 때 주소 표시줄의 `/w/` 뒤에 나오는 부분입니다.

REST API 문서의 예제는 셸 변수 세 개를 사용합니다. 처음에 한 번만 설정하세요.

```bash
export WFB_API=https://api.wafflebase.io/api/v1
export WFB_KEY=wfb_your_key_here
export WS=acme
```

## 인증하기 {#authenticate}

모든 요청에는 다음 두 가지 자격 증명 중 하나가 필요합니다.

| 자격 증명 | 보내는 방법 | 할 수 있는 일 |
|---|---|---|
| API 키 | `Authorization: Bearer wfb_...` | 키를 만든 멤버로 동작합니다. 키가 속한 워크스페이스 하나에서, 키의 권한 범위 안에서만 쓸 수 있습니다 |
| 세션 쿠키 | 로그인하면 브라우저에 저장되는 쿠키 | 로그인한 사용자로 동작하며, 그 사용자가 속한 모든 워크스페이스에서 쓸 수 있습니다 |

`wfb_`로 시작하는 Bearer 토큰은 API 키로 처리합니다. `wfo_`로 시작하는 토큰은 [MCP로 연결한](https://wafflebase.io/docs/ko/developers/mcp.md) 앱의 토큰입니다. 승인한 워크스페이스와 액세스 범위에서 API 키처럼 동작합니다. 그 밖의 요청은 세션 쿠키가 있는지 확인합니다.

```bash
curl -H "Authorization: Bearer $WFB_KEY" "$WFB_API/workspaces/$WS/documents"
```

워크스페이스의 문서 목록을 조회하는 명령입니다.

::: danger API 키를 안전하게 보관하세요
API 키로는 키를 만든 사람이 그 워크스페이스에서 다룰 수 있는 모든 내용을 읽고, 변경하고, 삭제할 수 있습니다. 소스 관리에 넣지 말고 비밀 관리 도구나 환경 변수에 보관하고, 유출되면 워크스페이스 설정에서 폐기하세요.
:::

### API 키로 할 수 있는 일 {#what-an-api-key-can-reach}

- **워크스페이스 하나.** 다른 워크스페이스에 키를 사용하면 `403 API key is not scoped to this workspace`가 반환됩니다.
- **키를 만든 사람의 역할. 요청마다 확인합니다.** 일반 멤버의 키로는 그 멤버가 만든 문서만 휴지통으로 옮길 수 있고, 소유자의 키로는 모든 문서를 옮길 수 있습니다. 키를 만든 사람이 워크스페이스를 떠나면 키도 동작하지 않습니다.
- **키의 권한 범위.** 키의 기본 권한 범위는 `read`와 `write`입니다. 모든 `POST`, `PUT`, `PATCH`, `DELETE`에는 `write`가 필요하며, 없으면 `403 This API key does not have write access`가 반환됩니다. `GET` 요청에는 `write`가 필요하지 않습니다.
- **봇 키는 제외.** [봇](https://wafflebase.io/docs/ko/developers/bots.md) 키는 `wafflebase agent` 명령이 사용하는 봇 작업 경로에서만 동작합니다. [채팅](https://wafflebase.io/docs/ko/developers/api/chat.md)을 포함한 다른 경로에서는 `403 A bot key works only on the agent task routes`가 반환됩니다.

키를 관리하려면 워크스페이스를 열고 사이드바에서 **설정**을 클릭하세요. **API 키** 섹션에 내 키가 표시됩니다. 워크스페이스 소유자는 모든 멤버의 키를 보고 폐기할 수 있습니다.

### 읽기 전용 키 만들기 {#create-a-read-only-key}

**API 키 만들기** 대화 상자와 `wafflebase api-keys create`로 만드는 키에는 항상 두 권한 범위가 다 있습니다. `read`만 있는 키는 콘텐츠를 변경하거나 바꿔 쓸 수 없으므로 야간 보고서처럼 읽기만 하는 스크립트에 알맞습니다. 이런 키를 만들려면 API 키가 아닌 로그인 세션으로 키 엔드포인트를 호출하세요.

1. 브라우저에서 Wafflebase에 로그인하고 앱의 아무 페이지나 여세요.
2. 브라우저의 개발자 콘솔을 여세요.
3. API 오리진과 워크스페이스 슬러그를 넣어 다음 코드를 실행하세요.

   ```js
   await fetch("https://api.wafflebase.io/workspaces/acme/api-keys", {
     method: "POST",
     credentials: "include",
     headers: { "Content-Type": "application/json" },
     body: JSON.stringify({ name: "Nightly report", scopes: ["read"] }),
   }).then((r) => r.json());
   ```

4. 결과의 `key` 필드를 복사하세요. 이 값은 한 번만 표시됩니다.

이 엔드포인트는 `/api/v1/` 밖에 있으며 세션만 허용합니다. 선택 항목인 `expiresAt`(ISO 8601 날짜)을 지정하면 그 시점부터 키가 동작하지 않습니다.

## 요청과 응답 {#requests-and-responses}

- 본문은 `Content-Type: application/json`을 지정해 JSON으로 보내세요. 업로드만 예외로 `multipart/form-data`를 사용합니다.
- 파일 바이트를 반환하는 엔드포인트를 제외하면 응답은 JSON입니다.
- 스프레드시트 엔드포인트의 행과 열 인덱스는 1부터 시작하며, 탭과 슬라이드의 위치도 마찬가지입니다. 보드 엔드포인트는 인덱스 대신 캔버스 좌표를 사용합니다.
- 다른 워크스페이스의 문서나 휴지통에 있는 문서는 존재하지 않는 문서와 똑같이 `404 Document not found`를 반환합니다.

## 오류 {#errors}

오류가 나면 HTTP 상태 코드와 JSON 본문을 반환합니다.

```json
{ "statusCode": 404, "message": "Document not found", "error": "Not Found" }
```

`message`는 문자열이며, 본문의 여러 필드가 한꺼번에 검증에 실패하면 문자열 배열입니다.

| 상태 | 일반적인 의미 |
|---|---|
| `400` | 본문이나 매개변수가 잘못되었습니다. `message`에 해당 필드가 나옵니다. 문서 유형에 맞지 않는 엔드포인트를 호출해도 반환됩니다. 예: `Tabs are only available on sheet documents; "<id>" is a "doc" document.` |
| `401` | 자격 증명이 없거나, 알 수 없거나, 폐기되었거나(`API key has been revoked`), 만료되었습니다(`API key has expired`) |
| `403` | 다른 워크스페이스의 키이거나, `write`가 없거나, 호출자에게 허용되지 않은 작업입니다(예: 일반 멤버가 다른 사람의 문서를 휴지통으로 옮기는 경우) |
| `404` | 문서, 탭, 폴더, 슬라이드, 댓글, 요소가 이 워크스페이스에 없거나 문서가 휴지통에 있습니다 |
| `409` | 요청이 문서의 현재 상태와 충돌합니다. 예: 스프레드시트의 마지막 탭 삭제, 탭 이름 중복 |
| `410` | 이미지를 읽는 데 사용한 공유 링크가 만료되었습니다 |
| `413` | 업로드한 파일이 크기 제한을 넘었습니다 |
| `429` | 요청 한도에 도달했습니다. 잠시 기다린 뒤 다시 시도하세요 |

`/content` 엔드포인트는 스프레드시트, PDF, 이미지, 파일 문서를 요청하면 위 형식 대신 구조화된 `409`를 반환합니다.

```json
{ "error": { "code": "TYPE_MISMATCH", "message": "Use 'sheets cells get' for spreadsheet documents" } }
```

## 요청 한도 {#rate-limits}

한도는 클라이언트 IP 주소별로 1분 단위로 계산합니다.

| 경로 | 분당 요청 수 |
|---|---|
| 대부분의 경로 | 120 |
| `POST /workspaces/<workspace>/files`, `GET /workspaces/<workspace>/files/<id>` | 600 |
| `POST /workspaces/<workspace>/images`, `GET` 및 `DELETE /workspaces/<workspace>/images/<id>` | 600 |
| `POST /shared/images` | 30 |

한도를 넘은 요청에는 `429`가 반환됩니다.

## 워크스페이스 인증이 필요 없는 경로 {#routes-outside-workspace-authentication}

다음 두 경로는 API 키나 세션 대신 공유 링크 토큰을 허용합니다.

- `GET /workspaces/<workspace>/images/<imageId>?token=<shareToken>`은 문서에 삽입된 이미지를 읽습니다.
- `POST /shared/images?token=<shareToken>`은 편집자 공유 링크로 이미지를 업로드합니다.

두 경로 모두 [파일과 이미지 업로드](https://wafflebase.io/docs/ko/developers/api/documents-and-folders.md#files-and-images)에서 설명합니다.

## 다음 단계 {#next-steps}

- [첫 API 호출하기](https://wafflebase.io/docs/ko/developers/api/quickstart.md): 새 키로 API를 호출해 봅니다.
- [문서와 폴더](https://wafflebase.io/docs/ko/developers/api/documents-and-folders.md): 스크립트로 워크스페이스를 정리합니다.
- [CLI 사용하기](https://wafflebase.io/docs/ko/developers/cli/index.md): HTTP 호출을 직접 작성하고 싶지 않을 때 사용합니다.
- [문서 공유하기](https://wafflebase.io/docs/ko/collaborate/share.md): 공유 링크 토큰을 이해하는 데 도움이 됩니다.
