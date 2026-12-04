/*
 * Wafflebase app-shell service worker.
 *
 * Lets the app's own UI open with no network: the desktop app on a plane,
 * or a browser tab reopened while the server is down. It is deliberately
 * narrow (docs/design/frontend.md § Offline app shell):
 *
 * - Navigations are network-first. Whenever the server answers, its answer is
 *   used, whatever the status, so a deploy reaches users on their next load
 *   and nobody is held on an old build. A navigation that cannot reach the
 *   server, or gets no answer within NAVIGATION_TIMEOUT_MS while a cached shell
 *   exists, is answered with the cached `index.html`.
 * - `assets/` files are content-hashed by Vite, so they are cache-first: a
 *   name never changes content. The boot set is precached at install; every
 *   other chunk is cached the first time the app loads it, so an editor
 *   opened online once also opens offline.
 * - Everything else passes straight through untouched: other origins (the
 *   API, Yorkie, fonts), non-GET requests, the `/docs` site that shares this
 *   origin, and backend paths a same-origin deployment may serve. Nothing
 *   that carries a session or document content is ever stored.
 *
 * Plain JavaScript with no imports, so the file that ships is the file the
 * tests run (`tests/service-worker/sw.test.ts`). The build replaces the
 * manifest token below with this build's version, boot set and asset list
 * (`service-worker/plugin.ts`); a new deploy therefore changes this file's
 * bytes, which is what makes the browser install the new worker.
 */

