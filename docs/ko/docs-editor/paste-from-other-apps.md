# 다른 앱에서 붙여넣기

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

콘텐츠를 문서에 붙여넣으면서 문서에 담을 수 있는 구조는 최대한 유지합니다. `⌘+V` / `Ctrl+V`를 누르거나, 마우스 오른쪽 버튼을 클릭하고 **붙여넣기**를 선택하세요.

마우스 오른쪽 버튼 메뉴의 **붙여넣기**는 처음 쓸 때 클립보드 권한을 요청할 수 있으며, 일반 텍스트와 서식 있는 텍스트만 붙여넣습니다. 이미지나 Wafflebase 문서에서 복사한 콘텐츠를 붙여넣으려면 `⌘+V` / `Ctrl+V`를 누르세요.

## 붙여넣을 때 유지되는 항목 {#what-a-paste-keeps}

문서는 다음 순서로 클립보드를 확인하고 처음 일치하는 형식을 사용합니다.

| 클립보드 내용 | 결과 |
|---|---|
| 스크린샷이나 복사한 그림 같은 이미지 | 커서 위치에 이미지 삽입 |
| Wafflebase 문서에서 복사한 콘텐츠 | 모든 서식을 유지한 같은 콘텐츠 |
| 웹페이지나 워드 프로세서의 서식 있는 텍스트 | 제목, 글머리 기호 목록과 번호 매기기 목록, 링크, 표, 굵게, 기울임꼴, 밑줄, 취소선, 텍스트 색상과 강조 색상, 글꼴 크기 |
| Markdown 표(`\| --- \|` 구분선 아래에 `\| a \| b \|` 같은 행) | 실제 표 |
| 그 밖의 텍스트 | 한 줄에 단락 하나 |

서식 있는 텍스트를 붙여넣으면 이미지, 글꼴 종류, 목록 항목의 수준은 사라집니다.

## 서식 있는 텍스트 붙여넣기 {#paste-formatted-text}

1. 다른 앱에서 텍스트를 복사하세요.
2. 문서에서 넣을 위치를 클릭하고 `⌘+V` / `Ctrl+V`를 누르세요.

제목, 목록, 링크, 글자 스타일이 유지됩니다. 글꼴은 필요하면 [텍스트 서식 지정하기](https://wafflebase.io/docs/ko/docs-editor/format-text.md)를 참고해 다시 적용하세요.

## 일반 텍스트로 붙여넣기 {#paste-as-plain-text}

1. 텍스트를 복사하세요.
2. `⌘+Shift+V` / `Ctrl+Shift+V`를 누르세요.

모든 서식이 사라지고 줄마다 단락이 됩니다. 텍스트는 붙여넣은 위치의 단락 스타일을 따릅니다.

## 스프레드시트 범위나 표 붙여넣기 {#paste-a-spreadsheet-range-or-table}

1. Wafflebase 스프레드시트 같은 스프레드시트에서 셀을 복사하거나 웹페이지에서 표를 복사하세요.
2. 표를 넣을 위치를 클릭하고 `⌘+V` / `Ctrl+V`를 누르세요.

복사한 행과 열로 새 표가 나타납니다.

### 기존 표에 붙여넣기 {#paste-into-an-existing-table}

결과는 복사한 내용에 따라 다릅니다.

- **셀**(스프레드시트 범위, 웹 표, Markdown 표, Wafflebase 표 안에서 선택한 셀)은 커서가 있는 셀부터 표를 채웁니다. 표를 벗어나는 셀은 제외됩니다.
- Wafflebase 문서에서 복사한 **표 전체**는 현재 셀 안에 중첩된 표로 들어갑니다.

기존 표의 크기에 맞추려면 들어갈 자리만큼만 셀을 복사하세요.

## Markdown 붙여넣기 {#paste-markdown}

Markdown 표는 실제 표로 바뀝니다. `# Heading`이나 `- item` 같은 다른 Markdown 줄은 기호가 남은 일반 텍스트로 붙여넣습니다. 서식을 적용하려면 기호를 직접 입력하세요. [텍스트 서식 지정하기](https://wafflebase.io/docs/ko/docs-editor/format-text.md)와 [목록과 들여쓰기 사용하기](https://wafflebase.io/docs/ko/docs-editor/lists-and-indents.md)를 참고하세요.

## 이미지 붙여넣기 {#paste-an-image}

1. 이미지를 복사하거나 스크린샷을 클립보드에 저장하세요.
2. 문서를 클릭하고 `⌘+V` / `Ctrl+V`를 누르세요.

클립보드에 이미지와 텍스트가 모두 있으면 이미지를 붙여넣습니다. 크기와 파일 형식은 [이미지 추가하고 편집하기](https://wafflebase.io/docs/ko/docs-editor/images.md)를 참고하세요.

## 알려진 제한 사항 {#known-limitations}

- 머리글이나 바닥글에는 표를 붙여넣을 수 없습니다. 텍스트는 평소처럼 붙여넣을 수 있습니다.
- 아주 큰 콘텐츠를 붙여넣는 동안에는 **큰 문서를 붙여넣는 중…** 메시지가 표시됩니다. 끝날 때까지 기다린 다음 입력하세요.
- 붙여넣기는 한 단계로 처리됩니다. `⌘+Z` / `Ctrl+Z`를 한 번 누르면 전부 취소됩니다.

## 관련 문서 {#related}

- [표 삽입하고 편집하기](https://wafflebase.io/docs/ko/docs-editor/tables.md): 붙여넣은 표를 다듬습니다.
- [파일 가져오고 내보내기](https://wafflebase.io/docs/ko/files/import-export.md): 붙여넣는 대신 Word 파일 전체를 엽니다.
- [단축키](https://wafflebase.io/docs/ko/docs-editor/keyboard-shortcuts.md): 클립보드 단축키를 확인합니다.
