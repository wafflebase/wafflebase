# 보드에서 회고 진행하기

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

템플릿에서 시작해 투표로 고른 실행 항목과 PDF까지, 보드에서 Start, Stop, Continue 회고를 진행합니다. 약 15분이 걸리며, 따라 하는 동안 보드의 핵심 도구를 익힙니다.

::: info 시작하기 전에
- 문서를 만들 수 있는 워크스페이스가 필요합니다.
- 팀원은 없어도 됩니다. 모든 단계를 혼자 따라 할 수 있습니다.
:::

## 1. 회고 템플릿으로 시작하기 {#_1-start-from-the-retro-template}

1. 워크스페이스에서 **새로 만들기**를 클릭한 다음 **템플릿으로 새로 만들기**를 선택하세요.
2. **공개 갤러리** 탭을 여세요.
3. **Retro (Start / Stop / Continue)** 템플릿을 찾아 **사용**을 클릭하세요.

제목과 섹션 네 개(**Start**, **Stop**, **Continue**, **Action items**)가 있는 보드가 열립니다. 섹션마다 안내용 스티커 메모와 빈 스티커 메모가 하나씩 있습니다.

갤러리에 회고 템플릿이 없으면 **새로 만들기 > 새 보드**로 보드를 만들고 이름이 Start, Stop, Continue인 섹션 세 개를 추가하세요. [섹션으로 아이디어 묶기](https://wafflebase.io/docs/ko/board/sections.md#create-a-section)를 참고하세요.

![템플릿에서 막 만든 회고 보드와 Start, Stop, Continue, Action items 섹션](https://wafflebase.io/docs/images/board/run-a-retro-template.png)

## 2. 팀 초대하기 {#_2-invite-your-team}

1. 오른쪽 위에서 **공유**를 클릭하세요.
2. 팀원을 초대하거나 편집자 액세스 링크를 복사하세요. [문서 공유하기](https://wafflebase.io/docs/ko/collaborate/share.md)를 참고하세요.

팀원이 들어오면 커서와 아바타가 보입니다.

## 3. 스티커 메모 추가하기 {#_3-add-sticky-notes}

1. **Start**의 빈 스티커 메모를 더블클릭하고 `매주 금요일 데모하기`를 입력하세요.
2. `Tab`을 누르세요. 오른쪽에 초록색 스티커 메모가 새로 열립니다. `릴리스 노트 더 일찍 쓰기`를 입력하세요.
3. `Escape`를 눌러 마치세요.
4. 메모가 섹션 밖에 놓였으면 안으로 드래그하세요. 메모가 절반 넘게 들어가면 그 섹션에 속합니다.

여러 개를 한꺼번에 추가하려면 아래 목록을 복사하고 빈 캔버스를 클릭한 다음 `⌘+V` / `Ctrl+V`를 누르세요. 줄마다 스티커 메모가 하나씩 생깁니다. 메모를 **Stop**으로 드래그하세요.

```text
길어지는 스탠드업
막판 범위 변경
하룻밤 넘게 기다리는 리뷰
```

## 4. 중복된 메모 모으기 {#_4-group-the-duplicates}

1. 같은 내용의 스티커 메모를 나란히 드래그해 모으세요.
2. 한 섹션의 메모를 모두 선택하세요. 첫 메모를 클릭한 다음 나머지는 `Shift`를 누른 채 클릭하세요.
3. 상단 도구 모음에서 **배치**를 클릭하고 **자동 정돈**을 선택하세요.

메모가 고른 격자로 정렬됩니다.

## 5. 논의 시간 정하기 {#_5-time-box-the-discussion}

1. 상단 도구 모음에서 **타이머**(스톱워치 아이콘)를 클릭하세요.
2. **분**을 `5`로 정하고 **시작**을 클릭하세요.

모든 사람이 캔버스 왼쪽 위에서 남은 시간을 봅니다.

## 6. 실행할 항목에 투표하기 {#_6-vote-on-what-to-act-on}

1. 상단 도구 모음에서 **투표 시작…**(체크리스트 아이콘)을 클릭하세요.
2. `무엇을 먼저 실행할까요?`를 입력하고, **1인당 투표 수**는 3을 유지한 채 **시작**을 클릭하세요.
3. 투표할 스티커 메모 세 개를 클릭하세요. 투표를 취소하려면 내 점을 클릭하세요.
4. **완료**를 클릭하세요.
5. 모두 마치면 **투표 종료**를 클릭하세요.

**결과** 카드에 메모가 득표 순으로 나열됩니다. 행을 클릭하면 그 메모로 이동합니다.

![3표 중 2표가 남은 투표 카드와 투표 점이 찍힌 스티커 메모](https://wafflebase.io/docs/images/board/run-a-retro-voting.png)

## 7. 실행 항목 적기 {#_7-write-the-action-items}

1. **Action items**에서 **Action, owner, due date** 스티커 메모를 더블클릭하고 텍스트를 `매주 금요일 데모하기, Alice, 5월 30일`로 바꾸세요.
2. `Tab`을 눌러 다음 실행 항목을 추가하고, 마치면 `Escape`를 누르세요.
3. **결과** 카드가 더 필요 없으면 카드에서 **결과 지우기**를 클릭하세요.

## 8. 결과 다운로드하기 {#_8-download-the-result}

1. 헤더에서 **다운로드**(다운로드 아이콘)를 클릭하세요.
2. **PDF로 다운로드**를 선택하세요.

PDF 한 페이지에 보드 전체가 담깁니다. 완성된 보드는 다음과 같습니다.

![Start, Stop, Continue의 메모가 격자로 정돈되고 실행 항목이 두 개 있는 완성된 회고 보드](https://wafflebase.io/docs/images/board/run-a-retro-final.png)

## 다음 단계 {#next-steps}

- [세션 진행하기](https://wafflebase.io/docs/ko/board/facilitate-a-session.md): 스탬프, 스포트라이트, 커서 채팅, 댓글을 사용합니다.
- [섹션으로 아이디어 묶기](https://wafflebase.io/docs/ko/board/sections.md): 공개할 때까지 섹션의 메모를 숨깁니다.
- [단축키](https://wafflebase.io/docs/ko/board/keyboard-shortcuts.md): 더 빠르게 작업합니다.