/** @type {{ version: string, base: string, precache: string[], assets: string[] }} */
const MANIFEST = {"version":"d5ff01f14e498de0","base":"/","precache":["/assets/PrivateRoute-CWc0nP1w.js","/assets/chat-cache-wAJ6nKZy.js","/assets/index-C6Wvunu5.js","/assets/index-CrXGVZca.css","/assets/page-title-bnAFZUaK.js","/assets/use-chat-badge-CbFnJHXi.js","/assets/use-chat-stream-DMW-qYQY.js","/assets/vendor-app-D0iuksFt.js","/assets/vendor-react-mBXy0zzs.js","/assets/vendor-ui-DryKBp9L.js","/assets/vendor-yorkie-DpFuDPDx.js"],"assets":["/assets/AuthorAvatar-I1v7Pqz0.js","/assets/CommentSidePanel-B3MSZdXV.js","/assets/CommentThreadCard-D64mT-2x.js","/assets/IconArrowDown-NCB3Xicq.js","/assets/IconArrowUp-D5P1s5Id.js","/assets/IconBorderAll-Cys85b5t.js","/assets/IconBrush-C7s_7_b6.js","/assets/IconChevronDown-CM0Yz3fG.js","/assets/IconChevronRight-DDE18W4e.js","/assets/IconChevronUp-CfUQOitR.js","/assets/IconCopy-Dq6e-JrC.js","/assets/IconCut-BFe6paR5.js","/assets/IconDotsVertical-CIKt62f2.js","/assets/IconDownload-CzT-peeS.js","/assets/IconEye-DbzQ9RKM.js","/assets/IconEyeOff-Du1Imk8J.js","/assets/IconFileTypePdf-BVD-OJ0L.js","/assets/IconHash-DDQ3ujd9.js","/assets/IconLink-CRH5DpxX.js","/assets/IconList-Bd27EeZm.js","/assets/IconListCheck-GKFv6guT.js","/assets/IconLoader2-C9jF3VW-.js","/assets/IconLock-UTLE5K90.js","/assets/IconLogout-Bz8nmVcf.js","/assets/IconMessagePlus-BuNLMXMl.js","/assets/IconPencil-BUA55Wt6.js","/assets/IconPlayerPlay-DVndFNw5.js","/assets/IconPlus-DdAonpsV.js","/assets/IconRowInsertTop-Dgw3iDQ5.js","/assets/IconTable-CRx6Z3ro.js","/assets/IconTrash-C6owPUgp.js","/assets/IconUser-DVK_QdQA.js","/assets/IconX-C4VUOsqh.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-M1XJw22m.js","/assets/PrivateRoute-CWc0nP1w.js","/assets/abnfDiagram-VCTEODGH-D4jbZifw.js","/assets/alert-dialog-DiUhLJUl.js","/assets/analytics-D6ExIKif.js","/assets/apply-imported-content-BMj5aHq3.js","/assets/arc-DM0ZKhBY.js","/assets/architectureDiagram-5GKGNRK7-DtohUAnG.js","/assets/avatar-DIfn7iLl.js","/assets/avatar-stack-SG8UqpMn.js","/assets/badge-CsVo1tBq.js","/assets/band-D1ul5TWc.js","/assets/band-numerics-DPiL_RU2.js","/assets/bar-chart-renderer-D3wJaNjg.js","/assets/blockDiagram-I7D4REHJ-DU_VC0Ow.js","/assets/board-detail-iNueeyk_.js","/assets/board-document-BPnCpk1q.js","/assets/board-export-DMuCV8C5.js","/assets/board-follow-bridge-BfaiQ1W2.js","/assets/board-view-DZYA-glV.js","/assets/c4Diagram-7LVT6UL2-BRDcwsBw.js","/assets/channel-DDBSOiVg.js","/assets/chart-D6z9_uNA.js","/assets/chart-editor-panel-Bc5QNlZH.js","/assets/chart-object-layer-DQzANbCV.js","/assets/chat-anchor-DerJnkkE.js","/assets/chat-cache-wAJ6nKZy.js","/assets/chat-page-NETMJTrH.js","/assets/chat-panel-context-CkwB91W8.js","/assets/chat-panel-mQ9lvc-6.js","/assets/chat-panel-slot-BbaxxJEO.js","/assets/checkbox-D8NO7sxO.js","/assets/chunk-2Q5K7J3B-BrTXS_94.js","/assets/chunk-5VM5RSS4-C2yqNTgN.js","/assets/chunk-F27PBJKO-BnsRiLWM.js","/assets/chunk-IMKFNOWR-JxiIjIeg.js","/assets/chunk-JWPE2WC7-DuBXOFgU.js","/assets/chunk-POPQ4Y6H-7YvV2iFH.js","/assets/chunk-SVP7TREG-lrrf2Sm_.js","/assets/chunk-TICWLB2K-BUkJRbMB.js","/assets/chunk-XXDRQBXY-BfXRxtyE.js","/assets/classDiagram-ZZMXUADV-Bq1XRYxU.js","/assets/classDiagram-v2-VYDZK3BY-CLHzMia1.js","/assets/code-language-packs-Ch_kQKmU.js","/assets/collab-document-provider-Bsbo3HUt.js","/assets/color-swatch-button-CZnpvOk7.js","/assets/conditional-format-panel-CTbKUXbw.js","/assets/context-menu-Bo-s8NuP.js","/assets/cose-bilkent-JH36ORCC-EPLTw0lt.js","/assets/createReactComponent-HhCFkLiy.js","/assets/cynefin-OW5HDTMX-DA4kTyIX.js","/assets/cynefinDiagram-5FMLGOSQ-CVONR_cZ.js","/assets/cytoscape.esm-DNWELjsA.js","/assets/dagre-GXQ25YYZ-D0eJG_lk.js","/assets/data-validation-panel-BoEivcEc.js","/assets/datasource-dialog-Dhgo-f2F.js","/assets/datasource-selector-BuxNk_-r.js","/assets/datasource-view-9OiZKUd8.js","/assets/datasources-BSwh-sgR.js","/assets/date-cell-BXr05cPL.js","/assets/date-format-preference-BBjxa0c-.js","/assets/default-light-BiYq_3uJ.js","/assets/defaultLocale-VYL60O5A.js","/assets/diagram-S7CK7UJ4-Du7ALFgZ.js","/assets/diagram-UQ7AKVKN-CdAGieOU.js","/assets/diagram-VSXAHHWV-DvsDpIob.js","/assets/diagram-VX7I27RA-M2WGgy4m.js","/assets/diagram-Z3DM3KII-Rt90ag4d.js","/assets/docs-detail-syPzmZOP.js","/assets/docs-formatting-toolbar-DcjBaKTi.js","/assets/document-analytics-DldWHooo.js","/assets/document-detail-Dq7VRLhN.js","/assets/document-link-BsRAeK_T.js","/assets/document-list-BBMWyRiC.js","/assets/document-list-utils-CID_kM3O.js","/assets/document-type-meta-DBcvp2iH.js","/assets/documents-ZYeduMVD.js","/assets/docx-actions-24RGzq6_.js","/assets/download-file-D7HQWX-a.js","/assets/dropdown-menu-LeWMuoIQ.js","/assets/ebnfDiagram-PWID7BFC-DjtmNRrk.js","/assets/emoji-picker-CrV_Mq3r.js","/assets/en_US-Dzw7FEKu.js","/assets/en_US-ukuX07W0.js","/assets/erDiagram-RLTQ6QDP-OYWCwChe.js","/assets/export-utils-CKn_0CgL.js","/assets/file-detail-Ch0UMOmO.js","/assets/file-meta-DoMNRjiG.js","/assets/fit-to-content-Cd9zLRXF.js","/assets/flowDiagram-HODETNUW-CEwDTSIn.js","/assets/folders-B1n_4ljD.js","/assets/font-catalog.full-CdPAPyY9.js","/assets/font-files.data-B65Linad.js","/assets/font-size-picker-69VwV_vn.js","/assets/footer-hkesjpfd.js","/assets/ganttDiagram-EL5Y4UJY-Cb7rHK9e.js","/assets/generic-file-view-Br2d9Rrx.js","/assets/gitGraphDiagram-WWUBYQGX-ohZrR6p9.js","/assets/history-panel-CDF54ZUL.js","/assets/image-cache-B8LARnHm.js","/assets/image-object-layer-Cx5Dn9ul.js","/assets/image-upload-ZueMtW49.js","/assets/index-BFALLZa_.js","/assets/index-Blum17qD.js","/assets/index-C6Wvunu5.js","/assets/index-CcRwflGx.js","/assets/index-CrXGVZca.css","/assets/index-QYSvpzCW.js","/assets/infoDiagram-27XIBGKW-DVW_E5f2.js","/assets/init-Ci81MKL9.js","/assets/input-C4nZiizc.js","/assets/invite-accept-Df5m0Sx-.js","/assets/ishikawaDiagram-5VMMS53U-LYIKfH0V.js","/assets/journeyDiagram-3NMN7TZE-8OcmOh2E.js","/assets/kanban-definition-UXKFOSKX-CIH3CNdV.js","/assets/katex-wiD0lAuA.js","/assets/label-CqL3jpYA.js","/assets/lakehouse-feature-dwwtowyS.js","/assets/layout-BE1PqAS4.js","/assets/layout-DssgXcaj.js","/assets/linear-CxA4fjQY.js","/assets/load-error-state-B3iw8_aa.js","/assets/marketing-page-BZ7WtQ7g.js","/assets/master-CjHbornm.js","/assets/memory-BYLWbx5P.js","/assets/mermaid.core-Uz_e2qRr.js","/assets/migrate-BtXTe1np.js","/assets/mindmap-definition-YA3MSWOX-C7HOewbH.js","/assets/mobile-slides-view-CB2-sOzQ.js","/assets/moderation-Bk4E0XNs.js","/assets/notes-detail-DQsLqkTK.js","/assets/notes-editor-engine-orGtfkYK.js","/assets/notes-toolbar-BB3CDiqP.js","/assets/notes-view-DpFvuAAp.js","/assets/ordinal-ClRP81uZ.js","/assets/page-1KiepwgI.js","/assets/page-BnL4_Y4M.js","/assets/page-CVGTuU8B.js","/assets/page-DONxuOwy.js","/assets/page-DQZ2NiM5.js","/assets/page-DVw6SIS-.js","/assets/page-title-bnAFZUaK.js","/assets/pdf-CUo_neIc.js","/assets/pdf-CuSRU5xZ.js","/assets/pdf-actions-Bw3sIjZy.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-v2-jDLjm.js","/assets/pieDiagram-E7YTZNPT-DrC2GWnC.js","/assets/pivot-editor-panel-Ns2YeuoP.js","/assets/platform-CC3B5cCx.js","/assets/popover-DEVzIPvf.js","/assets/pptx-actions-YkbVg34U.js","/assets/preview-surface-B40oqEZX.js","/assets/public-templates-DH2TS4uG.js","/assets/purify.es-DuqCneSW.js","/assets/quadrantDiagram-AXDQQJYC-BPC4B0rS.js","/assets/radio-group-BW3sIeZN.js","/assets/railroadDiagram-O6MQD6OU-Ce2Y7Huv.js","/assets/report-queue-ijNk9MRR.js","/assets/requirementDiagram-BXWQKSXE-VssMGMFo.js","/assets/revision-preview-hhvtNdSl.js","/assets/ruler-backdrop-BdGGpaUh.js","/assets/sankeyDiagram-P5KCCOFB-6DNqtFLQ.js","/assets/scroll-behavior-BbYD3NfU.js","/assets/section-DZhCbedd.js","/assets/section-head-CnhUJa_s.js","/assets/select-DP3MqOwr.js","/assets/send-to-chat-BcQAZdCv.js","/assets/send-to-chat-items-C5xrs7E6.js","/assets/separator-VIVRNgbx.js","/assets/sequenceDiagram-WJ2MYXX4-hwgViS-c.js","/assets/shape-BLB3zsji.js","/assets/share-links-Ci23RCwL.js","/assets/shared-document-BPWeCHGt.js","/assets/sheet-core-CCV-5RxB.js","/assets/sheet-formula-eval-BKWY-gGF.js","/assets/sheet-formula-parser-BQ6eocok.js","/assets/sheet-import-actions-CBM9dwb-.js","/assets/sheet-view-C4NZGwHb.js","/assets/shortcuts-help-dialog-BRHbxO0V.js","/assets/side-panel-layout-TD9PYN7E.js","/assets/site-header-Deq1D8C4.js","/assets/site-pages-BrrMyc4Q.js","/assets/sizeCapture-INFHLROL-CeC--VLO.js","/assets/skeleton-CJMQecag.js","/assets/slider-XrWtnm8G.js","/assets/slides-detail-BgiqTsT6.js","/assets/slides-editor-engine-BCubw-LP.js","/assets/slides-image-input-DXp3dcLc.js","/assets/slides-view-BGGQSAtF.js","/assets/stateDiagram-D77RDMKH-DfUyDNUS.js","/assets/stateDiagram-v2-MP3YSRHH-D-nxPl_H.js","/assets/string-8sYi7Riw.js","/assets/swimlanes-42K2YHIH-i0vlDoxH.js","/assets/swimlanesDiagram-VR7AAH4N-CaHkyVrI.js","/assets/switch-BEDCwvfu.js","/assets/table-DtNPz7eV.js","/assets/table-grid-picker-Bl32hylx.js","/assets/tabs-mIqbKS5g.js","/assets/template-category-items-BBJypCSu.js","/assets/template-gallery-Bme0pC-S.js","/assets/template-landing-E0b__u5E.js","/assets/template-review-queue-BMbRhujY.js","/assets/templates-CLKZZlGM.js","/assets/text-edit-section-CBJ0Ggjw.js","/assets/textarea-DHzyHFdb.js","/assets/theme-panel-DV_fn52d.js","/assets/thread-view-DS1cqQNa.js","/assets/time-COsDyscQ.js","/assets/timeline-definition-24CTP7MA-CC7MBU3e.js","/assets/toggle-wC7KcR-A.js","/assets/toolbar-lehvKQyX.js","/assets/trash-page-BPMVi2_I.js","/assets/upload-kind-DmzwMp1o.js","/assets/upload-queue-DUsNumw0.js","/assets/use-chat-CC713MWh.js","/assets/use-chat-badge-CbFnJHXi.js","/assets/use-chat-stream-DMW-qYQY.js","/assets/use-coarse-pointer-2jrNA8Ot.js","/assets/use-mobile-sheet-gestures-BXUPoFKv.js","/assets/use-moderation-JGDYTxFs.js","/assets/use-object-layer-CtQk9wxj.js","/assets/use-presence-updater-AvnCkfRi.js","/assets/use-reveal-DivoRvyz.js","/assets/use-revision-history-EzJUecVL.js","/assets/use-right-panels-SgsVP9DX.js","/assets/use-send-to-chat-Ci3b8qQz.js","/assets/use-workspace-bots-CXDRJaJe.js","/assets/use-workspace-nav-items-D7Yn7C2H.js","/assets/vendor-app-D0iuksFt.js","/assets/vendor-react-mBXy0zzs.js","/assets/vendor-ui-DryKBp9L.js","/assets/vendor-ui-history-B8BxZQxG.js","/assets/vendor-yorkie-DpFuDPDx.js","/assets/vennDiagram-4TSXK5OY-DyWiK77n.js","/assets/views-trend-chart-CBLAiwNd.js","/assets/waffle-logo-BQS5iSNZ.js","/assets/wardleyDiagram-VM6X3IG4-D9bCI4pU.js","/assets/wb-button-BIGwt0mO.js","/assets/webhook-copy-Da9RgG6f.js","/assets/webhook-detail-page-CZgpY5LT.js","/assets/webhooks-section-Dquf1BZ1.js","/assets/workspace-analytics-DTsUxVrX.js","/assets/workspace-documents-C_b9AMK3.js","/assets/workspace-settings-B2iy0J4J.js","/assets/workspace-templates-DO6qCY8f.js","/assets/xychartDiagram-S5SC5T6Z-BNUt5UR-.js","/assets/yield-2CkuDRuU.js","/assets/yorkie-array-remove-PA0Y5-xQ.js","/assets/yorkie-board-store-bAMuQBUc.js","/assets/yorkie-doc-store-BZbhnn7L.js","/assets/yorkie-plain-CVuogqIZ.js","/assets/yorkie-slides-store-a45ngJn_.js","/assets/zoom-controller-Br7fTQzH.js"]};

