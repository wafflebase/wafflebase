# 응답 검토하기

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

설문 답변의 요약을 보고, 개별 응답을 넘겨 보고, 응답 시트에서 응답을 다룹니다.

::: info 시작하기 전에
- 설문을 게시하고 응답 시트를 연결해야 합니다. [설문 게시하고 응답 모으기](https://wafflebase.io/docs/ko/forms/collect-responses.md)를 참고하세요.
- 모든 응답은 연결된 시트의 행입니다. **응답** 탭은 그 시트를 읽어 표시합니다.
:::

## 답변 요약 보기 {#see-a-summary-of-the-answers}

1. 설문을 열고 **응답** 탭을 클릭하세요.
2. **요약**을 클릭하세요.

질문마다 카드가 하나씩 있고, "15개 중 12개 응답"처럼 답변 수가 표시됩니다.

- **객관식**, **체크박스**, **드롭다운**은 옵션마다 막대와 함께 개수와 비율을 보여 줍니다. 체크박스는 응답자가 여러 옵션을 고를 수 있어 비율의 합이 100%를 넘을 수 있습니다.
- **선형 배율**은 점수마다, **별점**은 별 개수마다 막대를 보여 줍니다.
- **단답형**, **장문형**, **날짜**, **시간**, **날짜, 시간**은 **최근 답변**에 최근 답변 다섯 개를 보여 줍니다.

![팀별 막대와 세션 선택 질문의 최근 세션 시간 다섯 개가 있는 응답 요약](https://wafflebase.io/docs/images/forms/review-responses-summary.png)

요약은 처음 1,000개 응답을 기준으로 합니다. 응답이 더 많으면 몇 개를 기준으로 했는지 안내가 표시됩니다. 전체 응답은 시트에서 확인하세요.

## 개별 응답 읽기 {#read-individual-responses}

1. **응답** 탭에서 **개별 보기**를 클릭하세요.
2. **이전**이나 **다음**을 클릭해 응답을 넘기세요. 처음에는 가장 최근 응답이 열립니다.
3. 특정 응답으로 이동하려면 **응답** 입력란에 번호를 입력하고 `Enter`를 누르세요.

![이전, 다음, 응답 입력란, 시트에서 행 열기와 함께 응답 14 / 14를 보여 주는 개별 보기](https://wafflebase.io/docs/images/forms/review-responses-individual.png)

각 응답에는 **제출 시각**과 모든 답변이 표시되고, 건너뛴 질문에는 **응답 없음**이 표시됩니다. 상태나 담당자처럼 시트에 직접 추가한 열은 **기타 열**에 나타납니다.

시트에서 응답을 보려면 **시트에서 행 열기**를 클릭하세요. 새 탭에서 시트가 그 행으로 열립니다.

## 시트 상태 확인하기 {#check-the-sheet-s-status}

**응답** 탭 위쪽에는 연결된 시트와 **시트에서 열기** 버튼이 있습니다. 다음 내용도 표시됩니다.

- 새 응답을 시트에 쓰는 동안 **N개 시트로 옮기는 중**이 표시됩니다. 보통 몇 초 안에 끝납니다.
- 시트가 절반 넘게 차면 **시트 62% 사용 중** 같은 표시가 나타납니다. 80%가 되면 **설정**에서 새 시트를 연결하라는 경고가 나타납니다.

연결된 시트가 없으면 탭에 **응답 시트가 없습니다**와 기다리는 응답 수가 표시됩니다. 시트를 만들려면 **새 시트 연결**을 클릭하세요. 기다리는 응답은 보관했다가 시트를 연결하면 기록합니다.

## 새 응답 알림 받기 {#get-notified-of-new-responses}

1. **설정** 탭을 여세요.
2. **응답** 아래에서 **새 응답 알림 받기**를 켜세요.

설문을 만든 사람이 종 아이콘에서 알림을 받고, [iPhone 및 iPad 앱](https://wafflebase.io/docs/ko/start/ios.md)에서는 푸시 알림을 받습니다. 새 응답은 읽을 때까지 알림 하나에 모입니다. 이메일 알림은 없습니다.

## 시트에서 응답 분석하기 {#analyze-responses-in-the-sheet}

1. **응답** 탭에서 **시트에서 열기**를 클릭하세요.
2. **설문 응답** 탭을 다른 시트 탭과 똑같이 사용하세요.

예를 들어 다음 작업을 할 수 있습니다.

- [정렬하고 필터링](https://wafflebase.io/docs/ko/sheets/sort-and-filter.md)해 후속 조치가 필요한 답변 찾기
- 질문의 답변으로 [차트 추가하기](https://wafflebase.io/docs/ko/sheets/charts.md)
- [피벗 테이블을 만들어](https://wafflebase.io/docs/ko/sheets/pivot-tables.md) 옵션별 답변 수 세기
- [조건부 서식을 추가해](https://wafflebase.io/docs/ko/sheets/conditional-formatting.md) 답변 강조하기
- 답변 옆에 상태, 담당자, 메모 같은 열 직접 추가하기

작업하는 동안에도 새 응답은 계속 알맞은 열에 기록됩니다.

## 응답 내보내기 {#export-responses}

응답을 파일로 저장하려면 응답 시트를 열고 헤더에서 내보내세요. 설문 자체에는 내보내기가 없습니다.

스크립트에서는 [CLI](https://wafflebase.io/docs/ko/developers/cli/forms.md)를 사용하세요. 다음 명령은 응답을 최대 1,000개까지 CSV로 저장합니다. 응답마다 한 행, 질문마다 한 열입니다.

```bash
wafflebase forms responses <form-id> --limit 1000 --format csv > responses.csv
```

응답이 1,000개보다 많으면 `--offset`을 추가해 다음 페이지를 읽으세요. 편집기마다 내보낼 수 있는 형식은 [파일 가져오고 내보내기](https://wafflebase.io/docs/ko/files/import-export.md)를 참고하세요.

## 응답 편집하거나 제거하기 {#edit-or-remove-a-response}

설문에서는 응답을 편집하거나 삭제할 수 없습니다. 응답을 고치거나 제거하려면 응답 시트에서 그 행을 편집하거나 삭제하세요. 시트의 내용이 **응답** 탭에 반영됩니다.

## 알려진 제한 사항 {#known-limitations}

- 요약은 처음 1,000개 응답만 다룹니다.
- 텍스트, 날짜, 시간 질문의 요약에는 최근 답변 다섯 개만 표시됩니다. 나머지는 시트나 **개별 보기**에서 읽으세요.
- 설문에서 응답을 내보내거나 편집하거나 삭제할 수 없습니다. 시트를 편집하거나 CLI로 내보내세요.

## 관련 문서 {#related}

- [설문 게시하고 응답 모으기](https://wafflebase.io/docs/ko/forms/collect-responses.md): 시트를 연결하고 설문을 보냅니다.
- [스프레드시트](https://wafflebase.io/docs/ko/sheets/index.md): 응답 시트를 다룹니다.
- [문서 공유하기](https://wafflebase.io/docs/ko/collaborate/share.md): 팀원에게 응답 시트 액세스를 줍니다.
