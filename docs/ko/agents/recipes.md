# AI 에이전트 활용 예시

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

연결된 AI 에이전트에게 평소 말하듯 완성된 문서를 요청하고, 공유하기 전에 결과를 확인하세요.

예시마다 복사해 쓸 프롬프트, 에이전트가 거치는 단계, 직접 확인할 내용이 있습니다. 에이전트의 도구 호출을 따라갈 수 있도록 도구 이름은 코드로 표시했습니다. 에이전트는 만든 문서마다 링크로 답합니다.

::: info 시작하기 전에
- **읽기 및 쓰기** 액세스로 [AI 에이전트를 연결](https://wafflebase.io/docs/ko/agents/connect.md)하세요.
- 프롬프트의 이름을 워크스페이스에 있는 문서 이름으로 바꾸세요.
:::

## 회의 노트로 문서 초안 쓰기 {#draft-a-doc-from-meeting-notes}

```text
"12월 18일 출시 회의" 노트를 읽고 "출시 계획"이라는 문서를 써 줘.
요약, 결정 사항, 담당자가 있는 할 일 목록을 넣어 줘.
```

에이전트는 다음 순서로 작업합니다.

1. `search_documents`로 노트를 찾고 `read_document`로 읽습니다.
2. `create_document`로 문서를 만듭니다.
3. `docs_insert_markdown`으로 제목, 단락, 목록을 씁니다.

모든 결정 사항과 담당자가 노트와 일치하는지 확인하고, 표현은 직접 고치거나 에이전트에게 수정을 요청하세요. 노트 이름을 알려 주는 대신 노트 내용을 채팅에 붙여넣어도 됩니다.

## 서식과 차트가 있는 예산 스프레드시트 만들기 {#build-a-formatted-budget-sheet-with-a-chart}

```text
"1분기 예산" 스프레드시트를 만들어 줘. 열은 항목, 1월, 2월, 3월, 합계로 하고
임대료, 급여, 소프트웨어, 출장 행을 넣어 줘. 합계 행을 추가하고
금액은 통화 형식으로, 머리글은 굵게 하고 고정해 줘. 10,000이 넘는 달은
강조 표시하고, 월별 합계 막대 차트를 추가해 줘.
```

에이전트는 다음 순서로 작업합니다.

1. `create_document`로 스프레드시트를 만듭니다.
2. `sheets_write_range`로 값과 `=SUM()` 수식을 씁니다.
3. `sheets_format_range`로 머리글을 굵게 하고 통화 형식을 설정합니다.
4. `sheets_set_dimensions`로 열 너비를 맞추고 머리글 행을 고정합니다.
5. `sheets_add_conditional_format`으로 강조 규칙을, `sheets_add_chart`로 차트를 추가합니다.

스프레드시트를 열어 합계를 확인하세요. 에이전트가 쓴 수식은 누군가 스프레드시트를 열 때 계산되므로, 그 전에 에이전트가 다시 읽은 값은 최신이 아닐 수 있습니다. 직접 수정하려면 [예산표 만들기](https://wafflebase.io/docs/ko/sheets/build-a-budget.md)를 참고하세요.

## 문서를 프레젠테이션으로 바꾸기 {#turn-a-doc-into-a-deck}

```text
"출시 계획" 문서를 "출시 리뷰"라는 슬라이드 6장짜리 프레젠테이션으로 만들어 줘.
제목 슬라이드, 섹션마다 슬라이드 한 장, 슬라이드마다 발표자 노트를 넣어 줘.
다 만들면 레이아웃에 문제가 없는지 검사해 줘.
```

에이전트는 다음 순서로 작업합니다.

1. `read_document`로 문서를 읽고 `create_document`로 프레젠테이션을 만듭니다.
2. `guide`로 프레젠테이션 작성 지침을 읽고, `slides_list_layouts`로 레이아웃과 슬라이드 크기를 확인합니다.
3. 슬라이드마다 `slides_build`를 한 번 호출해 제목, 본문, 추가 요소, 발표자 노트를 함께 넣고, `slides_add_table`로 표를 추가합니다.
4. `slides_lint`로 넘치는 텍스트, 겹침, 슬라이드를 벗어난 요소, 낮은 대비, 작은 텍스트, 표처럼 흉내 낸 요소를 검사합니다.
5. `render_preview`로 슬라이드를 하나씩 보고 발견한 문제를 고칩니다.

검사 결과와 미리보기는 실제와 조금 다를 수 있으므로 프레젠테이션을 직접 넘겨 보세요. 모양을 바꾸려면 [테마와 레이아웃 바꾸기](https://wafflebase.io/docs/ko/slides/themes-and-layouts.md)를 참고하세요.

## 템플릿으로 시작하기 {#start-from-a-template}

```text
우리 워크스페이스에서 프로젝트 킥오프 템플릿을 찾아
"웹사이트 개편 킥오프" 문서를 만들고, 다음 개요를 바탕으로
목표와 일정을 채워 줘: ...
```

에이전트는 다음 순서로 작업합니다.

1. `list_templates`로 워크스페이스나 공개 갤러리에서 템플릿을 찾습니다.
2. `create_from_template`으로 문서를 만듭니다.
3. `read_document`로 문서를 읽고, `docs_replace_text`나 `sheets_write_range`처럼 문서 유형에 맞는 편집 도구로 내용을 채웁니다.

템플릿의 자리표시자 텍스트가 남아 있지 않은지 확인하세요. 직접 템플릿으로 시작하려면 [템플릿 사용하고 게시하기](https://wafflebase.io/docs/ko/collaborate/templates.md)를 참고하세요.

## 설문으로 응답 모으고 요약하기 {#collect-responses-with-a-form-and-summarize-them}

```text
"워크숍 점심 설문"을 만들어 줘. 이름, 식단 요구 사항
(객관식: 없음, 채식, 비건, 글루텐 프리), 의견을 물어봐 줘.
게시하고 링크를 알려 줘.
```

에이전트는 다음 순서로 작업합니다.

1. `create_document`로 설문을 만듭니다.
2. `forms_set_definition`으로 질문을 설정합니다. 설문 전체를 교체하는 작업이므로 Claude와 ChatGPT는 먼저 묻습니다.
3. `forms_publish`로 게시하고 설문지 링크로 답합니다. 게시하기 전에도 먼저 묻습니다.

링크를 보내기 전에 설문을 열어 질문을 확인하세요. 나중에 "워크숍 점심 설문의 응답을 요약해 줘"라고 요청하세요. 에이전트는 `forms_status`로 응답 수를 확인하고 `forms_responses`로 답변을 읽습니다. 요약은 문서에 쓰거나 채팅 채널에 올릴 수 있습니다. [설문 게시하고 응답 모으기](https://wafflebase.io/docs/ko/forms/collect-responses.md)를 참고하세요.

## 검토 댓글에 답하기 {#answer-review-comments}

```text
"출시 계획"에 열려 있는 댓글을 살펴봐 줘. 요청한 대로 고치고,
스레드마다 무엇을 바꿨는지 답글을 단 다음 해결해 줘.
확실하지 않은 댓글은 건너뛰고 어떤 댓글인지 알려 줘.
```

에이전트는 다음 순서로 작업합니다.

1. `comments_list`로 열린 스레드를 나열합니다. 스레드가 달린 텍스트, 셀, 페이지도 함께 확인합니다.
2. `docs_replace_text`처럼 문서 유형에 맞는 편집 도구로 하나씩 수정합니다.
3. `comment_reply`로 답글을 달고 `comment_resolve`로 스레드를 닫습니다.

답글을 달거나 해결하면 스레드에 참여한 사람에게 알림이 가며, 에이전트를 연결한 사람의 이름이 표시됩니다. 에이전트의 답글을 읽고, 변경에 동의하지 않는 스레드는 다시 여세요. [댓글 달고 멘션하기](https://wafflebase.io/docs/ko/collaborate/comments.md)를 참고하세요.

## 관련 문서 {#related}

- [에이전트의 변경 사항 검토하기](https://wafflebase.io/docs/ko/agents/review.md): 에이전트의 편집을 확인하고 되돌립니다
- [제한 사항과 미지원 기능](https://wafflebase.io/docs/ko/agents/limits.md): 큰 작업을 요청하기 전에 확인합니다
- [MCP 서버 사용하기](https://wafflebase.io/docs/ko/developers/mcp.md#tools): 모든 도구와 하는 일을 알아봅니다
