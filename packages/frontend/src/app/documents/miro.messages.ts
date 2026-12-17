import { defineMessages } from "@wafflebase/core/i18n";

/**
 * The Miro board import: the dialog, its progress readout, and the summary
 * of what did not carry over. Miro item type names (`embed`, `card`) come
 * from Miro's API and stay as they are.
 */
export const miroMessages = defineMessages({
  en: {
    dialog: {
      title: "Import a Miro board",
      description:
        "Paste a Miro access token and the board URL. The token is used for this import only — it is never stored. Once the import starts it continues in the background, and its progress is shown in the uploads panel.",
      token: "Access token",
      boardUrl: "Board URL",
      cancel: "Cancel",
      starting: "Starting…",
      import: "Import",
      startFailed:
        "Couldn't start the import. Check your connection and try again.",
    },
    /** The upload-panel row name for a running import. */
    itemLabel: "Miro board",
    /** Title of the board document an import creates (persisted). */
    documentTitle: "Imported Miro board",
    importFailed: "Couldn't import the Miro board",
    creating: "Creating…",
    progress: {
      reading: "Reading board…",
      items: (done: string) => `Reading board… ${done} items`,
      connectors: (done: string) => `Reading connectors… ${done}`,
      images: (done: string, total: string) =>
        `Importing images… ${done}/${total}`,
    },
    summary: {
      count: (type: string, count: number) =>
        count === 1
          ? `1 ${type}`
          : type.endsWith("s")
            ? `${count} ${type}`
            : `${count} ${type}s`,
      connectors: (n: number) => (n === 1 ? "1 connector" : `${n} connectors`),
      freeEnd: (connectors: string) =>
        `${connectors} skipped: not attached at both ends in Miro`,
      targetMissing: (connectors: string) =>
        `${connectors} skipped: their target was not imported`,
      imageFailed: (n: number) => `${n} image(s) failed`,
      imageBudget: (n: number) =>
        `${n} image(s) skipped: the board exceeds the per-import image limit`,
      truncatedOf: (count: number, total: number, what: string) =>
        `only ${count} of ${total} ${what} were imported, because the board is over the import limit`,
      truncated: (what: string, count: number) =>
        `${what} truncated at the import limit (${count})`,
      stalled: (what: string, count: number) =>
        `${what} may be incomplete: Miro stopped returning results after ${count}`,
      otherNote: (reason: string, what: string, count: number) =>
        `${reason} (${what}: ${count})`,
      items: "items",
      shapeKind: (n: number) =>
        `${n} shape(s) with an unrecognized Miro shape type imported as rectangles`,
      parentPosition: (n: number) =>
        `${n} item(s) may be misplaced: their Miro frame could not be resolved`,
      arrowheadKind: (n: number) =>
        `${n} connector end(s) with an unsupported Miro arrowhead imported as plain arrows`,
      connectorCaption: (n: number) =>
        `${n} connector label(s) imported as separate text boxes`,
      otherApproximation: (n: number, kind: string) => `${n} ${kind} approximated`,
      skippedTypes: (list: string) => `${list} skipped`,
      droppedConnectors: (connectors: string) =>
        `${connectors} dropped (endpoint did not resolve)`,
    },
  },
  ko: {
    dialog: {
      title: "Miro 보드 가져오기",
      description:
        "Miro 액세스 토큰과 보드 URL을 붙여넣으세요. 토큰은 이번 가져오기에만 사용되며 저장되지 않습니다. 가져오기가 시작되면 백그라운드에서 계속 진행되고, 진행 상황은 업로드 패널에 표시됩니다.",
      token: "액세스 토큰",
      boardUrl: "보드 URL",
      cancel: "취소",
      starting: "시작하는 중…",
      import: "가져오기",
      startFailed:
        "가져오기를 시작하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
    },
    itemLabel: "Miro 보드",
    documentTitle: "가져온 Miro 보드",
    importFailed: "Miro 보드를 가져오지 못했습니다",
    creating: "만드는 중…",
    progress: {
      reading: "보드를 읽는 중…",
      items: (done: string) => `보드를 읽는 중… 항목 ${done}개`,
      connectors: (done: string) => `연결선을 읽는 중… ${done}`,
      images: (done: string, total: string) =>
        `이미지를 가져오는 중… ${done}/${total}`,
    },
    summary: {
      count: (type: string, count: number) => `${type} ${count}개`,
      connectors: (n: number) => `연결선 ${n}개`,
      freeEnd: (connectors: string) =>
        `${connectors} 건너뜀: Miro에서 양쪽 끝이 연결되지 않았습니다`,
      targetMissing: (connectors: string) =>
        `${connectors} 건너뜀: 연결 대상을 가져오지 못했습니다`,
      imageFailed: (n: number) => `이미지 ${n}개를 가져오지 못했습니다`,
      imageBudget: (n: number) =>
        `이미지 ${n}개 건너뜀: 보드가 가져오기당 이미지 한도를 넘습니다`,
      truncatedOf: (count: number, total: number, what: string) =>
        `보드가 가져오기 한도를 넘어 ${what} ${total}개 중 ${count}개만 가져왔습니다`,
      truncated: (what: string, count: number) =>
        `${what}이(가) 가져오기 한도(${count})에서 잘렸습니다`,
      stalled: (what: string, count: number) =>
        `${what}이(가) 불완전할 수 있습니다: Miro가 ${count}개 이후 결과를 반환하지 않았습니다`,
      otherNote: (reason: string, what: string, count: number) =>
        `${reason} (${what}: ${count})`,
      items: "항목",
      shapeKind: (n: number) =>
        `인식할 수 없는 Miro 도형 유형 ${n}개를 사각형으로 가져왔습니다`,
      parentPosition: (n: number) =>
        `항목 ${n}개의 위치가 잘못되었을 수 있습니다: Miro 프레임을 확인할 수 없습니다`,
      arrowheadKind: (n: number) =>
        `지원하지 않는 Miro 화살촉이 있는 연결선 끝 ${n}개를 일반 화살표로 가져왔습니다`,
      connectorCaption: (n: number) =>
        `연결선 레이블 ${n}개를 별도의 텍스트 상자로 가져왔습니다`,
      otherApproximation: (n: number, kind: string) =>
        `${kind} ${n}개를 근사치로 가져왔습니다`,
      skippedTypes: (list: string) => `${list} 건너뜀`,
      droppedConnectors: (connectors: string) =>
        `${connectors} 제외됨 (끝점을 확인할 수 없음)`,
    },
  },
});
