# 스프레드시트

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

스프레드시트에서는 수식, 차트, 실시간 데이터를 팀이 함께 편집합니다.

다음과 같은 용도로 사용하세요.

- 입력하는 대로 업데이트되는 수식으로 예산, 할 일 목록, 청구서 관리
- 차트와 피벗 테이블로 데이터 요약
- 데이터베이스 쿼리 결과나 레이크하우스 테이블을 탭으로 읽기

![도구 모음, 이름 상자, 수식 입력줄, 탭 표시줄에 라벨을 붙인 스프레드시트 편집기](https://wafflebase.io/docs/images/sheets/overview-toolbar.png)

## 시작하기 {#get-started}

1. 워크스페이스에서 **새로 만들기**를 클릭하고 **새 스프레드시트**를 선택하세요. **새 스프레드시트**라는 이름의 문서가 **시트1** 탭 하나와 함께 열립니다.
2. 셀을 클릭하고 값이나 `=SUM(B2:B7)` 같은 수식을 입력한 다음 `Enter`를 누르세요. [수식 작성하기](https://wafflebase.io/docs/ko/sheets/formulas.md)를 참고하세요.
3. 오른쪽 위의 **공유**를 클릭해 팀을 초대하세요. [문서 공유하기](https://wafflebase.io/docs/ko/collaborate/share.md)를 참고하세요.

기본 기능을 한 번에 익히려면 [예산표 만들기](https://wafflebase.io/docs/ko/sheets/build-a-budget.md)를 따라 해 보세요.

## 데이터 입력하고 정리하기 {#enter-and-organize-data}

- [셀 편집하고 서식 지정하기](https://wafflebase.io/docs/ko/sheets/edit-and-format.md): 데이터를 입력하고 채우고, 값을 찾고, 숫자 형식, 색상, 테두리, 정렬을 지정합니다
- [행, 열, 탭 다루기](https://wafflebase.io/docs/ko/sheets/rows-columns-tabs.md): 행과 열을 삽입하고, 숨기고, 고정하고, 크기를 조정하며 탭을 관리합니다
- [정렬하고 필터링하기](https://wafflebase.io/docs/ko/sheets/sort-and-filter.md): 열을 기준으로 표를 정렬하고 필요한 행만 표시합니다

## 계산하기 {#calculate}

- [수식 작성하기](https://wafflebase.io/docs/ko/sheets/formulas.md): 수식을 입력하고, 다른 셀과 탭을 참조하고, 함수를 찾습니다
- [함수 참조](https://wafflebase.io/docs/ko/sheets/functions.md): 모든 함수와 구문을 확인합니다

## 시각화하고 요약하기 {#visualize-and-summarize}

- [차트 추가하기](https://wafflebase.io/docs/ko/sheets/charts.md): 범위를 차트로 만듭니다
- [피벗 테이블로 데이터 요약하기](https://wafflebase.io/docs/ko/sheets/pivot-tables.md): 표를 행, 열, 값으로 요약합니다

## 입력 제어하고 강조하기 {#control-input-and-highlight}

- [체크박스, 드롭다운, 데이터 확인 추가하기](https://wafflebase.io/docs/ko/sheets/data-validation.md): 체크박스, 드롭다운 목록, 입력 규칙을 추가합니다
- [조건부 서식으로 셀 강조하기](https://wafflebase.io/docs/ko/sheets/conditional-formatting.md): 규칙과 일치하는 셀에 색을 입힙니다

## 실시간 데이터 연결하기 {#connect-live-data}

- [데이터베이스 연결하기](https://wafflebase.io/docs/ko/sheets/connect-a-database.md): SQL 쿼리 결과를 탭으로 가져옵니다
- [레이크하우스 테이블 읽기](https://wafflebase.io/docs/ko/sheets/lakehouse.md): Iceberg 또는 Delta 테이블을 탭으로 읽습니다

## 확대/축소하기 {#zoom}

도구 모음의 확대/축소 메뉴(**100% ▾**)에서 배율을 고르세요. 포인터 위치를 기준으로 확대/축소하려면 `⌘` / `Ctrl`을 누른 채 스크롤하거나 트랙패드에서 두 손가락을 오므리거나 벌리세요. `⌘+=` / `Ctrl+=` 또는 `⌘+-` / `Ctrl+-`를 눌러 확대하거나 축소하고, `⌘+0` / `Ctrl+0`을 눌러 100%로 돌아갈 수도 있습니다. 배율 범위는 50%~200%입니다. 배율을 바꾸는 동안 현재 배율이 잠시 표시됩니다. Wafflebase는 이 기기에서 스프레드시트마다 배율을 기억합니다.

## 휴대폰에서 {#on-a-phone}

휴대폰에서도 스프레드시트를 보고 편집할 수 있습니다. 셀을 두 번 탭하면 화면 아래쪽 패널에서 편집할 수 있습니다. 두 손가락을 오므리거나 벌리면 확대/축소되고, 셀을 길게 누르면 메뉴가 열립니다. 숫자 형식, 테두리, 차트처럼 도구 모음에 다 들어가지 않는 도구는 ⋮(**서식 옵션 더보기**) 메뉴에 있습니다. [휴대폰에서 Wafflebase 사용하기](https://wafflebase.io/docs/ko/start/phone.md)를 참고하세요.

## 참조 {#reference}

- [단축키](https://wafflebase.io/docs/ko/sheets/keyboard-shortcuts.md)
- [함수 참조](https://wafflebase.io/docs/ko/sheets/functions.md)
- [파일 가져오고 내보내기](https://wafflebase.io/docs/ko/files/import-export.md): `.xlsx` 및 `.csv`
- [댓글 달고 멘션하기](https://wafflebase.io/docs/ko/collaborate/comments.md), [버전 기록 사용하기](https://wafflebase.io/docs/ko/collaborate/version-history.md)

::: tip 자동화하기
연결된 AI 에이전트에게 [서식을 갖춘 예산표를 만들어 달라고](https://wafflebase.io/docs/ko/agents/recipes.md#build-a-formatted-budget-sheet-with-a-chart) 요청하세요. [스프레드시트 CLI](https://wafflebase.io/docs/ko/developers/cli/sheets.md)와 [REST API](https://wafflebase.io/docs/ko/developers/api/sheets.md)로 셀과 탭을 다루는 스크립트를 작성할 수도 있습니다.
:::

## 다음 단계 {#next-steps}

- [예산표 만들기](https://wafflebase.io/docs/ko/sheets/build-a-budget.md): 약 10분 동안 수식과 서식을 연습합니다
- [문서 공유하기](https://wafflebase.io/docs/ko/collaborate/share.md): 공동 작업자를 초대합니다
- [템플릿으로 시작하기](https://wafflebase.io/docs/ko/collaborate/templates.md): 빈 스프레드시트 대신 템플릿에서 시작합니다
