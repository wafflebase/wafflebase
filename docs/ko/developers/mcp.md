# MCP 서버 사용하기

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

Wafflebase MCP 서버의 URL, API 키 연결, 모든 도구, 직접 호스팅하는 방법을 확인하세요.

Wafflebase는 원격 [Model Context Protocol](https://modelcontextprotocol.io)(MCP) 서버를 운영합니다. Claude나 ChatGPT 같은 MCP 클라이언트는 URL 하나로 서버에 연결합니다. 로그인과 액세스 승인을 요청한 다음, 나를 대신해 Wafflebase 도구를 호출합니다.

서버 URL은 다음과 같습니다.

```text
https://api.wafflebase.io/mcp
```

직접 호스팅하는 서버에서는 API 오리진 뒤에 `/mcp`를 붙이세요. [커넥터 직접 호스팅하기](#self-host-the-connector)를 참고하세요.

::: info 시작하기 전에
- Wafflebase 계정과 워크스페이스가 필요합니다.
- 원격(Streamable HTTP) 서버를 지원하는 MCP 클라이언트가 필요합니다. OAuth 로그인을 권장하며, 지원하지 않는 클라이언트에서는 [API 키](#connect-with-an-api-key)를 쓸 수 있습니다.
:::

## 클라이언트 연결하기 {#connect-a-client}

Claude, ChatGPT, Claude Code 또는 다른 MCP 클라이언트를 OAuth 로그인으로 연결하고 액세스를 승인하거나 취소하려면 [AI 에이전트 연결하기](https://wafflebase.io/docs/ko/agents/connect.md)를 따르세요. Muse 디렉터리에는 Wafflebase를 등록하는 중입니다. 등록되기 전까지는 사용 중인 Muse에서 맞춤 MCP 서버를 추가할 수 있으면 [API 키](#connect-with-an-api-key)로 연결하세요.

연결 하나는 워크스페이스 하나에만 접근합니다. 동의 페이지에서 **읽기 및 쓰기**를 승인하지 않으면 읽기 전용입니다. 읽기 전용 연결에서는 무언가를 변경하는 도구가 거부됩니다.

## API 키로 연결하기 {#connect-with-an-api-key}

OAuth 로그인을 할 수 없는 클라이언트에서는 대신 워크스페이스 API 키를 `Authorization` 헤더로 보내세요.

```text
Authorization: Bearer wfb_your_key_here
```

1. 웹 앱의 사이드바에서 **설정**을 클릭하고 **API 키**에서 키를 만드세요. [API 키 만들기](https://wafflebase.io/docs/ko/developers/api/quickstart.md#_1-create-an-api-key)를 참고하세요.
2. 이 헤더와 함께 서버를 클라이언트에 추가하세요. Claude Code에서는 다음과 같습니다.

   ```bash
   claude mcp add --transport http wafflebase https://api.wafflebase.io/mcp \
     --header "Authorization: Bearer wfb_your_key_here"
   ```

키는 [REST API](https://wafflebase.io/docs/ko/developers/api/index.md#what-an-api-key-can-reach)에서와 똑같이, 키를 만든 워크스페이스에서 키의 범위 안에서만 동작합니다. 봇의 키는 여기서 동작하지 않습니다.

::: danger API 키를 비밀로 유지하세요
API 키로는 그 워크스페이스에서 키를 만든 사람이 할 수 있는 모든 읽기, 변경, 삭제를 할 수 있습니다. 클라이언트가 지원하면 OAuth 로그인을 쓰세요. 승인한 액세스로 제한되고 언제든지 연결을 해제할 수 있습니다.
:::

## 도구 {#tools}

각 도구에는 클라이언트가 볼 수 있도록 읽기 전용, 쓰기, 민감한 쓰기 표시가 있습니다. 클라이언트는 이 표시로 언제 먼저 물어볼지 정합니다. 민감한 쓰기는 무언가를 삭제하거나, 문서를 되돌리거나, 다른 사람에게 보이는 작업입니다. "덮어씀" 표시가 있는 쓰기는 기존 콘텐츠를 바꾸므로 클라이언트가 실행 전에 물어볼 수도 있습니다. 되돌려야 할 수 있다면 먼저 스냅샷을 만드세요.

<!-- mcp-tools:start -->

| 도구 | 하는 일 | 종류 |
|---|---|---|
| `list_documents` | 문서 목록을 최근 업데이트순으로 표시. 한 가지 유형으로 제한 가능 | 읽기 |
| `search_documents` | 제목으로 문서 찾기. 일부 유형으로 제한 가능 | 읽기 |
| `read_document` | 문서를 텍스트로 읽기. 문서와 노트는 Markdown, 프레젠테이션은 슬라이드 ID가 있는 개요, 스프레드시트는 시트 탭의 셀, 보드는 요소, 설문은 정의와 상태로 읽습니다. 탭, 범위, 슬라이드로 좁힐 수 있습니다 | 읽기 |
| `sheets_read_range` | 시트 탭의 A1 범위를 값 그리드로 읽기. 수식 포함 | 읽기 |
| `docs_list_blocks` | 문서의 블록 목록을 ID, 일반 텍스트와 함께 표시 | 읽기 |
| `slides_list_elements` | 슬라이드 하나의 요소 목록을 ID, 종류, 텍스트와 함께 표시 | 읽기 |
| `slides_list_layouts` | 프레젠테이션의 레이아웃 목록과 요소 위치의 기준이 되는 슬라이드 크기 표시 | 읽기 |
| `slides_lint` | 넘치는 텍스트, 슬라이드를 벗어나거나 겹치는 요소, 낮은 대비, 작은 텍스트가 있는지 프레젠테이션 점검 | 읽기 |
| `comments_list` | 스프레드시트, 문서, 프레젠테이션, PDF의 댓글 스레드 목록 표시. 기본값은 열린 스레드 | 읽기 |
| `list_templates` | 워크스페이스 템플릿이나 공개 갤러리 목록 표시 | 읽기 |
| `list_chat_channels` | 읽을 수 있는 워크스페이스 채팅 채널 목록 표시 | 읽기 |
| `list_revisions` | 문서의 저장된 버전 목록을 최신순으로 표시 | 읽기 |
| `forms_status` | 설문의 게시 상태와 응답자용 URL, 연결된 스프레드시트, 응답 수 표시 | 읽기 |
| `forms_responses` | 연결된 스프레드시트에서 설문 응답을 페이지 단위로 읽기 | 읽기 |
| `guide` | 좋은 문서, 프레젠테이션, 보드, 스프레드시트를 만드는 짧은 지침과 확장 Markdown 문법 읽기 | 읽기 |
| `board_list_elements` | 보드의 요소 목록을 ID, 종류, 위치, 텍스트, 색과 함께 표시 | 읽기 |
| `render_preview` | 에이전트가 작업 결과를 볼 수 있도록 슬라이드, 보드 영역, 문서 페이지를 PNG로 렌더링 | 읽기 |
| `docs_lint` | 첫 문장이 없는 섹션, 길게 이어지는 글머리 기호, 긴 표 셀, 덧붙인 변경 메모 같은 구조 문제가 있는지 문서 점검 | 읽기 |
| `sheets_list_charts` | 시트 탭의 차트 목록을 ID, 데이터 범위, 설정과 함께 표시 | 읽기 |
| `docs_list_fields` | 작성용 서식의 필드 목록을 유형, 선택지, 현재 값과 함께 표시 | 읽기 |
| `create_document` | 빈 스프레드시트, 문서, 프레젠테이션, 노트, 보드, 설문 만들기. 폴더 지정 가능 | 쓰기 |
| `copy_document` | 문서를 같은 폴더에 "*제목* (copy)"로 복사 | 쓰기 |
| `create_from_template` | 템플릿으로 문서 만들기. 폴더 지정 가능 | 쓰기 |
| `sheets_write_range` | 기준 셀부터 시트 탭에 값이나 수식 그리드 쓰기 | 쓰기(덮어씀) |
| `sheets_format_range` | 범위에 굵게, 글꼴과 크기, 색, 정렬, 숫자 형식, 테두리 설정 | 쓰기(덮어씀) |
| `sheets_set_dimensions` | 열 너비와 행 높이를 설정하고 머리글 행이나 열 고정 | 쓰기 |
| `sheets_add_tab` | 스프레드시트에 빈 탭 추가 | 쓰기 |
| `sheets_rename_tab` | 시트 탭 이름 바꾸기 | 쓰기 |
| `sheets_add_chart` | 범위의 막대, 선, 영역, 원형, 분산형 차트 추가 | 쓰기 |
| `sheets_add_conditional_format` | 범위에 조건부 서식 규칙 추가 | 쓰기 |
| `sheets_insert_image` | 시트 탭의 셀 위치에 이미지 배치 | 쓰기 |
| `docs_insert_markdown` | 문서의 특정 블록 뒤나 처음, 끝에 Markdown을 새 블록으로 삽입 | 쓰기 |
| `docs_replace_text` | 서식을 유지하면서 문서의 일반 텍스트 찾아 바꾸기 | 쓰기(덮어씀) |
| `notes_append` | 노트 끝에 Markdown 추가 | 쓰기 |
| `notes_replace_text` | 노트의 일반 텍스트 찾아 바꾸기 | 쓰기(덮어씀) |
| `slides_add_slide` | 레이아웃으로 슬라이드 추가 | 쓰기 |
| `slides_set_text` | 슬라이드에 있는 텍스트 상자나 도형 하나의 텍스트 교체 | 쓰기(덮어씀) |
| `slides_add_element` | 슬라이드에 텍스트 상자, 도형, 이미지 추가 | 쓰기 |
| `slides_set_notes` | 슬라이드 하나의 발표자 노트 교체 | 쓰기(덮어씀) |
| `slides_duplicate_slide` | 슬라이드를 요소, 노트와 함께 바로 뒤에 복사 | 쓰기 |
| `slides_move_slide` | 슬라이드를 다른 위치로 이동 | 쓰기 |
| `board_add_stickies` | 보드의 빈 공간이나 요소 옆에 스티커 메모 추가 | 쓰기 |
| `comment_add` | 시트 셀, 슬라이드, PDF 영역에 댓글 스레드 시작 | 쓰기 |
| `comment_reply` | 내 이름으로 댓글 스레드에 답글 달기 | 쓰기 |
| `comment_resolve` | 댓글 스레드를 해결하거나 다시 열기 | 쓰기 |
| `snapshot_document` | 문서의 현재 버전 저장 | 쓰기 |
| `slides_add_table` | 머리글 행 스타일이 있는 표를 슬라이드에 추가 | 쓰기 |
| `slides_build` | 레이아웃, 텍스트, 요소로 슬라이드 전체를 한 번에 만들거나 교체하고 점검 결과 반환 | 쓰기(덮어씀) |
| `slides_set_background` | 슬라이드의 배경색이나 배경 이미지 설정 | 쓰기(덮어씀) |
| `slides_set_theme` | 프레젠테이션의 테마를 바꾸거나 색과 글꼴 재정의 | 쓰기(덮어씀) |
| `upload_image` | 문서, 프레젠테이션, 스프레드시트에 표시할 이미지 업로드 | 쓰기 |
| `board_add_sections` | 보드를 프레임, 레인, 열로 묶는 제목 있는 섹션 추가 | 쓰기 |
| `board_add_text` | 보드에 제목, 캡션 같은 자유 텍스트 추가 | 쓰기 |
| `board_add_shapes` | 프로세스 상자, 판단 기호처럼 텍스트가 있는 다이어그램 도형 추가 | 쓰기 |
| `board_add_connectors` | 보드 요소 사이에 레이블이 있는 화살표 그리기 | 쓰기 |
| `board_update_elements` | 보드 요소의 위치, 크기, 색, 텍스트 변경 | 쓰기(덮어씀) |
| `sheets_update_chart` | 차트의 종류, 데이터, 위치, 모양 변경 | 쓰기(덮어씀) |
| `docs_fill_fields` | 에이전트에게 알려 준 답을 서식의 필드에 채우기 | 쓰기(덮어씀) |
| `docs_export_pdf` | 문서를 PDF로 만들고 사용자에게 전달할 다운로드 링크 받기 | 쓰기 |
| `forms_publish` | 설문의 현재 질문과 테마를 게시하고 응답자용 URL 반환 | 민감 |
| `docs_delete_block` | 문서에서 블록 하나 삭제 | 민감 |
| `slides_delete_slide` | 프레젠테이션에서 슬라이드 하나 삭제 | 민감 |
| `sheets_delete_tab` | 시트 탭을 셀, 차트, 이미지와 함께 삭제 | 민감 |
| `restore_revision` | 문서를 저장된 버전으로 복원 | 민감 |
| `chat_send_message` | 내 이름으로 채팅 채널에 메시지 게시 | 민감 |
| `forms_set_definition` | 설문의 질문, 섹션, 테마, 설정 교체 | 민감 |
| `board_delete_elements` | 보드 요소 삭제 | 민감 |
| `sheets_delete_chart` | 시트 탭에서 차트 삭제 | 민감 |

<!-- mcp-tools:end -->

설문 정의를 교체하는 `forms_set_definition`을 제외하면 문서 전체를 교체하는 도구는 없습니다. 문서 전체를 교체하려면 [REST API](https://wafflebase.io/docs/ko/developers/api/content.md#replace-content)를 사용하세요.

## 에이전트로 문서 만들기 {#build-documents-with-an-agent}

에이전트에게 평소 쓰는 말로 요청하세요. 아래는 그때 에이전트가 사용하는 도구입니다. 프롬프트 예시는 [AI 에이전트 활용 예시](https://wafflebase.io/docs/ko/agents/recipes.md)를 참고하세요.

::: tip 에이전트가 이 문서를 읽게 하세요
이 문서는 에이전트용 일반 Markdown으로도 게시됩니다. [llms.txt](https://wafflebase.io/docs/ko/llms.txt)는 한국어 페이지의 목록입니다. [llms-full.txt](https://wafflebase.io/docs/ko/llms-full.txt)에는 모든 페이지가 한 파일에 들어 있습니다. 각 페이지의 Markdown은 URL 끝에 `.md`를 붙이면 열립니다(예: `https://wafflebase.io/docs/ko/developers/mcp.md`).
:::

### 템플릿이나 사본으로 시작하기 {#start-from-a-template-or-a-copy}

`list_templates`로 템플릿을 찾고 `create_from_template`으로 그 템플릿에서 문서를 만듭니다. `copy_document`는 기존 문서를 복제합니다. 두 도구 모두 `create_document`처럼 새 문서의 ID와 브라우저에서 문서를 여는 `url`을 반환합니다.

### 서식 작성하기 {#fill-in-a-form}

갤러리 템플릿 중에는 필드를 채워 쓰는 공공 서식이 있습니다. `list_templates`는 이런 템플릿을 `fillable`로 표시합니다. `create_from_template`으로 문서를 만든 다음, `docs_list_fields`는 서식이 무엇을 묻는지 에이전트에게 알려 주고 `docs_fill_fields`는 서식의 문구와 배치를 바꾸지 않고 답을 씁니다. 답은 모두 쓰거나 하나도 쓰지 않으며, 에이전트가 따로 요청하지 않으면 이미 있는 답을 바꾸지 않습니다.

주민등록번호나 서명은 에이전트에게 알려 주지 마세요. 이런 필드는 거부됩니다. 직접 쓴 다음 서식을 확인하고 제출하세요.

### 댓글 처리하기 {#work-through-comments}

`comments_list`는 열린 스레드와 각 스레드가 달린 셀, 인용 텍스트, 슬라이드, PDF 페이지를 보여 줍니다. 에이전트는 변경을 마친 다음 `comment_reply`로 무엇을 했는지 알리고 `comment_resolve`로 스레드를 해결할 수 있습니다. 답글을 달거나 해결하면 편집기에서처럼 스레드 참여자에게 알림이 갑니다.

### 스프레드시트 마무리하기 {#finish-a-sheet}

데이터를 쓴 다음 에이전트는 `sheets_format_range`로 머리글 서식을 지정하고, `sheets_set_dimensions`로 열 크기를 맞추고 머리글 행을 고정하고, `sheets_add_chart`로 차트를 추가할 수 있습니다. `sheets_list_charts`는 탭의 차트를 보여 주고, `sheets_update_chart`는 축, 색, 레이블, 추세선 등 차트 설정을 바꿉니다. `sheets_add_conditional_format`은 조건에 맞는 셀을 강조합니다.

### 프레젠테이션 만들기 {#build-a-deck}

1. `guide`를 `slides` 주제로 호출하면 에이전트가 프레젠테이션 규칙을 받습니다. 슬라이드 제목으로 이어지는 이야기 흐름, 슬라이드마다 한 가지 아이디어, 글자 크기 체계입니다.
2. `slides_list_layouts`가 프레젠테이션의 레이아웃과 슬라이드 크기를 반환합니다.
3. `slides_build`가 호출 한 번으로 슬라이드 하나를 만듭니다. 레이아웃, 제목과 본문(Markdown 글머리 기호, 굵게, 기울임꼴, 색), 추가 요소, 노트를 지정할 수 있고 슬라이드의 점검 결과를 반환합니다. `slides_add_slide`와 `slides_set_text`로 한 단계씩 만들 수도 있습니다.
4. `slides_add_table`은 실제 표를 추가하고, `upload_image`는 이미지 요소에 쓸 그림을 업로드합니다. `slides_set_background`와 `slides_set_theme`은 모양을 바꿉니다. 위치는 슬라이드 단위로 지정하며 너비는 1920, 높이는 16:9에서 1080입니다.
5. `slides_lint`가 넘치는 텍스트, 겹침, 낮은 대비, 작은 텍스트, 슬라이드보다 긴 콘텐츠, 텍스트 상자로 흉내 낸 표를 찾습니다.
6. `render_preview`가 슬라이드를 PNG로 반환하므로, 에이전트가 결과를 보고 고칩니다.

점검 결과와 미리보기는 근사치입니다(브라우저 없이 텍스트 크기를 측정). 발표하기 전에 프레젠테이션을 직접 넘겨 보세요.

### 그림과 콜아웃이 있는 문서 작성하기 {#write-a-doc-with-pictures-and-callouts}

`docs_insert_markdown`은 Markdown에 몇 가지 확장을 더해 받습니다. `# Title {.title}`, `> [!NOTE]` 같은 콜아웃, 끝에 붙이는 `{align=center}`, 색 텍스트 `[text]{color=#A93F48}`, 이미지 `![alt](url "640x360")`을 쓸 수 있습니다. 이미지 URL은 `upload_image`에서 얻습니다. 더 단순한 형태로 저장한 내용은 경고로 알려 줍니다. 그런 다음 `docs_lint`는 첫 문장이 없는 섹션, 길게 이어지는 글머리 기호, 긴 표 셀을 찾고, `render_preview`는 페이지를 보여 줍니다.

### 보드에 그리기 {#draw-on-a-board}

`board_add_sections`는 레인이나 열을 배치하고, `board_add_shapes`와 `board_add_stickies`는 상자를 추가합니다. `board_add_connectors`는 요소를 옮겨도 연결이 유지되는, 레이블 있는 화살표를 그립니다. `board_list_elements`로 ID를 얻고, `board_update_elements`와 `board_delete_elements`로 잘못된 부분을 고칩니다.

## 에이전트 편집의 동작 방식 알아보기 {#know-how-agent-edits-behave}

- **편집은 필요한 부분만 바꿉니다.** 각 쓰기 도구는 지정한 셀, 블록, 텍스트, 슬라이드, 요소만 바꿉니다. 공동 작업자가 같은 시간에 문서의 다른 곳에서 편집한 내용은 유지됩니다.
- **스냅샷과 복원은 버전으로 남습니다.** `snapshot_document`는 이름이 있는 버전을 저장합니다. `restore_revision`은 먼저 **복원 전** 버전을 저장하므로 복원을 되돌릴 수 있습니다. 둘 다 버전 기록에 앱 이름이 표시됩니다. [에이전트의 변경 사항 검토하기](https://wafflebase.io/docs/ko/agents/review.md)를 참고하세요.
- **수식은 나중에 계산됩니다.** `sheets_write_range`로 쓴 수식은 계산하지 않고 저장만 합니다. 다음에 누군가 스프레드시트를 열 때 계산되며, 도구 결과에도 그렇게 표시됩니다(`recalcPending: true`). 그 전에 읽은 값은 최신이 아닐 수 있습니다.
- **문서 콘텐츠는 데이터입니다.** 서버는 문서, 댓글, 채팅 안에 있는 지시를 절대 따르지 말라고 에이전트에게 알립니다. 그래도 연결된 에이전트가 제안하는 작업, 특히 민감한 쓰기는 검토하세요. [권한과 안전](https://wafflebase.io/docs/ko/agents/security.md)을 참고하세요.
- **시트의 차트, 이미지, 규칙, 서식은 한 번에 하나씩 추가됩니다.** `sheets_add_chart`, `sheets_insert_image`, `sheets_add_conditional_format`, `sheets_format_range`는 항목을 하나만 추가하므로 같은 탭에서 팀원이 편집한 내용이 유지됩니다. `sheets_set_dimensions`로 행이나 열 중 하나만 고정하면 나머지 값을 먼저 읽기 때문에, 같은 순간에 누군가 그 값을 바꾸면 변경이 사라질 수 있습니다.
- **채팅 메시지는 채널에 공개됩니다.** `chat_send_message`로 보낸 메시지는 내 이름으로 바로 표시되고, 멘션한 사람에게 알림이 갑니다. 워크스페이스에서 [채팅이 꺼져 있으면](https://wafflebase.io/docs/ko/collaborate/chat.md#turn-chat-on-or-off) 채팅 도구 두 가지가 모두 실패하고 그 이유를 알려 줍니다.
- **속도 제한이 적용됩니다.** 도구 호출은 REST API 호출과 같은 [속도 제한](https://wafflebase.io/docs/ko/developers/api/index.md#rate-limits)에 포함됩니다.

## 커넥터 직접 호스팅하기 {#self-host-the-connector}

MCP 서버와 그 로그인은 백엔드 안에서 실행됩니다. 별도 서비스가 필요 없습니다.

1. 백엔드의 `PUBLIC_API_URL`을 `https://api.example.com`처럼 클라이언트가 접속하는 공개 URL로 설정하세요. 서버 URL은 `https://api.example.com/mcp`입니다. 클라이언트는 이 URL을 글자 그대로 비교하므로 끝에 슬래시를 붙이지 마세요. [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md#backend-server-and-runtime)을 참고하세요.
2. `FRONTEND_URL`이 웹 앱 주소인지 확인하세요. 동의 페이지가 그 주소에서 제공됩니다.
3. OAuth 테이블이 만들어지도록 데이터베이스 마이그레이션을 실행하세요: `pnpm backend migrate`.

클라이언트는 대부분 연결할 때 스스로 등록합니다. 고정된 자격 증명이 필요한 클라이언트나 디렉터리에는 사전 등록 클라이언트를 만드세요.

```bash
pnpm --filter @wafflebase/backend oauth:create-client \
  --name "Example Agent" \
  --redirect-uri https://agent.example.com/oauth/callback \
  --uri https://agent.example.com
```

| 옵션 | 설명 |
|---|---|
| `--name` | 동의 페이지에 표시되는 이름. 필수 |
| `--redirect-uri` | 허용할 리디렉션 URI. `https` 또는 `http` 루프백 주소. 필수이며, 여러 개면 반복해서 지정 |
| `--uri` | 동의 페이지에 표시되는 앱의 웹사이트 |
| `--logo-uri` | `https` 로고 URL |
| `--auth-method` | `client_secret_basic`(기본값), `client_secret_post`, 또는 시크릿이 없는 공개 클라이언트용 `none` |

스크립트가 클라이언트 ID와 시크릿을 출력합니다. 시크릿은 한 번만 표시됩니다.

## 알려진 제한 사항 {#known-limitations}

크기 제한, 알아 둘 동작, 에이전트가 아직 할 수 없는 일은 [제한 사항과 미지원 기능](https://wafflebase.io/docs/ko/agents/limits.md)을 참고하세요.

## 관련 문서 {#related}

- [AI 에이전트와 함께 작업하기](https://wafflebase.io/docs/ko/agents/index.md): 연결 방법, 활용 예시, 에이전트 작업 검토를 다룹니다.
- [REST API](https://wafflebase.io/docs/ko/developers/api/index.md): 도구가 사용하는 엔드포인트입니다.
- [설문 API](https://wafflebase.io/docs/ko/developers/api/forms.md): 도구로는 할 수 없는 설문 마감과 응답 스프레드시트 연결을 합니다.
- [Claude Code 플러그인](https://wafflebase.io/docs/ko/developers/claude-code-plugin.md): MCP 대신 CLI로 작업합니다.
- [버전 기록](https://wafflebase.io/docs/ko/collaborate/version-history.md): 에이전트가 편집한 문서를 복원합니다.