const SHELL_CACHE_PREFIX = "wafflebase-shell-";
const SHELL_CACHE = SHELL_CACHE_PREFIX + MANIFEST.version;
// Shared across versions: an unchanged chunk keeps its hash from one build to
// the next and need not be downloaded again. Pruned on activate instead.
const ASSET_CACHE = "wafflebase-assets";
const SHELL_KEY = MANIFEST.base + "index.html";
// How long a navigation waits for the server before the cached shell answers.
// A stalled connection (a TLS handshake that never completes) otherwise holds
// the navigation until the browser's own timeout, a minute or more; and the
// desktop shell, which needs a page to start loading within 3 s, would give
// up on a cache that was there all along (docs/design/desktop-app.md §2). The
// late network answer is not used: the next navigation gets the fresh build.
const NAVIGATION_TIMEOUT_MS = 2000;
const TIMED_OUT = Symbol("timed out");
const ASSET_PREFIX = MANIFEST.base + "assets/";

// Same-origin paths that are never the app: the VitePress site published
// under /docs, and backend routes on a deployment that serves the API from
// the frontend's own origin. Passed through, so a sign-in redirect or a
// cookie-setting response never runs through this worker's fetch.
const PASSTHROUGH_PREFIXES = ["docs/", "auth/", "api/", "internal/"].map(
  (p) => MANIFEST.base + p,
);

