# 문제 해결

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

화면에 표시된 메시지나 증상을 찾아 해결 방법을 순서대로 따라 하세요.

- 로그인: [로그인 링크 만료](#that-sign-in-link-expired-or-was-started-in-another-tab), [다른 제공업체로 가입된 계정](#an-account-already-exists-for-that-email-address-under-the-other-sign-in-provider), [인증된 이메일 없음](#that-account-has-no-verified-email-address)
- 저장: [저장 안 됨](#the-header-says-not-saved), [다시 연결 중…](#the-header-says-reconnecting), [저장하지 않고 나가시겠습니까?](#leave-without-saving-appears)
- 공유: [링크를 사용할 수 없습니다](#link-unavailable), [읽기 전용 링크](#a-share-link-opens-read-only), [편집자를 선택할 수 없음](#you-can-t-choose-editor-in-the-share-dialog)
- 문서 관리: [문서가 사라짐](#a-document-disappeared), [이동하거나 삭제할 수 없음](#you-can-only-move-documents-you-own), [업로드 용량 초과](#file-is-larger-than-the-100-mb-limit), [Markdown 업로드](#an-uploaded-md-file-didn-t-become-a-note)
- 스프레드시트: [차트에 2행 2열 이상 필요](#select-at-least-2-rows-and-2-columns), [쿼리 거부됨](#only-select-queries-are-allowed), [로컬 레이크하우스 경로 사용 불가](#local-lakehouse-paths-are-disabled-on-this-server)
- 문서: [이미지 업로드 실패](#couldn-t-upload-the-image), [이미지 URL 거부됨](#image-url-must-start-with-http-or-https), [여백 거부됨](#margins-must-be-zero-or-a-positive-number-of-inches), [링크 편집 거부됨](#the-cursor-left-this-link-click-it-again-to-edit-it)
- 설문: [설문이 마감됨](#a-form-says-it-s-no-longer-accepting-responses), [시트에 응답이 없음](#form-responses-don-t-appear-in-the-sheet)
- 데스크톱 앱: [서버가 너무 오래됨](#this-server-is-too-old-for-desktop-sign-in), [로그인이 꺼져 있음](#this-server-has-desktop-sign-in-turned-off), [로그인 시간 초과](#sign-in-timed-out-try-again), [서버에 연결할 수 없음](#can-t-reach-appears-in-the-desktop-app), [Mac 경고](#a-mac-says-wafflebase-is-damaged-or-can-t-be-opened)
- iPhone 및 iPad 앱: [앱 로그인이 꺼져 있음](#this-server-has-sign-in-from-the-wafflebase-app-turned-off)
- 채팅: [채널을 찾을 수 없음](#this-channel-doesn-t-exist-or-you-don-t-have-access-to-it), [메시지를 보낼 수 없음](#you-can-t-message-this-person), [이미 있는 채널 이름](#that-channel-name-is-taken), [채널 전체 알림 두 번](#you-ve-notified-a-channel-twice-in-10-minutes), [새 메시지가 나타나지 않음](#chat-says-reconnecting)
- 기타: [템플릿을 찾을 수 없음](#template-not-found), [버전 기록 없음](#version-history-is-missing), [복원 진행 중](#a-restore-is-already-in-progress), [워크스페이스 설정](#couldn-t-update-the-workspace)

## `로그인 링크가 만료되었거나 다른 탭에서 시작되었습니다` {#that-sign-in-link-expired-or-was-started-in-another-tab}

### 의미 {#what-it-means}

로그인에 시간이 너무 오래 걸렸거나, 다른 탭에서 로그인을 새로 시작해 처음 로그인이 무효가 되었습니다.

### 해결 방법 {#try-this}

1. 다른 Wafflebase 로그인 탭을 모두 닫으세요.
2. 탭 하나에서 **GitHub로 계속하기**(또는 **Google로 계속하기**)를 다시 클릭하세요.

## `이 이메일 주소로 다른 로그인 제공업체에 가입된 계정이 이미 있습니다` {#an-account-already-exists-for-that-email-address-under-the-other-sign-in-provider}

### 의미 {#what-it-means-1}

같은 이메일 주소로 다른 제공업체(GitHub 또는 Google)에서 먼저 로그인한 적이 있습니다.

### 해결 방법 {#try-this-1}

1. 처음 사용한 제공업체로 한 번 로그인하세요.
2. 로그아웃한 다음 새 제공업체로 로그인하세요. 이후로는 새 제공업체도 사용할 수 있습니다.

## `이 계정에는 인증된 이메일 주소가 없습니다` {#that-account-has-no-verified-email-address}

### 의미 {#what-it-means-2}

Wafflebase는 이메일 주소로 로그인하는데, 제공업체가 알려 준 주소 중 인증된 주소가 없습니다. 비슷한 메시지인 `이 계정이 이메일 주소를 공유하지 않았습니다`는 제공업체가 주소를 아예 공유하지 않았다는 뜻입니다.

### 해결 방법 {#try-this-2}

1. GitHub나 Google 계정 설정에서 이메일 주소를 인증하세요.
2. 다시 로그인하거나 다른 제공업체를 사용해 보세요.

## 헤더에 **저장 안 됨**이 표시됨 {#the-header-says-not-saved}

### 의미 {#what-it-means-3}

최근 변경 사항이 서버에 도달하지 않았습니다. 변경 사항은 이 브라우저 탭에만 있으므로 탭을 닫거나 새로고침하면 사라집니다. **저장 안 됨** 알림에서 어떤 경우인지 확인할 수 있습니다.

- *연결이 끊긴 경우*: 연결이 복구되면 변경 사항이 동기화됩니다.
- *서버가 최근 변경 사항을 거부한 경우*: 변경 사항이 저절로 동기화되지 않습니다.

### 해결 방법 {#try-this-3}

1. 탭을 열어 두세요. 새로고침하지 마세요.
2. 연결이 끊겼다면 네트워크에 다시 연결하고 헤더에 **저장됨**이 표시될 때까지 기다리세요.
3. 서버가 변경 사항을 거부했다면 추가한 텍스트를 다른 앱처럼 안전한 곳에 복사하세요. 그런 다음 문서를 새로고침하고 다시 추가하세요.
4. 공유 링크로 문서를 열었다면 링크가 취소되었거나 뷰어 링크로 바뀌었는지 문서 소유자에게 확인하세요.

## 헤더에 **다시 연결 중…** 표시가 나타남 {#the-header-says-reconnecting}

### 의미 {#what-it-means-4}

서버 연결이 끊겼지만 전송을 기다리는 변경 사항은 없습니다. 잃어버린 내용도 없습니다.

### 해결 방법 {#try-this-4}

1. 네트워크 연결을 확인하세요.
2. 기다리세요. 연결이 복구되면 헤더가 **저장됨**으로 돌아갑니다.

## **저장하지 않고 나가시겠습니까?** 메시지가 표시됨 {#leave-without-saving-appears}

### 의미 {#what-it-means-5}

일부 변경 사항이 서버에 도달하기 전에 문서에서 나가려고 했습니다. 지금 나가면 그 변경 사항이 사라집니다.

### 해결 방법 {#try-this-5}

1. **머무르기**를 클릭하세요.
2. 헤더에 **저장됨**이 표시될 때까지 기다린 다음 나가세요.
3. **저장 안 됨**이 표시되면 [헤더에 저장 안 됨이 표시됨](#the-header-says-not-saved)을 참고하세요.

## **링크를 사용할 수 없습니다** {#link-unavailable}

### 의미 {#what-it-means-6}

공유 링크가 더 이상 작동하지 않습니다. 페이지에 이유가 표시됩니다.

- `Share link not found`: 링크가 취소되었거나 문서가 휴지통으로 옮겨졌습니다.
- `공유 링크가 만료되었습니다`: 링크의 만료 시간이 지났습니다.

### 해결 방법 {#try-this-6}

1. 링크 전체를 복사했는지 확인하세요.
2. 문서 소유자에게 새 링크를 요청하세요. 문서가 휴지통에 있다면 복원할 때 링크도 함께 돌아옵니다.

## 공유 링크가 읽기 전용으로 열림 {#a-share-link-opens-read-only}

### 의미 {#what-it-means-7}

뷰어 링크입니다. 헤더에 **보기 전용** 배지가 표시되며, 문서를 읽을 수는 있지만 바꿀 수는 없습니다.

### 해결 방법 {#try-this-7}

1. 문서 소유자에게 편집자 링크를 요청하세요.
2. 같은 워크스페이스의 멤버라면 링크 대신 내 문서 목록에서 문서를 여세요. 멤버는 목록의 모든 문서를 편집할 수 있습니다.

## 공유 대화상자에서 **편집자**를 선택할 수 없음 {#you-can-t-choose-editor-in-the-share-dialog}

### 의미 {#what-it-means-8}

편집자 링크는 문서 작성자나 워크스페이스 소유자만 만들 수 있습니다. 대화상자에 `편집자 링크는 문서 소유자나 워크스페이스 소유자만 만들 수 있습니다.`가 표시됩니다.

### 해결 방법 {#try-this-8}

1. 읽기만 하면 된다면 **뷰어** 링크를 만드세요.
2. 문서 작성자나 워크스페이스 소유자에게 편집자 링크를 만들어 달라고 요청하세요.

## 문서가 사라짐 {#a-document-disappeared}

### 의미 {#what-it-means-9}

누군가 문서를 휴지통이나 폴더로 옮겼을 가능성이 높습니다.

### 해결 방법 {#try-this-9}

1. 폴더를 확인하세요. 문서 목록 위의 **제목으로 검색**은 현재 폴더만 검색합니다.
2. 사이드바에서 **휴지통**을 여세요. 문서 작성자나 워크스페이스 소유자는 **복원**을 클릭할 수 있습니다.
3. 문서가 영구 삭제되었는지 워크스페이스 소유자에게 물어보세요. 영구 삭제는 되돌릴 수 없습니다.

## `내가 소유한 문서만 이동할 수 있습니다` {#you-can-only-move-documents-you-own}

### 의미 {#what-it-means-10}

문서를 이동하거나 휴지통으로 옮기는 일은 문서 작성자나 워크스페이스 소유자만 할 수 있습니다. `내가 소유한 문서만 삭제할 수 있습니다`도 같은 뜻입니다.

### 해결 방법 {#try-this-10}

1. 문서 목록의 **소유자** 열에서 누가 문서를 만들었는지 확인하세요.
2. 그 사람이나 워크스페이스 소유자에게 문서를 이동하거나 삭제해 달라고 요청하세요.

## `파일이 100MB 한도보다 큽니다` {#file-is-larger-than-the-100-mb-limit}

### 의미 {#what-it-means-11}

파일은 하나당 100MB, 이미지는 25MB까지 업로드할 수 있습니다. 한도를 넘은 이미지에는 `파일이 25MB 한도보다 큽니다`가 표시됩니다. 파일은 업로드되지 않으며, 업로드 패널에서 다시 시도할 수도 없습니다.

### 해결 방법 {#try-this-11}

1. 파일을 압축하거나 더 작은 파일로 나누세요.
2. **새로 만들기 > 파일 업로드…** 메뉴에서 작아진 파일을 다시 업로드하세요.

## 업로드한 `.md` 파일이 노트가 되지 않음 {#an-uploaded-md-file-didn-t-become-a-note}

### 의미 {#what-it-means-12}

Markdown 파일을 업로드하면 다운로드할 수 있는 파일로 저장됩니다. 노트는 만들어지지 않습니다.

### 해결 방법 {#try-this-12}

1. 파일을 열어 텍스트를 복사한 다음 새 노트(**새로 만들기 > 새 노트**)에 붙여넣으세요.
2. 명령줄에서 Markdown 파일을 노트로 바꾸려면 `wafflebase notes import`를 사용하세요. [Markdown 파일 가져오기](https://wafflebase.io/docs/ko/developers/cli/documents.md#import-a-markdown-file)를 참고하세요.

## `2행 2열 이상을 선택하세요.` {#select-at-least-2-rows-and-2-columns}

### 의미 {#what-it-means-13}

차트를 만들려면 높이와 너비가 모두 셀 2개 이상인 범위가 필요합니다. 레이블 열 하나와 값 열 하나에 머리글 행이 있어야 합니다. 비슷한 메시지인 `차트를 삽입할 셀 범위를 선택하세요.`는 셀이 아니라 행 전체, 열 전체, 시트 전체를 선택했다는 뜻입니다.

### 해결 방법 {#try-this-13}

1. 머리글 행과 레이블 열을 포함해 데이터를 드래그하세요.
2. **차트 삽입**을 다시 클릭하세요.

[차트 추가하기](https://wafflebase.io/docs/ko/sheets/charts.md)를 참고하세요.

## `Only SELECT queries are allowed` {#only-select-queries-are-allowed}

### 의미 {#what-it-means-14}

데이터 소스 탭은 데이터베이스를 읽기만 합니다. 쿼리는 `SELECT`나 `WITH`로 시작하는 문 하나여야 합니다. 다음 두 메시지도 같은 규칙에서 나옵니다. `Forbidden keyword: …`는 따옴표 안을 포함해 쿼리에 `INSERT`, `UPDATE`, `DELETE` 같은 단어가 있다는 뜻이고, `Multiple statements are not allowed`는 문이 여러 개라는 뜻입니다.

### 해결 방법 {#try-this-14}

1. 쿼리를 `SELECT`나 `WITH`로 시작하세요.
2. 첫 번째 `;` 뒤의 문을 모두 삭제하세요.
3. 따옴표로 묶은 `'delete'`처럼 거부되는 단어가 단독으로 들어간 부분을 삭제하거나 이름을 바꾸세요.
4. **실행**을 다시 클릭하세요.

[데이터베이스 연결하기](https://wafflebase.io/docs/ko/sheets/connect-a-database.md)를 참고하세요.

## `Local lakehouse paths are disabled on this server` {#local-lakehouse-paths-are-disabled-on-this-server}

### 의미 {#what-it-means-15}

연결에 **로컬 파일 시스템(서버에서 설정)** 옵션을 사용했지만 서버 운영자가 로컬 경로를 켜지 않았습니다. 비슷한 메시지인 `… is not allowed by the server`는 사용자 지정 엔드포인트가 운영자의 허용 목록에 없다는 뜻입니다.

### 해결 방법 {#try-this-15}

1. 테이블이 클라우드 스토리지에 있다면 **스토리지**를 해당 서비스로 바꾸고 경로를 입력하세요.
2. 그렇지 않으면 Wafflebase 서버 운영자에게 로컬 경로를 켜거나 엔드포인트를 허용해 달라고 요청하세요. 운영자는 [데이터베이스와 레이크하우스 테이블 연결하기](https://wafflebase.io/docs/ko/developers/self-hosting/optional-features.md#connect-databases-and-lakehouse-tables)를 참고하세요.

[레이크하우스 테이블 읽기](https://wafflebase.io/docs/ko/sheets/lakehouse.md)를 참고하세요.

## `이미지를 업로드하지 못했습니다` {#couldn-t-upload-the-image}

### 의미 {#what-it-means-16}

이미지가 서버에 도달하지 않아 아무것도 삽입되지 않았습니다. 메시지 끝에 자세한 내용이 붙기도 합니다. 흔한 원인은 파일이 10MB를 넘거나, PNG, JPEG, GIF, WebP 이미지가 아니거나, 연결이 끊긴 경우입니다.

### 해결 방법 {#try-this-16}

1. 파일의 형식과 크기를 확인하세요. 필요하면 PNG나 JPEG로 저장하거나 크기를 줄이세요.
2. 연결 상태를 확인한 다음 이미지를 다시 삽입하세요.

[이미지 추가하고 편집하기](https://wafflebase.io/docs/ko/docs-editor/images.md)를 참고하세요.

## `이미지 URL은 http:// 또는 https://로 시작해야 합니다` {#image-url-must-start-with-http-or-https}

### 의미 {#what-it-means-17}

**URL로…** 입력란에 넣은 주소가 완전한 웹 주소가 아닙니다. 비슷한 메시지인 `이미지를 불러오지 못했습니다`는 주소 형식은 맞지만 브라우저가 표시할 수 있는 이미지로 연결되지 않는다는 뜻입니다.

### 해결 방법 {#try-this-17}

1. `https://`를 포함해 이미지 자체의 주소를 복사하세요. 대부분의 브라우저에서는 이미지를 마우스 오른쪽 버튼으로 클릭하고 **Copy image address**(이미지 주소 복사)를 선택하면 됩니다.
2. **URL로…** 입력란에 다시 붙여넣으세요.
3. 그래도 안 되면 이미지를 다운로드해서 업로드하세요.

[이미지 추가하고 편집하기](https://wafflebase.io/docs/ko/docs-editor/images.md)를 참고하세요.

## `여백은 0 이상의 인치 값이어야 합니다.` {#margins-must-be-zero-or-a-positive-number-of-inches}

### 의미 {#what-it-means-18}

**페이지 설정**의 여백 입력란이 비어 있거나 `1 in`, `-1`, `1,5`처럼 단순한 숫자가 아닌 값이 들어 있습니다. 고칠 때까지 **적용**을 클릭할 수 없습니다. 비슷한 메시지인 `왼쪽과 오른쪽 여백이 너무 넓어 내용이 들어갈 공간이 없습니다.`와 `위쪽과 아래쪽 여백이 너무 넓어 내용이 들어갈 공간이 없습니다.`는 페이지에 비해 여백이 너무 넓다는 뜻입니다.

### 해결 방법 {#try-this-18}

1. 각 여백을 `1`이나 `0.75`처럼 인치 단위의 숫자로만 입력하세요.
2. 공간이 없다는 메시지가 표시되면 메시지에 나온 방향의 여백 한 쌍을 줄이세요.
3. **적용**을 클릭하세요.

[여백 바꾸기](https://wafflebase.io/docs/ko/docs-editor/page-layout.md#change-margins)를 참고하세요.

## `커서가 이 링크를 벗어났습니다. 링크를 다시 클릭해 편집하세요.` {#the-cursor-left-this-link-click-it-again-to-edit-it}

### 의미 {#what-it-means-19}

주소를 편집하는 동안 커서가 링크 밖으로 나가서 **적용**을 클릭해도 아무것도 바뀌지 않았습니다. 입력한 주소는 입력란에 그대로 있습니다.

### 해결 방법 {#try-this-19}

1. 입력란에서 주소를 복사하세요.
2. 링크 안을 다시 클릭한 다음 **링크 편집**(연필)을 클릭하세요.
3. 주소를 붙여넣고 **적용**을 클릭하세요.

[링크 추가하기](https://wafflebase.io/docs/ko/docs-editor/format-text.md#add-a-link)를 참고하세요.

## 설문이 더 이상 응답을 받지 않는다고 표시됨 {#a-form-says-it-s-no-longer-accepting-responses}

### 의미 {#what-it-means-20}

누군가 설문의 **응답 받기**를 껐습니다. 응답자에게는 질문 대신 마감 메시지가 표시됩니다. 기본 메시지는 *이 설문지는 더 이상 응답을 받지 않습니다.* 문구입니다. 설문 헤더에는 **게시됨 · 마감**이 표시됩니다.

### 해결 방법 {#try-this-20}

1. 워크스페이스에서 설문을 여세요.
2. 헤더에서 **보내기**를 클릭한 다음 **다시 열기**를 클릭하세요.
3. 또는 **설정** 탭을 열고 **응답 받기**를 켜세요.

응답자는 같은 링크에서 바로 다시 제출할 수 있습니다. [설문 게시하고 응답 모으기](https://wafflebase.io/docs/ko/forms/collect-responses.md)를 참고하세요.

## 설문 응답이 시트에 나타나지 않음 {#form-responses-don-t-appear-in-the-sheet}

### 의미 {#what-it-means-21}

응답은 몇 초 안에 응답 시트에 기록됩니다. 연결된 시트가 없거나, 응답 탭이 삭제되었거나, 시트가 가득 찬 동안에는 응답이 사라지지 않고 대기합니다. 설문의 **응답** 탭에 *시트로 옮기는 중*이거나 *시트를 기다리는* 응답 수가 표시되고, 시트가 절반 이상 차면 **시트 N% 사용 중**이 표시됩니다.

### 해결 방법 {#try-this-21}

1. 몇 초 기다리세요. 행이 기록되면서 **응답** 탭의 숫자가 줄어듭니다.
2. **응답** 탭에 **응답 시트가 없습니다**가 표시되면 **새 시트 연결**을 클릭하세요.
3. 시트가 가득 찼거나 숫자가 줄지 않으면 **설정** 탭을 열고 **응답 시트**에서 **시트 변경…** 버튼을 클릭하세요.
4. **새 시트 연결**을 클릭한 다음 **시트 변경**을 클릭해 확인하세요.

대기 중인 응답은 새 시트로 들어갑니다. 이전 시트에 있던 행은 그대로 남습니다. [설문 응답 검토하기](https://wafflebase.io/docs/ko/forms/review-responses.md)를 참고하세요.

## **템플릿을 찾을 수 없습니다** {#template-not-found}

### 의미 {#what-it-means-22}

템플릿 링크가 잘못되었거나 템플릿 게시가 취소되었습니다.

### 해결 방법 {#try-this-22}

1. 링크 전체를 복사했는지 확인하세요.
2. **갤러리 둘러보기**를 클릭해 비슷한 템플릿을 찾으세요.
3. 템플릿을 공유한 사람에게 아직 게시되어 있는지 물어보세요.

## 버전 기록이 보이지 않음 {#version-history-is-missing}

### 의미 {#what-it-means-23}

버전 기록은 로그인한 워크스페이스 멤버만 볼 수 있습니다. 공유 링크로 연 사람에게는 보이지 않으며, 프레젠테이션의 버전 기록은 휴대폰에서 지원하지 않습니다.

### 해결 방법 {#try-this-23}

1. 로그인한 다음 워크스페이스의 문서 목록에서 문서를 여세요.
2. 프레젠테이션은 너비가 640픽셀 이상인 창에서 여세요.

## `이미 복원이 진행 중입니다` {#a-restore-is-already-in-progress}

### 의미 {#what-it-means-24}

앞서 시작한 복원이 아직 실행 중입니다. 끝날 때까지 다른 복원을 시작할 수 없습니다.

### 해결 방법 {#try-this-24}

1. 첫 번째 복원이 끝날 때까지 몇 초 기다리세요.
2. 다시 시도하세요.

## `워크스페이스를 업데이트하지 못했습니다` {#couldn-t-update-the-workspace}

### 의미 {#what-it-means-25}

변경 사항이 적용되지 않았습니다. 가장 흔한 원인은 두 가지입니다. 워크스페이스 이름과 URL은 소유자만 바꿀 수 있고, 다른 워크스페이스가 이미 그 URL을 사용 중일 수도 있습니다.

### 해결 방법 {#try-this-25}

1. 워크스페이스 소유자에게 변경해 달라고 요청하세요.
2. 내가 소유자라면 다른 URL을 고르고 연결 상태를 확인한 다음 다시 시도하세요.

## `This server is too old for desktop sign-in` {#this-server-is-too-old-for-desktop-sign-in}

### 의미 {#what-it-means-26}

데스크톱 앱이 나오기 전 버전의 Wafflebase 서버에 연결되어 있습니다. 이 서버에는 앱에서 로그인할 수 없습니다.

### 해결 방법 {#try-this-26}

1. 우선 웹 브라우저에서 로그인하세요.
2. 서버 관리자에게 Wafflebase를 업그레이드해 달라고 요청하세요.
3. 공식 서버를 사용하려던 경우라면 **Change server…** 항목을 열고 **Use wafflebase.io**를 클릭하세요. [팀 서버에 연결하기](https://wafflebase.io/docs/ko/start/desktop.md#connect-to-your-team-s-server)를 참고하세요.

## `This server has desktop sign-in turned off` {#this-server-has-desktop-sign-in-turned-off}

### 의미 {#what-it-means-27}

서버에 HTTPS 로그인이 설정되어 있지 않아 데스크톱 앱의 로그인을 거부합니다.

### 해결 방법 {#try-this-27}

1. 우선 웹 브라우저에서 로그인하세요.
2. 서버 관리자에게 [데스크톱 앱 로그인 허용하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#allow-desktop-app-sign-in)를 따라 달라고 요청하세요.

## `Sign-in timed out. Try again.` {#sign-in-timed-out-try-again}

### 의미 {#what-it-means-28}

앱이 5분 동안 기다렸지만 브라우저에서 로그인이 끝나지 않았습니다.

### 해결 방법 {#try-this-28}

1. 브라우저에서 Wafflebase 로그인 탭을 닫으세요.
2. 앱에서 **GitHub로 계속하기**를 다시 클릭하고, 열리는 브라우저 탭에서 남은 단계를 마치세요.

## 데스크톱 앱에 **Can't reach**가 표시됨 {#can-t-reach-appears-in-the-desktop-app}

### 의미 {#what-it-means-29}

앱이 화면에 표시된 주소의 서버에 연결하지 못합니다. 컴퓨터가 오프라인이거나, 주소가 잘못되었거나, 서버가 중단되었을 수 있습니다. 앱은 자동으로 계속 다시 시도합니다.

### 해결 방법 {#try-this-29}

1. 컴퓨터가 인터넷에 연결되어 있는지 확인하세요. 연결되면 앱이 바로 Wafflebase를 엽니다.
2. **Try again**을 클릭하세요.
3. 웹 브라우저에서 그 주소를 여세요. 브라우저에서도 열리지 않으면 서버 관리자에게 문의하세요.
4. 주소가 잘못되었다면 **Change server…** 버튼을 클릭하고 브라우저에서 Wafflebase를 열 때 쓰는 주소를 입력하세요.

## Mac에서 Wafflebase가 손상되었거나 열 수 없다고 표시됨 {#a-mac-says-wafflebase-is-damaged-or-can-t-be-opened}

### 의미 {#what-it-means-30}

Mac 앱은 Apple의 서명과 공증을 받았으므로 공식 링크에서 다운로드한 앱은 경고 없이 열립니다. 경고가 나타나면 대개 다운로드가 덜 끝났거나 다른 곳에서 받은 앱입니다.

### 해결 방법 {#try-this-30}

1. 설치한 Wafflebase 앱을 Mac 휴지통으로 옮기세요.
2. [Mac에 설치하기](https://wafflebase.io/docs/ko/start/desktop.md#install-on-a-mac)의 링크에서 다시 다운로드해 설치하세요.

## `This server has sign-in from the Wafflebase app turned off` {#this-server-has-sign-in-from-the-wafflebase-app-turned-off}

### 의미 {#what-it-means-31}

iPhone 및 iPad 앱의 **Sign-in did not finish** 아래에 표시되는 메시지입니다. 앱을 연결한 서버가 앱 로그인을 허용하지 않습니다. 다음 두 메시지도 의미가 거의 같습니다.

- `This server is too old for mobile sign-in`: 서버가 앱이 나오기 전 버전의 Wafflebase를 실행하고 있습니다.
- `This server does not offer Sign in with Apple to the Wafflebase app`: 서버에 Apple 로그인이 설정되어 있지 않습니다. GitHub 로그인은 작동할 수도 있습니다.

### 해결 방법 {#try-this-31}

1. 우선 웹 브라우저에서 로그인하세요.
2. 서버 관리자에게 [iOS 앱 로그인 허용하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#allow-sign-in-from-the-ios-app)를 따라 달라고 요청하세요.
3. 공식 서버를 사용하려던 경우라면 **Change server…** 버튼을 탭한 다음 **Use wafflebase.io**를 탭하세요. [팀 서버에 연결하기](https://wafflebase.io/docs/ko/start/ios.md#connect-to-your-team-s-server)를 참고하세요.

## **채널이 없거나 액세스 권한이 없습니다.** {#this-channel-doesn-t-exist-or-you-don-t-have-access-to-it}

### 의미 {#what-it-means-32}

채팅 링크가 내가 읽을 수 없는 채널을 가리킵니다. 참여하지 않은 비공개 채널이거나, 다른 워크스페이스의 채널이거나, 더 이상 없는 채널입니다.

### 해결 방법 {#try-this-32}

1. 워크스페이스에 속한 계정으로 로그인했는지 확인하세요.
2. 채널 멤버에게 추가해 달라고 요청하세요. [채널에 사람 추가하기](https://wafflebase.io/docs/ko/collaborate/chat.md#add-people-to-a-channel)를 참고하세요.

## `You can't message this person.` {#you-can-t-message-this-person}

### 의미 {#what-it-means-33}

둘 중 한 사람이 상대를 차단해서 서로 다이렉트 메시지를 보낼 수 없습니다.

### 해결 방법 {#try-this-33}

1. 내가 차단했다면 **계정 설정 > 개인정보**의 **차단한 사용자**에서 차단을 해제하세요. [차단 해제하기](https://wafflebase.io/docs/ko/collaborate/report-and-block.md#unblock-someone)를 참고하세요.
2. 그렇지 않다면 함께 참여한 채널에서 연락하세요.

## `That channel name is taken` {#that-channel-name-is-taken}

### 의미 {#what-it-means-34}

워크스페이스의 다른 채널이 이미 그 이름을 사용합니다. 내게 보이지 않는 비공개 채널도 포함됩니다.

### 해결 방법 {#try-this-34}

1. 팀이나 연도를 넣는 식으로 다른 이름을 고르세요. 예: `q4-planning-sales`

## `You've notified … twice in 10 minutes`가 표시됨 {#you-ve-notified-a-channel-twice-in-10-minutes}

### 의미 {#what-it-means-35}

`@channel`이나 `@here`는 한 채널에서 10분에 최대 두 번 사용할 수 있습니다.

### 해결 방법 {#try-this-35}

1. `@channel`이나 `@here`를 지우고 메시지를 보내거나, 기다렸다가 다시 시도하세요.

## 채팅에 **다시 연결 중…** 표시가 나타남 {#chat-says-reconnecting}

### 의미 {#what-it-means-36}

새 메시지를 받아 오는 연결이 끊겼습니다. 이 연결만 끊겼다면 내가 보내는 메시지는 계속 전송됩니다. 오프라인이라면 메시지에 **보내지 못함**이 표시됩니다. 다시 온라인이 되면 **다시 시도**를 클릭하세요.

### 해결 방법 {#try-this-36}

1. 인터넷 연결을 확인하세요. 연결이 복구되면 새 메시지가 저절로 나타납니다.
2. 채팅에 **세션이 끝나 실시간 업데이트가 중지되었습니다.** 메시지가 표시되면 **새로고침**을 클릭하고 다시 로그인하세요.

## 그래도 해결되지 않으면 {#still-stuck}

[GitHub Issues](https://github.com/wafflebase/wafflebase/issues)에 문제를 신고하세요. 메시지 원문, 문서 유형, 사용 중인 브라우저나 앱을 함께 적어 주세요.

## 관련 문서 {#related}

- [기본 개념](https://wafflebase.io/docs/ko/start/concepts.md): 누가 무엇을 보고 바꿀 수 있는지 알아봅니다
- [문서 공유하기](https://wafflebase.io/docs/ko/collaborate/share.md): 공유 링크를 만들고 취소합니다
- [휴지통](https://wafflebase.io/docs/ko/collaborate/trash.md): 삭제한 문서를 복원합니다
- [버전 기록](https://wafflebase.io/docs/ko/collaborate/version-history.md): 이전 버전을 미리 보고 복원합니다
