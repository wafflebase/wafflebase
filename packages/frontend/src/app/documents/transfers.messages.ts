import { defineMessages } from "@wafflebase/core/i18n";

/** Uploads and downloads: the queues' row reasons and the transfers panel. */
export const transfersMessages = defineMessages({
  en: {
    upload: {
      failed: "Couldn't upload this file. Check your connection and retry.",
      chunkStale: "Couldn't load the importer. Reload the page, then retry.",
      tooLarge: (mb: number) => `File is larger than the ${mb} MB limit`,
      truncated: (rows: string) => `Only the first ${rows} rows were imported.`,
      skippedCharts: (n: number) =>
        `${n} chart(s) that sheets can't show skipped`,
      skippedConditionalFormats: (n: number) =>
        `${n} conditional formatting rule(s) that sheets don't have skipped`,
      skippedHyperlinks: (n: number) =>
        `${n} link(s) that cells can't keep skipped`,
      skippedFormulas: (n: number) => `${n} formula(s) kept as values`,
      skippedDataValidations: (n: number) =>
        `${n} data validation rule(s) that sheets don't have skipped`,
      skippedFilters: (n: number) =>
        `${n} filter condition(s) that sheets don't have skipped`,
      skippedComments: (n: number) => `${n} comment(s) skipped`,
      unsupportedImages: (n: number) =>
        `${n} image(s) in an unsupported format skipped`,
      /** Titles of documents an import creates (persisted). */
      importedDocument: "Imported Document",
      importedPresentation: "Imported Presentation",
      importedNote: "Imported Note",
      untitledPdf: "Untitled PDF",
      untitledImage: "Untitled Image",
      untitledFile: "Untitled File",
      hwpEncrypted: "Password-protected Hangul documents can't be imported. Remove the password in Hangul, then upload again.",
      hwpInvalid: "This file isn't a readable Hangul (.hwp/.hwpx) document. It may be damaged.",
      hwpLimit: "This Hangul document is too large or complex to import. Split it into smaller files in Hangul, then upload them.",
      hwpUnsupported: "This Hangul file version isn't supported. Save it as .hwpx in Hangul, then upload again.",
      noteKeptAsFile: "Saved as a file. Only UTF-8 Markdown up to 4 MB opens as a note.",
      noteKeptExisting: "This note already has other text, so the file wasn't added. To import it, upload the file again.",
    },
    download: {
      failed: "Couldn't download this file. Check your connection and retry.",
      saveFailed: "Couldn't save this file. Retry.",
      zipFailed: "Couldn't zip the files. Retry to save this one alone.",
      unconfirmed:
        "Couldn't confirm the save. Check your files before retrying.",
      noAccess: "You no longer have access to this file.",
      gone: "This file no longer exists.",
    },
    panel: {
      open: "Open",
      retryUpload: (name: string) => `Retry uploading ${name}`,
      failedItem: (name: string) => `${name} failed`,
      saved: "Saved",
      savedToFiles: "Saved to Files",
      savedToDownloads: "Saved to Downloads",
      savedIn: (zip: string) => `Saved in ${zip}`,
      retryDownload: (name: string) => `Retry downloading ${name}`,
      waiting: "Waiting…",
      waitingForRest: "Downloaded, waiting for the rest",
      saving: "Saving…",
      progress: (loaded: string, total: string) => `${loaded} of ${total}`,
      downloadingFile: (name: string) => `Downloading ${name}`,
      removeDownload: (name: string) => `Remove ${name} from download list`,
      removeUpload: (name: string) => `Remove ${name} from upload list`,
      uploading: (n: number) =>
        n === 1 ? "Uploading 1 item…" : `Uploading ${n} items…`,
      downloading: (n: number) =>
        n === 1 ? "Downloading 1 file…" : `Downloading ${n} files…`,
      uploads: "Uploads",
      downloads: "Downloads",
      both: "Uploads and downloads",
      expand: "Expand transfers panel",
      collapse: "Collapse transfers panel",
      clearFinished: "Clear finished items",
      notRetryable: (reason: string) =>
        `${reason}. Start the import again to retry.`,
    },
  },
  ko: {
    upload: {
      failed:
        "이 파일을 업로드하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
      chunkStale:
        "가져오기 도구를 불러오지 못했습니다. 페이지를 새로고침한 뒤 다시 시도하세요.",
      tooLarge: (mb: number) => `파일이 ${mb}MB 한도보다 큽니다`,
      truncated: (rows: string) => `처음 ${rows}개 행만 가져왔습니다.`,
      skippedCharts: (n: number) => `시트에서 표시할 수 없는 차트 ${n}개 건너뜀`,
      skippedConditionalFormats: (n: number) =>
        `시트에 없는 조건부 서식 규칙 ${n}개 건너뜀`,
      skippedHyperlinks: (n: number) =>
        `셀에 넣을 수 없는 링크 ${n}개 건너뜀`,
      skippedFormulas: (n: number) => `수식 ${n}개를 값으로 저장함`,
      skippedDataValidations: (n: number) =>
        `시트에서 지원하지 않는 데이터 확인 규칙 ${n}개 건너뜀`,
      skippedFilters: (n: number) =>
        `시트에서 지원하지 않는 필터 조건 ${n}개 건너뜀`,
      skippedComments: (n: number) => `댓글 ${n}개 건너뜀`,
      unsupportedImages: (n: number) =>
        `지원하지 않는 형식의 이미지 ${n}개 건너뜀`,
      importedDocument: "가져온 문서",
      importedPresentation: "가져온 프레젠테이션",
      importedNote: "가져온 노트",
      untitledPdf: "제목 없는 PDF",
      untitledImage: "제목 없는 이미지",
      untitledFile: "제목 없는 파일",
      hwpEncrypted: "암호가 걸린 한글 문서는 가져올 수 없습니다. 한글에서 암호를 해제한 뒤 다시 올려 주세요.",
      hwpInvalid: "읽을 수 있는 한글(.hwp/.hwpx) 문서가 아닙니다. 파일이 손상되었을 수 있습니다.",
      hwpLimit: "한글 문서가 너무 크거나 복잡해서 가져올 수 없습니다. 한글에서 여러 파일로 나눈 뒤 올려 주세요.",
      hwpUnsupported: "지원하지 않는 한글 파일 버전입니다. 한글에서 .hwpx로 저장한 뒤 다시 올려 주세요.",
      noteKeptAsFile: "파일로 저장했습니다. 4MB 이하의 UTF-8 Markdown만 노트로 열 수 있습니다.",
      noteKeptExisting: "노트에 이미 다른 내용이 있어 파일을 넣지 않았습니다. 가져오려면 파일을 다시 올려 주세요.",
    },
    download: {
      failed:
        "이 파일을 다운로드하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
      saveFailed: "이 파일을 저장하지 못했습니다. 다시 시도하세요.",
      zipFailed:
        "파일을 압축하지 못했습니다. 이 파일만 따로 저장하려면 다시 시도하세요.",
      unconfirmed:
        "저장되었는지 확인하지 못했습니다. 다시 시도하기 전에 파일을 확인하세요.",
      noAccess: "더 이상 이 파일에 액세스할 수 없습니다.",
      gone: "이 파일이 더 이상 존재하지 않습니다.",
    },
    panel: {
      open: "열기",
      retryUpload: (name: string) => `${name} 업로드 다시 시도`,
      failedItem: (name: string) => `${name} 실패`,
      saved: "저장됨",
      savedToFiles: "파일 앱에 저장됨",
      savedToDownloads: "다운로드 폴더에 저장됨",
      savedIn: (zip: string) => `${zip}에 저장됨`,
      retryDownload: (name: string) => `${name} 다운로드 다시 시도`,
      waiting: "대기 중…",
      waitingForRest: "다운로드됨, 나머지를 기다리는 중",
      saving: "저장 중…",
      progress: (loaded: string, total: string) => `${total} 중 ${loaded}`,
      downloadingFile: (name: string) => `${name} 다운로드 중`,
      removeDownload: (name: string) => `다운로드 목록에서 ${name} 제거`,
      removeUpload: (name: string) => `업로드 목록에서 ${name} 제거`,
      uploading: (n: number) => `항목 ${n}개 업로드 중…`,
      downloading: (n: number) => `파일 ${n}개 다운로드 중…`,
      uploads: "업로드",
      downloads: "다운로드",
      both: "업로드 및 다운로드",
      expand: "전송 패널 펼치기",
      collapse: "전송 패널 접기",
      clearFinished: "완료된 항목 지우기",
      notRetryable: (reason: string) =>
        `${reason}. 다시 시도하려면 가져오기를 다시 시작하세요.`,
    },
  },
});
