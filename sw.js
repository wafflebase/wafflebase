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
const MANIFEST = {"version":"3c7362405c2c2e4a","base":"/","precache":["/assets/PrivateRoute-CjuCntdb.js","/assets/chat-DQfjUEZc.js","/assets/chat-cache-BjJW4VQZ.js","/assets/index-gV7PIG6d.js","/assets/index-iIXIBKW1.css","/assets/page-title-DYApA8zF.js","/assets/use-account-settings-DrVHamqK.js","/assets/use-chat-badge-Du5ppUKK.js","/assets/use-chat-stream-Cexpgrg5.js","/assets/vendor-app-b7hxfC01.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-CQQSzmtu.js","/assets/vendor-yorkie-6vtMBw9m.js"],"assets":["/assets/AuthorAvatar-0N2DRCI8.js","/assets/CommentSidePanel-CUXGQoiS.js","/assets/CommentThreadCard-Dun2u2gI.js","/assets/IconArrowDown-Bo4MdCb4.js","/assets/IconArrowUp-DgdedNm8.js","/assets/IconBorderAll-EAFh0oDc.js","/assets/IconBrush-DqBadgFK.js","/assets/IconCalendar-B4aJs2qR.js","/assets/IconChevronDown-om6EB2En.js","/assets/IconChevronRight-DNmbJypT.js","/assets/IconChevronUp-Ckae6eFA.js","/assets/IconCut-T1Dl6Dty.js","/assets/IconDots-BDVfK65G.js","/assets/IconDotsVertical-DM3B0oLj.js","/assets/IconDownload-CxsZQDLj.js","/assets/IconExternalLink-ikrCDA7y.js","/assets/IconEye-iWP-urRd.js","/assets/IconEyeOff-Gabyj-Zw.js","/assets/IconFileTypePdf-BGnCpyC0.js","/assets/IconHash-DgvuFElG.js","/assets/IconLink-DoQbFNN4.js","/assets/IconList-zDMvLsbb.js","/assets/IconListCheck-Bna0W0OO.js","/assets/IconLock-B5XxiJgo.js","/assets/IconMessagePlus-CV12PjYT.js","/assets/IconPalette-5_Wk6leL.js","/assets/IconPencil-Crk6lCXm.js","/assets/IconPlayerPlay-CCY0L9Wc.js","/assets/IconPlus-BfmhKcjg.js","/assets/IconRowInsertTop-DtluT01R.js","/assets/IconStrikethrough-qZYFdNWc.js","/assets/IconTable-CmYB6hL5.js","/assets/IconTrash-Byjf-ct9.js","/assets/IconUser-JsV0SeDo.js","/assets/IconUsers-Bc8um4s4.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-BnPbt3OB.js","/assets/PrivateRoute-CjuCntdb.js","/assets/abnfDiagram-VCTEODGH-cX3znYOm.js","/assets/alert-dialog-C_xhIJbO.js","/assets/analytics-CPX0rqXn.js","/assets/apply-imported-content-BqkI5lyz.js","/assets/arc-DwrLx5se.js","/assets/architectureDiagram-5GKGNRK7-BDJGTMK8.js","/assets/avatar-DdS5t5N7.js","/assets/avatar-stack-C-gl74pb.js","/assets/badge-CDdqBmRG.js","/assets/band-fKh28Czc.js","/assets/band-numerics-uTF7S4sN.js","/assets/bar-chart-renderer-hQMZOiq6.js","/assets/blockDiagram-I7D4REHJ-DBdxw0Zj.js","/assets/board-detail-B-gx5kIM.js","/assets/board-document-mq8iZOxJ.js","/assets/board-export-HY1JUanf.js","/assets/board-follow-bridge-DhlxbHHa.js","/assets/board-view-DA6oeHv-.js","/assets/brand-ground-DgLUDvYb.js","/assets/brand-notice-DuJ0CeW7.js","/assets/c4Diagram-7LVT6UL2-0Jk_RGiF.js","/assets/channel-B9opKVnN.js","/assets/chart-DMXJPZ-v.js","/assets/chart-editor-panel-DDsEFHio.js","/assets/chart-object-layer-B4ZOtthp.js","/assets/chat-DQfjUEZc.js","/assets/chat-anchor-CkX-LtAy.js","/assets/chat-cache-BjJW4VQZ.js","/assets/chat-page-Dqs7DUi9.js","/assets/chat-panel-CG5GTCd2.js","/assets/chat-panel-context-DJqSJbA_.js","/assets/chat-panel-slot-Cr3f5tEq.js","/assets/checkbox-CyhIi2Rl.js","/assets/chunk-2Q5K7J3B-DBvrooBe.js","/assets/chunk-5VM5RSS4-BzCX8CbF.js","/assets/chunk-F27PBJKO-15RHsJ-B.js","/assets/chunk-IMKFNOWR-DkNrpUdG.js","/assets/chunk-JWPE2WC7-WChwVZZ7.js","/assets/chunk-POPQ4Y6H-CRLTwCPX.js","/assets/chunk-SVP7TREG-mON1WkGq.js","/assets/chunk-TICWLB2K-CAD0LzD8.js","/assets/chunk-XXDRQBXY-D00zjS4U.js","/assets/classDiagram-ZZMXUADV-C7J0ERPl.js","/assets/classDiagram-v2-VYDZK3BY-TuKxwrnh.js","/assets/code-language-packs-DRkjm5Ol.js","/assets/color-swatch-button-C4uRR0vX.js","/assets/conditional-format-panel-CCTd8V31.js","/assets/context-menu-DQBRfBgq.js","/assets/copy-demo-page-CI7IMNF4.js","/assets/cose-bilkent-JH36ORCC-FhkNE0yy.js","/assets/cynefin-OW5HDTMX-MGN0gxrc.js","/assets/cynefinDiagram-5FMLGOSQ-Tbp7nMHc.js","/assets/cytoscape.esm-BkiEEj3W.js","/assets/dagre-GXQ25YYZ-D-h1xOkd.js","/assets/data-validation-panel-CRRzEaNG.js","/assets/datasource-dialog-DHGe1_gS.js","/assets/datasource-selector-By77CDVo.js","/assets/datasource-view-zYg2BS07.js","/assets/datasources-CODQlu3K.js","/assets/date-cell-drFq5FM_.js","/assets/date-format-preference-XnDQXZGn.js","/assets/default-light-DSavBAML.js","/assets/defaultLocale-B5s4GzU9.js","/assets/diagram-S7CK7UJ4-CNfOicq-.js","/assets/diagram-UQ7AKVKN-OLFLsvqq.js","/assets/diagram-VSXAHHWV-DHYQcsZv.js","/assets/diagram-VX7I27RA-CUb6GwDs.js","/assets/diagram-Z3DM3KII-DNFeKnpb.js","/assets/docs-detail-B7x8Kk43.js","/assets/docs-formatting-toolbar-CxEYqp1G.js","/assets/document-analytics-COjfkPaz.js","/assets/document-detail-DxAejcqg.js","/assets/document-link-55BvAJHD.js","/assets/document-list-HuY9rHHw.js","/assets/document-list-utils-Cel5yGf9.js","/assets/document-type-meta-DUiJT1hy.js","/assets/documents-C6oic9cE.js","/assets/docx-actions-nvVZm-sL.js","/assets/download-file-osB4cGof.js","/assets/dropdown-menu-BMCHdVac.js","/assets/ebnfDiagram-PWID7BFC-BT_WVN7X.js","/assets/emoji-picker-kbPRUIT0.js","/assets/en_US-BFixbRZa.js","/assets/en_US-Cu_VOD08.js","/assets/erDiagram-RLTQ6QDP-eLoMcMMP.js","/assets/export-utils-DwOSTzol.js","/assets/file-detail-PkzxA5Sp.js","/assets/file-meta-D_5bGIiN.js","/assets/fit-to-content-Cw9rNeUv.js","/assets/flowDiagram-HODETNUW-CJBIQ_hM.js","/assets/folders-D_qsLJy6.js","/assets/font-catalog.full-B6RIu-W0.js","/assets/font-files.data-DYiLiEwh.js","/assets/font-size-picker-BQZ5SDTp.js","/assets/footer-D8yn0XWZ.js","/assets/ganttDiagram-EL5Y4UJY-BgvLLq8S.js","/assets/generic-file-view-CAA-2eg2.js","/assets/gitGraphDiagram-WWUBYQGX-CPHc3-by.js","/assets/group-channels-CpWrjh68.js","/assets/history-panel-C8O6TaBL.js","/assets/image-cache-DozjpE1d.js","/assets/image-object-layer-BR5x56OW.js","/assets/image-upload-D66MWPru.js","/assets/index-B-mOrLFx.js","/assets/index-BNdlsphE.js","/assets/index-DViys-E-.js","/assets/index-d4jAeG7w.js","/assets/index-gV7PIG6d.js","/assets/index-iIXIBKW1.css","/assets/infoDiagram-27XIBGKW-Bv5iLWXr.js","/assets/init-V93U5Ve0.js","/assets/input-BoOqkbxh.js","/assets/invite-accept-DY6mItvg.js","/assets/ios-shell-CJAVWHnp.js","/assets/ishikawaDiagram-5VMMS53U-BPuVmKfy.js","/assets/journeyDiagram-3NMN7TZE-utQ_ttLh.js","/assets/kanban-definition-UXKFOSKX-zbKtuDgK.js","/assets/katex-42pIM-D0.js","/assets/label-Be92-jBK.js","/assets/lakehouse-feature-B0tJuYaR.js","/assets/last-section-BjJUWWJC.js","/assets/layout-BwTKYGUE.js","/assets/layout-T61ugkPq.js","/assets/linear-CDAfDCw8.js","/assets/list-empty-state-Cy5gsZDj.js","/assets/load-error-state-D7dJVePv.js","/assets/marketing-page-CitOFP7P.js","/assets/master-BIGu4LTP.js","/assets/memory-DL895nHE.js","/assets/mermaid.core-0Q5u4vzA.js","/assets/migrate-BsmAFX2h.js","/assets/mindmap-definition-YA3MSWOX-fWRN06bb.js","/assets/mobile-slides-view-uSIYGKdJ.js","/assets/moderation-BqRtK8gc.js","/assets/not-found-page-mRHW0sHX.js","/assets/notes-detail-DBTAJIB9.js","/assets/notes-editor-engine-iHIu0juq.js","/assets/notes-toolbar-C8ISp42i.js","/assets/notes-view-DL0homOp.js","/assets/ordinal-Co5VFUv_.js","/assets/page-2DeCxYmM.js","/assets/page-B6Ts0Edk.js","/assets/page-C7-l9Pbn.js","/assets/page-CoiZBQM5.js","/assets/page-Dkrh4XKE.js","/assets/page-title-DYApA8zF.js","/assets/page-xGILBDR2.js","/assets/pdf-CVg6rHJZ.js","/assets/pdf-CukUeU1J.js","/assets/pdf-actions-KOaYw4m3.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-BfXUL-3l.js","/assets/pieDiagram-E7YTZNPT-DKp5AGZr.js","/assets/pivot-editor-panel-B4QuAt9V.js","/assets/platform-CEW9VAeJ.js","/assets/popover-D5CzuJfn.js","/assets/pptx-actions-CxV-kUK4.js","/assets/preview-surface-BgBeAG0R.js","/assets/profile-card-zQ7-z5ym.js","/assets/public-templates-C-l7Hyca.js","/assets/purify.es-BEok1DAW.js","/assets/quadrantDiagram-AXDQQJYC-BdR3Vc6a.js","/assets/radio-group-TzduHf8N.js","/assets/railroadDiagram-O6MQD6OU-C4AHVZb0.js","/assets/report-queue-KOtzSw_i.js","/assets/requirementDiagram-BXWQKSXE-Fk7vMDpm.js","/assets/revision-preview-CJEjQZQr.js","/assets/ruler-backdrop-CrN7QE3K.js","/assets/sankeyDiagram-P5KCCOFB-DQgKc6-W.js","/assets/scroll-behavior-CfQP4dxo.js","/assets/section-BRpy0XLE.js","/assets/section-head-pXIm1lbA.js","/assets/select-0cUf3kmu.js","/assets/send-to-chat-C-8zJGja.js","/assets/send-to-chat-items-DlraVODR.js","/assets/separator-CboM8gLZ.js","/assets/sequenceDiagram-WJ2MYXX4-d4Xs4Q_T.js","/assets/shape-Hd117Mjh.js","/assets/share-links-CGhHgAbh.js","/assets/shared-document-CRq02kQ8.js","/assets/sheet-core-BY2AkZeb.js","/assets/sheet-formula-eval-CccyWh9U.js","/assets/sheet-formula-parser-Dk8EVV5D.js","/assets/sheet-import-actions-BXsmRo0v.js","/assets/sheet-view-DXjiuF55.js","/assets/shortcuts-help-dialog-Dx-SG-PE.js","/assets/side-panel-layout-B5c9yDle.js","/assets/site-header-bZaIIe5V.js","/assets/site-pages-CqWokXkq.js","/assets/sizeCapture-INFHLROL-CPYwbbWJ.js","/assets/skeleton-a6uBBsjV.js","/assets/slider-C3JhWpT8.js","/assets/slides-detail-XGZddKzv.js","/assets/slides-editor-engine-CHIx3vNy.js","/assets/slides-image-input-Bv-Y5pmL.js","/assets/slides-view-b_kGxMe2.js","/assets/stateDiagram-D77RDMKH-B6yrCAzX.js","/assets/stateDiagram-v2-MP3YSRHH-jwPXZ_J_.js","/assets/string-Soed2ezU.js","/assets/swimlanes-42K2YHIH-Dz9MnTIl.js","/assets/swimlanesDiagram-VR7AAH4N-wwuvstmm.js","/assets/switch-D3Wj9oD8.js","/assets/table-BJ5dSJ8B.js","/assets/table-grid-picker-Ccsv-JZu.js","/assets/tabs-DJE1dokB.js","/assets/template-category-items-BlQESXuH.js","/assets/template-gallery-CO1M9Dh4.js","/assets/template-landing-CMT4nFG9.js","/assets/template-review-queue-DxL2yqL8.js","/assets/templates-DoXLnmu6.js","/assets/text-edit-section-CndfR4lQ.js","/assets/textarea-CtGheNaA.js","/assets/theme-panel-Cl8Q9fED.js","/assets/thread-view-DliF_Tgx.js","/assets/time-KG7V5VmM.js","/assets/timeline-definition-24CTP7MA-BGZkkYbc.js","/assets/toggle-x3eN2ry3.js","/assets/toolbar-BwOZp5vm.js","/assets/trash-page-kOkgkcih.js","/assets/unread-dot-CqH1XXCA.js","/assets/upload-kind-CfK-_SSA.js","/assets/upload-queue-CVIhXcNI.js","/assets/use-account-settings-DrVHamqK.js","/assets/use-chat-CAcK6CcZ.js","/assets/use-chat-badge-Du5ppUKK.js","/assets/use-chat-stream-Cexpgrg5.js","/assets/use-coarse-pointer-tlwHvDRJ.js","/assets/use-discussion-signal-CMjoDc7o.js","/assets/use-mobile-sheet-gestures-C5fQWmii.js","/assets/use-moderation-F1UN1E9X.js","/assets/use-object-layer-Chrr2t7s.js","/assets/use-presence-updater-Bbeok2jn.js","/assets/use-reveal-XeAIe12X.js","/assets/use-revision-history-BtdIwc1J.js","/assets/use-send-to-chat-DNieEA8u.js","/assets/use-workspace-bots-DqGVPWAk.js","/assets/use-workspace-members-B2_16r-p.js","/assets/use-workspace-nav-items-DaYLwKNF.js","/assets/vendor-app-b7hxfC01.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-CQQSzmtu.js","/assets/vendor-ui-history-D6I8___I.js","/assets/vendor-yorkie-6vtMBw9m.js","/assets/vennDiagram-4TSXK5OY-DY2gDha1.js","/assets/views-trend-chart-BhWPEy_R.js","/assets/wardleyDiagram-VM6X3IG4-DRbuxyzM.js","/assets/wb-button-CHViaVuM.js","/assets/webhook-copy-EwRO-X7f.js","/assets/webhook-detail-page-DbLlKmYt.js","/assets/webhooks-section-B72DCrCf.js","/assets/workspace-analytics-P-59ovqL.js","/assets/workspace-documents-DCbjoz6d.js","/assets/workspace-home-Dtky3_S8.js","/assets/workspace-settings-8y76whwG.js","/assets/workspace-templates-BgQld_VR.js","/assets/xychartDiagram-S5SC5T6Z-DBiP7JrE.js","/assets/yield-Ck8uOiDY.js","/assets/yorkie-array-remove-8OMT-rz7.js","/assets/yorkie-board-store-fj-u1pPd.js","/assets/yorkie-doc-store-CjNVYGbm.js","/assets/yorkie-plain-CcLb0xGe.js","/assets/yorkie-slides-store-Ren_G4ao.js","/assets/zoom-controller-CRq5xU1B.js"]};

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
