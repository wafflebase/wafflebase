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
const MANIFEST = {"version":"b37c2fcd4492940f","base":"/","precache":["/assets/PrivateRoute-BbPcI1T-.js","/assets/chat-C3lXjYqs.js","/assets/chat-cache-M2kz6HZp.js","/assets/index-BpYMczXj.css","/assets/index-DTpE25rf.js","/assets/page-title-bnAFZUaK.js","/assets/use-account-settings-BR6eLJR3.js","/assets/use-chat-badge-C9oOr_0m.js","/assets/use-chat-stream-Qb5JFuZy.js","/assets/vendor-app-DMdPVeCT.js","/assets/vendor-react-mBXy0zzs.js","/assets/vendor-ui-CYFTKVFY.js","/assets/vendor-yorkie-DpFuDPDx.js"],"assets":["/assets/AuthorAvatar-DrLJc-lp.js","/assets/CommentSidePanel-Bo21Gs8Z.js","/assets/CommentThreadCard-C9JvwJ2i.js","/assets/IconArrowDown-CeQoG4rh.js","/assets/IconArrowUp-2FugyL27.js","/assets/IconBorderAll-DbyljSt_.js","/assets/IconBrush-DaNlhC1t.js","/assets/IconCalendar-DE2MWLwA.js","/assets/IconChevronDown-DclN0PD4.js","/assets/IconChevronRight-DZeCv2He.js","/assets/IconChevronUp-GbZi_ZHU.js","/assets/IconCut-BFNcgqoU.js","/assets/IconDots-DZC8YiCQ.js","/assets/IconDotsVertical-GMXnlRnl.js","/assets/IconDownload-DHrfV_f5.js","/assets/IconExternalLink-BhXn7gTH.js","/assets/IconEye-3ISL_v-v.js","/assets/IconEyeOff-CGiF5yQm.js","/assets/IconFileTypePdf-CxsMUS67.js","/assets/IconHash-DpLO1F5Z.js","/assets/IconLink-MQCjU_tF.js","/assets/IconList-BZczdmsq.js","/assets/IconListCheck-Cl-0uBDz.js","/assets/IconLock-CtpWaHZV.js","/assets/IconMessagePlus-BDUfiSLh.js","/assets/IconPalette-ldF__n0M.js","/assets/IconPencil-BxvonP3n.js","/assets/IconPlayerPlay-BTpyPycv.js","/assets/IconPlus-CcTVt8Bu.js","/assets/IconRowInsertTop-DbzpImWu.js","/assets/IconTable-BPmRnwlz.js","/assets/IconTrash-DV7vbfvL.js","/assets/IconUser-jTqo2EUa.js","/assets/IconX-CUIdfdlG.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-DhTvDfM2.js","/assets/PrivateRoute-BbPcI1T-.js","/assets/abnfDiagram-VCTEODGH-CclBorRr.js","/assets/alert-dialog-CIpVqhpS.js","/assets/analytics-Dge6h4-2.js","/assets/apply-imported-content-bId1wqVY.js","/assets/arc-DVxeUsK1.js","/assets/architectureDiagram-5GKGNRK7-BWz2VLcg.js","/assets/avatar-BQeNVESZ.js","/assets/avatar-stack-B7iYk-yI.js","/assets/badge-wBoTesp4.js","/assets/band-Cp9Mp29U.js","/assets/band-numerics-DsSYKwSA.js","/assets/bar-chart-renderer-DGkXjfi8.js","/assets/blockDiagram-I7D4REHJ-B_6etiZN.js","/assets/board-detail-BKICCy-V.js","/assets/board-document-BPnCpk1q.js","/assets/board-export-D7B0mgDD.js","/assets/board-follow-bridge-BfaiQ1W2.js","/assets/board-view-CEk7326s.js","/assets/c4Diagram-7LVT6UL2-CzEQvZ8-.js","/assets/channel-C4KWj3mk.js","/assets/chart-UKh52KIY.js","/assets/chart-editor-panel-Di3kwzn-.js","/assets/chart-object-layer-BlZHs4BP.js","/assets/chat-C3lXjYqs.js","/assets/chat-anchor-cMZrln45.js","/assets/chat-cache-M2kz6HZp.js","/assets/chat-page-Dup-fzvT.js","/assets/chat-panel-3nXfQWpB.js","/assets/chat-panel-context-Nd9YvGEp.js","/assets/chat-panel-slot-9Ue5z1pN.js","/assets/checkbox-Dq0HyJXI.js","/assets/chunk-2Q5K7J3B-BRK_TYvf.js","/assets/chunk-5VM5RSS4-BBf5CnMj.js","/assets/chunk-F27PBJKO-BoQu1ZqU.js","/assets/chunk-IMKFNOWR-Bmvu6I63.js","/assets/chunk-JWPE2WC7-u82Ru4El.js","/assets/chunk-POPQ4Y6H-Daj5n7x_.js","/assets/chunk-SVP7TREG-ZjUJFb45.js","/assets/chunk-TICWLB2K-CerOOe_I.js","/assets/chunk-XXDRQBXY-C3c348vo.js","/assets/classDiagram-ZZMXUADV-IAR7nG1r.js","/assets/classDiagram-v2-VYDZK3BY-DVZDJ43h.js","/assets/code-language-packs-BoJ7Ca_N.js","/assets/color-swatch-button-CgQN0hSJ.js","/assets/conditional-format-panel-7sX5WvFW.js","/assets/context-menu-oXcyfgEJ.js","/assets/cose-bilkent-JH36ORCC-BoLytmiH.js","/assets/createReactComponent-HhCFkLiy.js","/assets/cynefin-OW5HDTMX-Bl-xigJD.js","/assets/cynefinDiagram-5FMLGOSQ-Xnp9fnB7.js","/assets/cytoscape.esm-DNWELjsA.js","/assets/dagre-GXQ25YYZ-02nj9K5p.js","/assets/data-validation-panel-BFg6QDxT.js","/assets/datasource-dialog-Xudi1Hbm.js","/assets/datasource-selector-Cqv8BY30.js","/assets/datasource-view-CxwTXLGP.js","/assets/datasources-B7dRiXpK.js","/assets/date-cell-BVaF4Pe4.js","/assets/date-format-preference-BBjxa0c-.js","/assets/default-light-BiYq_3uJ.js","/assets/defaultLocale-VYL60O5A.js","/assets/diagram-S7CK7UJ4-NmB4372E.js","/assets/diagram-UQ7AKVKN-DntxJ_6R.js","/assets/diagram-VSXAHHWV-BkqI6lM9.js","/assets/diagram-VX7I27RA-BbC60kf_.js","/assets/diagram-Z3DM3KII-DcYYkWjV.js","/assets/docs-detail-CSQHhjSk.js","/assets/docs-formatting-toolbar-DrXb20UF.js","/assets/document-analytics-D-3bZtOP.js","/assets/document-detail-fYxzxkXK.js","/assets/document-link-BGNJfpCI.js","/assets/document-list-CBEn8p96.js","/assets/document-list-utils-BFrjJru-.js","/assets/document-type-meta-DecbHqrR.js","/assets/documents-dNyrxa50.js","/assets/docx-actions-B1vyDp8L.js","/assets/download-file-pUfasRic.js","/assets/dropdown-menu-DikHRflU.js","/assets/ebnfDiagram-PWID7BFC-C-PGWtJg.js","/assets/emoji-picker-CHtDvkd1.js","/assets/en_US-Dzw7FEKu.js","/assets/en_US-ukuX07W0.js","/assets/erDiagram-RLTQ6QDP-qXTFE7IW.js","/assets/export-utils-hP0B0cwe.js","/assets/file-detail-BHEai0dL.js","/assets/file-meta-lADjk1Od.js","/assets/fit-to-content-Qnf620ox.js","/assets/flowDiagram-HODETNUW-BveyGzFX.js","/assets/folders-CM0kRM5d.js","/assets/font-catalog.full-CdPAPyY9.js","/assets/font-files.data-B65Linad.js","/assets/font-size-picker-BAxj_IKc.js","/assets/footer-HotM_q3n.js","/assets/ganttDiagram-EL5Y4UJY-DvP0RS7v.js","/assets/generic-file-view-CLDDQY2d.js","/assets/gitGraphDiagram-WWUBYQGX-Dz-1FXiB.js","/assets/group-channels-DLVQjB_l.js","/assets/history-panel-BCPGI-A2.js","/assets/image-cache-CyeC3PPD.js","/assets/image-object-layer-D3fqR-LX.js","/assets/image-upload-CL52rdu2.js","/assets/index-BYqCiKyo.js","/assets/index-BpYMczXj.css","/assets/index-CTA5c4ax.js","/assets/index-DDzjZsjN.js","/assets/index-DTpE25rf.js","/assets/index-fiTcEaLd.js","/assets/infoDiagram-27XIBGKW-B13c8pqJ.js","/assets/init-Ci81MKL9.js","/assets/input-BIk5V1aK.js","/assets/invite-accept-BnDR0zoH.js","/assets/ishikawaDiagram-5VMMS53U-BOl030PD.js","/assets/journeyDiagram-3NMN7TZE-BBOnenUt.js","/assets/kanban-definition-UXKFOSKX-BAKq9GqB.js","/assets/katex-wiD0lAuA.js","/assets/label-LA78nrLG.js","/assets/lakehouse-feature-DPSd9CT3.js","/assets/last-section-Du-MLOSM.js","/assets/layout-DfKKB-_c.js","/assets/layout-DttRcmB5.js","/assets/linear-P9Dd9X1L.js","/assets/load-error-state-DEE044HD.js","/assets/marketing-page-Dy-BaAgk.js","/assets/master-CjHbornm.js","/assets/memory-YfQ-ZYlr.js","/assets/mermaid.core-DCHPvreL.js","/assets/migrate-BYVObSWd.js","/assets/mindmap-definition-YA3MSWOX-sHHNMMV0.js","/assets/mobile-slides-view-DKkSqW35.js","/assets/moderation-DLAd8vXh.js","/assets/notes-detail-CfBSskNJ.js","/assets/notes-editor-engine-CqmufF2v.js","/assets/notes-toolbar-B4lgzpEU.js","/assets/notes-view-C7xmH0A7.js","/assets/ordinal-Dnj_-T_A.js","/assets/page-BZZvwits.js","/assets/page-C-yfqeNx.js","/assets/page-Csj75d1M.js","/assets/page-DKw8pnY-.js","/assets/page-DPhZjKhq.js","/assets/page-NlUnEQRt.js","/assets/page-title-bnAFZUaK.js","/assets/pdf-BVKZAXug.js","/assets/pdf-CUo_neIc.js","/assets/pdf-actions-fFNYD9zr.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-BAc2LuSH.js","/assets/pieDiagram-E7YTZNPT-DAaNxVWK.js","/assets/pivot-editor-panel-uW95WFKf.js","/assets/platform-CC3B5cCx.js","/assets/popover-DIW9M2II.js","/assets/pptx-actions-BsCD50C4.js","/assets/preview-surface-O7KvTkBX.js","/assets/profile-card-DuLQeV-N.js","/assets/public-templates-D7Q7fahB.js","/assets/purify.es-DuqCneSW.js","/assets/quadrantDiagram-AXDQQJYC-CSO9yYz0.js","/assets/radio-group-BBlTYH_o.js","/assets/railroadDiagram-O6MQD6OU-DNpDMjgW.js","/assets/report-queue-C_vQIMTn.js","/assets/requirementDiagram-BXWQKSXE-BGfSKGmr.js","/assets/revision-preview-btuv_jzW.js","/assets/ruler-backdrop-0tXZwPQE.js","/assets/sankeyDiagram-P5KCCOFB-DamdUuZH.js","/assets/scroll-behavior-BbYD3NfU.js","/assets/section-BAEU-g7u.js","/assets/section-head-CwNOpQO7.js","/assets/select-DDNP79Pt.js","/assets/send-to-chat-C14B79Ke.js","/assets/send-to-chat-items-CrMzQ7cC.js","/assets/separator-DrR8hfLK.js","/assets/sequenceDiagram-WJ2MYXX4-7v-mDhcQ.js","/assets/shape-CcDoXlRA.js","/assets/share-links-DAy7Bo-M.js","/assets/shared-document-BNFwIUrU.js","/assets/sheet-core-C7CSDLWn.js","/assets/sheet-formula-eval-CWnovGl4.js","/assets/sheet-formula-parser-BQ6eocok.js","/assets/sheet-import-actions-CRHnRQBn.js","/assets/sheet-view-CxrVWz_3.js","/assets/shortcuts-help-dialog-OhyvV4Hu.js","/assets/side-panel-layout-aryBUSLC.js","/assets/site-header-eiJlae52.js","/assets/site-pages-CJkYFLSz.js","/assets/sizeCapture-INFHLROL-Db8kv2h9.js","/assets/skeleton-dVuLw-88.js","/assets/slider-WAWDwpwq.js","/assets/slides-detail-DPxaRo2w.js","/assets/slides-editor-engine-J4fgRUAI.js","/assets/slides-image-input-YOgZmupd.js","/assets/slides-view-BnqcnBii.js","/assets/stateDiagram-D77RDMKH-Cwnd-waj.js","/assets/stateDiagram-v2-MP3YSRHH-B_qWnM-t.js","/assets/string-8sYi7Riw.js","/assets/swimlanes-42K2YHIH-DlGg-XCE.js","/assets/swimlanesDiagram-VR7AAH4N-DnyyUq3P.js","/assets/switch-3vdmVd1n.js","/assets/table-BvY90JMY.js","/assets/table-grid-picker-Bl32hylx.js","/assets/tabs-DtP8v1uc.js","/assets/template-category-items-1Us_vlA0.js","/assets/template-gallery-CrwFzRRb.js","/assets/template-landing-BCGY0p5Q.js","/assets/template-review-queue-BRtRUAS7.js","/assets/templates-DrR4FGpP.js","/assets/text-edit-section-D_-dOX5u.js","/assets/textarea-fV140kVD.js","/assets/theme-panel-87hZr1Ou.js","/assets/theme-toggle-Bl8oWlG7.js","/assets/thread-view-DojtnkmW.js","/assets/time-KS4acuIA.js","/assets/timeline-definition-24CTP7MA-B729_7G2.js","/assets/toggle-CpdqKVmo.js","/assets/toolbar-CKVdNjBI.js","/assets/trash-page-CC9RGd5O.js","/assets/unread-dot-BWHHBkJs.js","/assets/upload-kind-DmzwMp1o.js","/assets/upload-queue-6ISmraav.js","/assets/use-account-settings-BR6eLJR3.js","/assets/use-chat-XI_Lkw-Y.js","/assets/use-chat-badge-C9oOr_0m.js","/assets/use-chat-stream-Qb5JFuZy.js","/assets/use-coarse-pointer-2jrNA8Ot.js","/assets/use-discussion-signal-DVdp08q8.js","/assets/use-mobile-sheet-gestures-D3Ofo7qZ.js","/assets/use-moderation-D3BLYvBb.js","/assets/use-object-layer-B-jBDUO5.js","/assets/use-presence-updater-7j-74FHy.js","/assets/use-reveal-C843YIYc.js","/assets/use-revision-history-BY4efizR.js","/assets/use-send-to-chat-Bre9n7XD.js","/assets/use-workspace-bots-Cx_E-cae.js","/assets/use-workspace-members-NapGJweP.js","/assets/use-workspace-nav-items-DWNm6wnM.js","/assets/vendor-app-DMdPVeCT.js","/assets/vendor-react-mBXy0zzs.js","/assets/vendor-ui-CYFTKVFY.js","/assets/vendor-ui-history-Br-5i8Qi.js","/assets/vendor-yorkie-DpFuDPDx.js","/assets/vennDiagram-4TSXK5OY-DYdJlQwA.js","/assets/views-trend-chart-CqfC5Z0W.js","/assets/wardleyDiagram-VM6X3IG4-CCqZ1SZ4.js","/assets/wb-button-BXT2dVqB.js","/assets/webhook-copy-Da9RgG6f.js","/assets/webhook-detail-page-D1ehVLDK.js","/assets/webhooks-section-CwM9t8OX.js","/assets/workspace-analytics-iEXKoB40.js","/assets/workspace-documents-EGhC1GhR.js","/assets/workspace-home-K_vtKazy.js","/assets/workspace-settings-AUhmLogZ.js","/assets/workspace-templates-p8yrO4LP.js","/assets/xychartDiagram-S5SC5T6Z-zUL7FPzm.js","/assets/yield-2CkuDRuU.js","/assets/yorkie-array-remove-Df6CkZb_.js","/assets/yorkie-board-store-Btblie3X.js","/assets/yorkie-doc-store-BFwQK3FU.js","/assets/yorkie-plain-CVuogqIZ.js","/assets/yorkie-slides-store-Cr5rnN05.js","/assets/zoom-controller-Br7fTQzH.js"]};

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
