# 단축키

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

서식 지정, 편집, 텍스트 찾기, 접기에 쓰는 노트 편집기의 모든 단축키입니다.

**표기 방식.** 항목마다 Mac 키를 먼저 쓰고 Windows와 Linux 키를 뒤에 씁니다. 단축키는 소스 창에서 작동하므로 먼저 소스 창을 클릭하세요. `⌘+/` / `Ctrl+/`를 누르면 편집기의 단축키 목록이 열리고, 도구 모음 버튼을 가리키면 도구 설명에 단축키가 나타납니다. `⌘` / `Ctrl`을 누르고 있을 때 나타나는 힌트는 [모든 편집기의 단축키](https://wafflebase.io/docs/ko/start/keyboard-shortcuts.md)를 참고하세요.

::: info Vim 모드
**편집기 설정 > 키보드 > Vim**을 선택하면 Vim 고유의 키를 사용합니다. 아래 서식 단축키는 Mac에서는 계속 작동하지만, Vim이 같은 `Ctrl` 키를 쓰는 Windows와 Linux에서는 꺼집니다. 실행 취소는 `u`, 다시 실행은 `Ctrl+R`입니다.
:::

## 자주 쓰는 단축키 {#most-used}

| 작업 | 키 |
|---|---|
| 굵게 | `⌘+B` / `Ctrl+B` |
| 기울임꼴 | `⌘+I` / `Ctrl+I` |
| 링크 추가 또는 삭제 | `⌘+K` / `Ctrl+K` |
| 실행 취소 | `⌘+Z` / `Ctrl+Z` |
| 다시 실행 | `⌘+Shift+Z` / `Ctrl+Shift+Z` 또는 `Ctrl+Y` |
| 찾기 및 바꾸기 | `⌘+F` / `Ctrl+F` |

## 이동 {#navigation}

| 작업 | 키 |
|---|---|
| 다음 일치 항목(찾기 패널) | `⌘+G` / `Ctrl+G`, 또는 찾기 입력란에서 `Enter` |
| 이전 일치 항목 | `⌘+Shift+G` / `Ctrl+Shift+G` |
| 찾기 패널 닫기 | `Escape` |
| 줄 번호로 이동 | `⌘+Option+G` / `Ctrl+Alt+G` |
| 노트의 처음 또는 끝 | `⌘+↑` 또는 `⌘+↓` / `Ctrl+Home` 또는 `Ctrl+End` |
| 편집기에서 나가기 | `Escape` |

`Escape`를 누르면 먼저 찾기 패널이나 제안 목록이 닫힙니다. 한 번 더 누르면 포커스가 편집기 밖으로 이동합니다. Vim 모드에서는 `Escape`로 편집기에서 나갈 수 없습니다. 먼저 `Option+Shift+M` / `Ctrl+M`을 눌러 `Tab`이 들여쓰기 대신 포커스를 옮기게 한 다음 `Tab`을 눌러 나가세요.

## 선택 {#selection}

| 작업 | 키 |
|---|---|
| 모두 선택 | `⌘+A` / `Ctrl+A` |
| 현재 줄 선택 | `Ctrl+L` / `Alt+L` |
| 선택한 텍스트와 일치하는 다음 항목 선택 | `⌘+D` / `Ctrl+D` |
| 선택한 텍스트와 일치하는 모든 항목 선택 | `⌘+Shift+L` / `Ctrl+Shift+L` |
| 위나 아래에 커서 추가 | `⌘+Option+↑` 또는 `↓` / `Ctrl+Alt+↑` 또는 `↓` |
| 클릭한 위치에 커서 추가 | `⌘` / `Ctrl`을 누른 채 클릭 |
| 사각형 영역 선택 | `Option` / `Alt`를 누른 채 드래그 |

## 편집 {#editing}

| 작업 | 키 |
|---|---|
| 줄이나 선택 영역 들여쓰기 | `Tab` |
| 들여쓰기 한 단계 줄이기 | `Shift+Tab` |
| 다음 줄에서 목록이나 인용 이어 쓰기 | `Enter` |
| 줄을 위나 아래로 이동 | `Option+↑` 또는 `↓` / `Alt+↑` 또는 `↓` |
| 줄을 위나 아래로 복사 | `Shift+Option+↑` 또는 `↓` / `Shift+Alt+↑` 또는 `↓` |
| 줄 삭제 | `⌘+Shift+K` / `Ctrl+Shift+K` |
| 아래에 빈 줄 삽입 | `⌘+Enter` / `Ctrl+Enter` |
| 복사, 잘라내기, 붙여넣기 | `⌘+C`, `⌘+X`, `⌘+V` / `Ctrl+C`, `Ctrl+X`, `Ctrl+V` |

`Tab`은 텍스트 자체를 들여씁니다. 목록 항목을 한 단계 아래로 넣으려면 도구 모음에서 **들여쓰기**를 클릭해도 됩니다.

## 서식 {#formatting}

| 작업 | 키 |
|---|---|
| 굵게 | `⌘+B` / `Ctrl+B` |
| 기울임꼴 | `⌘+I` / `Ctrl+I` |
| 취소선 | `⌘+Shift+X` / `Ctrl+Shift+X` |
| 링크 추가 또는 삭제 | `⌘+K` / `Ctrl+K` |
| 번호 매기기 목록 | `⌘+Shift+7` / `Ctrl+Shift+7` |
| 글머리 기호 목록 | `⌘+Shift+8` / `Ctrl+Shift+8` |
| 체크리스트 | `⌘+Shift+9` / `Ctrl+Shift+9` |
| 제목 1~6 | `⌘+Option+1`~`6` / `Ctrl+Alt+1`~`6` |
| 일반 텍스트 | `⌘+Option+0` / `Ctrl+Alt+0` |

## 보기 {#view}

| 작업 | 키 |
|---|---|
| 커서 위치의 제목이나 블록 접기 | `⌘+Option+[` / `Ctrl+Shift+[` |
| 접은 부분 펼치기 | `⌘+Option+]` / `Ctrl+Shift+]` |
| 모두 접기 | `Ctrl+Option+[` / `Ctrl+Alt+[` |
| 모두 펼치기 | `Ctrl+Option+]` / `Ctrl+Alt+]` |
| 확대 | `⌘+=` / `Ctrl+=` |
| 축소 | `⌘+-` / `Ctrl+-` |
| 확대/축소를 100%로 초기화 | `⌘+0` / `Ctrl+0` |
| 단축키 목록 보기 | `⌘+/` / `Ctrl+/` |
| 확대/축소 | `⌘` / `Ctrl`을 누른 채 스크롤하거나 두 손가락 오므리기/벌리기 |

제목이나 코드 블록 옆 여백의 화살표를 클릭해 접을 수도 있습니다.

## 관련 문서 {#related}

- [노트 작성하고 서식 지정하기](https://wafflebase.io/docs/ko/notes/write-and-format.md): 도구 모음과 편집기 설정을 알아봅니다.
- [Markdown 참조](https://wafflebase.io/docs/ko/notes/markdown-reference.md): 서식별 구문을 확인합니다.
- [노트](https://wafflebase.io/docs/ko/notes/index.md): 편집기 전체를 살펴봅니다.