function isPassthroughPath(pathname) {
  if (pathname === MANIFEST.base + "docs") return true;
  return PASSTHROUGH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * What to do with a request: "navigate" (network-first, cached shell when
 * offline), "asset" (cache-first), or null (do not touch it at all).
 */
function classify(request) {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return null;
  if (isPassthroughPath(url.pathname)) return null;
  if (request.mode === "navigate") return "navigate";
  if (url.pathname.startsWith(ASSET_PREFIX)) return "asset";
  return null;
}

async function precache() {
  const shell = await caches.open(SHELL_CACHE);
  // `reload` skips the HTTP cache: GitHub Pages serves index.html with a
  // ten-minute max-age, and a stale copy would name assets of the build
  // before this one.
  const response = await fetch(SHELL_KEY, { cache: "reload" });
  if (!response.ok) throw new Error(`shell fetch failed: ${response.status}`);
  // The shell comes from the server, the boot set from this worker's manifest.
  // A deploy that lands between the two would pair a new shell with the old
  // build's chunks, and that shell could not start offline. Refuse it: the
  // install fails and the previous worker keeps serving until the next one.
  // Every asset the shell names is cached with the boot set, so a shell that
  // preloads something the plugin left out of `precache` still starts offline.
  const html = await response.clone().text();
  const known = new Set(MANIFEST.assets);
  const escaped = ASSET_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const referenced = new RegExp(`["'](${escaped}[^"'?#]+)`, "g");
  const boot = new Set(MANIFEST.precache);
  for (const match of html.matchAll(referenced)) {
    if (!known.has(match[1])) {
      throw new Error(`shell references ${match[1]}, not part of this build`);
    }
    boot.add(match[1]);
  }
  const assets = await caches.open(ASSET_CACHE);
  await Promise.all(
    [...boot].map(async (path) => {
      if (await assets.match(path)) return;
      await assets.add(path);
    }),
  );
  // Last, so a worker whose boot set failed to download never answers an
  // offline navigation with a page that cannot start.
  await shell.put(SHELL_KEY, response);
}

async function cleanup() {
  for (const name of await caches.keys()) {
    if (name.startsWith(SHELL_CACHE_PREFIX) && name !== SHELL_CACHE) {
      await caches.delete(name);
    }
  }
  // Drop chunks no longer part of the current build, or the cache would grow
  // by every build's lazily loaded chunks forever.
  const keep = new Set(MANIFEST.assets);
  const assets = await caches.open(ASSET_CACHE);
  for (const request of await assets.keys()) {
    if (!keep.has(new URL(request.url).pathname)) {
      await assets.delete(request);
    }
  }
}

async function handleNavigate(request) {
  const shell = await caches.open(SHELL_CACHE);
  const network = fetch(request);
  // Answered from cache after a timeout, the network's late result has no one
  // to report to; keep its rejection from surfacing as unhandled.
  network.catch(() => {});
  try {
    const first = await Promise.race([
      network,
      new Promise((resolve) =>
        setTimeout(() => resolve(TIMED_OUT), NAVIGATION_TIMEOUT_MS),
      ),
    ]);
    if (first !== TIMED_OUT) return first;
    const cached = await shell.match(SHELL_KEY);
    // No cached shell: nothing better than waiting for the network.
    return cached ?? (await network);
  } catch (error) {
    const cached = await shell.match(SHELL_KEY);
    if (cached) return cached;
    throw error;
  }
}

async function handleAsset(request) {
  const assets = await caches.open(ASSET_CACHE);
  const cached = await assets.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && response.type === "basic") {
    // Best effort: a full quota must not turn a chunk the network delivered
    // into a failed load. Only install's precache is all-or-nothing.
    try {
      await assets.put(request, response.clone());
    } catch {
      // Served uncached; the next load tries again.
    }
  }
  return response;
}

self.addEventListener("install", (event) => {
  // Taking over at once is safe because navigations are network-first: a
  // page from the previous build keeps fetching its own chunks, which miss
  // this cache and go to the network as they always did.
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(cleanup().then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const kind = classify(event.request);
  if (kind === "navigate") event.respondWith(handleNavigate(event.request));
  else if (kind === "asset") event.respondWith(handleAsset(event.request));
});
