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
const MANIFEST = {"version":"86dfa6ef3ffff426","base":"/","precache":["/assets/PrivateRoute-BMq2aCfJ.js","/assets/chat-CG_QjAPq.js","/assets/chat-cache-M2kz6HZp.js","/assets/index-C_GCqTel.js","/assets/index-DuS0RTv2.css","/assets/page-title-bnAFZUaK.js","/assets/use-account-settings-BR6eLJR3.js","/assets/use-chat-badge-CkM1Pbld.js","/assets/use-chat-stream-CG1ja0JM.js","/assets/vendor-app-DMdPVeCT.js","/assets/vendor-react-mBXy0zzs.js","/assets/vendor-ui-DMuw0aTZ.js","/assets/vendor-yorkie-DpFuDPDx.js"],"assets":["/assets/AuthorAvatar-YkjVjHlt.js","/assets/CommentSidePanel-nvN7cphh.js","/assets/CommentThreadCard-DUq-S2Bb.js","/assets/IconArrowDown-CeQoG4rh.js","/assets/IconArrowUp-2FugyL27.js","/assets/IconBorderAll-DbyljSt_.js","/assets/IconBrush-DaNlhC1t.js","/assets/IconCalendar-DE2MWLwA.js","/assets/IconChevronDown-DclN0PD4.js","/assets/IconChevronRight-DZeCv2He.js","/assets/IconChevronUp-GbZi_ZHU.js","/assets/IconCopy-DZIhfd8o.js","/assets/IconCut-BFNcgqoU.js","/assets/IconDots-DZC8YiCQ.js","/assets/IconDotsVertical-GMXnlRnl.js","/assets/IconDownload-DHrfV_f5.js","/assets/IconExternalLink-BhXn7gTH.js","/assets/IconEye-3ISL_v-v.js","/assets/IconEyeOff-CGiF5yQm.js","/assets/IconFileTypePdf-CxsMUS67.js","/assets/IconHash-DpLO1F5Z.js","/assets/IconLink-MQCjU_tF.js","/assets/IconList-BZczdmsq.js","/assets/IconListCheck-Cl-0uBDz.js","/assets/IconLoader2-umneXi5y.js","/assets/IconLock-CtpWaHZV.js","/assets/IconLogout-Bc4KlgqY.js","/assets/IconMessagePlus-BDUfiSLh.js","/assets/IconPalette-ldF__n0M.js","/assets/IconPencil-BxvonP3n.js","/assets/IconPlayerPlay-BTpyPycv.js","/assets/IconPlus-CcTVt8Bu.js","/assets/IconRowInsertTop-DbzpImWu.js","/assets/IconTable-BPmRnwlz.js","/assets/IconTrash-DV7vbfvL.js","/assets/IconUser-jTqo2EUa.js","/assets/IconX-CUIdfdlG.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-DXTHF1Vq.js","/assets/PrivateRoute-BMq2aCfJ.js","/assets/abnfDiagram-VCTEODGH-CZ9BvCOg.js","/assets/alert-dialog-BQgASJI7.js","/assets/analytics-B6M0k34f.js","/assets/apply-imported-content-DnJD7OgT.js","/assets/arc-DVxeUsK1.js","/assets/architectureDiagram-5GKGNRK7-CtoxTwDD.js","/assets/avatar-CljPBP9y.js","/assets/avatar-stack-Dd2sGsTU.js","/assets/badge-BMFzDLD2.js","/assets/band-Cp9Mp29U.js","/assets/band-numerics-DsSYKwSA.js","/assets/bar-chart-renderer-r5mF9WPu.js","/assets/blockDiagram-I7D4REHJ-DlyT8j3w.js","/assets/board-detail-BfZd0fk0.js","/assets/board-document-BPnCpk1q.js","/assets/board-export-C998UyPt.js","/assets/board-follow-bridge-BfaiQ1W2.js","/assets/board-view-CKE13gZV.js","/assets/c4Diagram-7LVT6UL2-Dcbc3UHn.js","/assets/channel-Clp1nyqg.js","/assets/chart-C1lOURyY.js","/assets/chart-editor-panel-S-CGrlco.js","/assets/chart-object-layer-WWqyLo00.js","/assets/chat-CG_QjAPq.js","/assets/chat-anchor-cMZrln45.js","/assets/chat-cache-M2kz6HZp.js","/assets/chat-page-D9KZZrrN.js","/assets/chat-panel-9sn44dF0.js","/assets/chat-panel-context-CkwB91W8.js","/assets/chat-panel-slot-BhnxEyWG.js","/assets/checkbox-CGulEWD6.js","/assets/chunk-2Q5K7J3B-BNpnu0vj.js","/assets/chunk-5VM5RSS4-DFEjjBdm.js","/assets/chunk-F27PBJKO-BxrMxkPj.js","/assets/chunk-IMKFNOWR-hJi8nMAR.js","/assets/chunk-JWPE2WC7-8Gw76dN-.js","/assets/chunk-POPQ4Y6H-DH-kLJ08.js","/assets/chunk-SVP7TREG-CVMhV-cr.js","/assets/chunk-TICWLB2K-BsGvi53a.js","/assets/chunk-XXDRQBXY-DRbFV9Ap.js","/assets/classDiagram-ZZMXUADV-p3gEXUVk.js","/assets/classDiagram-v2-VYDZK3BY-DOFBdLjg.js","/assets/code-language-packs-_y8Sj2Md.js","/assets/color-swatch-button-BBu6t8ed.js","/assets/conditional-format-panel-H9lBiCQd.js","/assets/context-menu-DTyVpoIX.js","/assets/cose-bilkent-JH36ORCC-BDStKS4z.js","/assets/createReactComponent-HhCFkLiy.js","/assets/cynefin-OW5HDTMX-Bl-xigJD.js","/assets/cynefinDiagram-5FMLGOSQ-DxZQpeKm.js","/assets/cytoscape.esm-DNWELjsA.js","/assets/dagre-GXQ25YYZ-CCsi5ng7.js","/assets/data-validation-panel-Bf0e2M19.js","/assets/datasource-dialog-BuNKNVem.js","/assets/datasource-selector-Dom1jMlu.js","/assets/datasource-view-BAoFPGrr.js","/assets/datasources-C_8L3_Cl.js","/assets/date-cell-BVaF4Pe4.js","/assets/date-format-preference-BBjxa0c-.js","/assets/default-light-BiYq_3uJ.js","/assets/defaultLocale-VYL60O5A.js","/assets/diagram-S7CK7UJ4-DCkI-5v0.js","/assets/diagram-UQ7AKVKN-DpIyg0mg.js","/assets/diagram-VSXAHHWV-CGvj-XUc.js","/assets/diagram-VX7I27RA-D92gbL-M.js","/assets/diagram-Z3DM3KII-BRLPZyzI.js","/assets/docs-detail-CTs9dcMJ.js","/assets/docs-formatting-toolbar-Cq6C5zi4.js","/assets/document-analytics-CVPecoHp.js","/assets/document-detail-BDL7A2j8.js","/assets/document-link-BGNJfpCI.js","/assets/document-list-B6HOXEO0.js","/assets/document-list-utils-BFrjJru-.js","/assets/document-type-meta-X8Qmk8JK.js","/assets/documents-D_tTSzWk.js","/assets/docx-actions-DOJHewqN.js","/assets/download-file-j9Go3G6_.js","/assets/dropdown-menu-BKkkB4S5.js","/assets/ebnfDiagram-PWID7BFC-C6C_SGxR.js","/assets/emoji-picker-CAa1bGgU.js","/assets/en_US-Dzw7FEKu.js","/assets/en_US-ukuX07W0.js","/assets/erDiagram-RLTQ6QDP-CrMhJS5g.js","/assets/export-utils-42hMjyEs.js","/assets/file-detail-D2d4F-tZ.js","/assets/file-meta-CocOT9Pp.js","/assets/fit-to-content-Qnf620ox.js","/assets/flowDiagram-HODETNUW-5B0jVOvy.js","/assets/folders-CG57XHOX.js","/assets/font-catalog.full-CdPAPyY9.js","/assets/font-files.data-B65Linad.js","/assets/font-size-picker-CLBq44UO.js","/assets/footer-CDseP7fF.js","/assets/ganttDiagram-EL5Y4UJY-COQiwTYe.js","/assets/generic-file-view-vhmLR_Nb.js","/assets/gitGraphDiagram-WWUBYQGX-D_Z5J55b.js","/assets/group-channels-DLVQjB_l.js","/assets/history-panel-k2IfEOXn.js","/assets/image-cache-CyeC3PPD.js","/assets/image-object-layer-DX_ObHey.js","/assets/image-upload-BaImN6rH.js","/assets/index-C_GCqTel.js","/assets/index-DDzjZsjN.js","/assets/index-DuS0RTv2.css","/assets/index-dTHBKYpS.js","/assets/index-mTHwn4ha.js","/assets/index-wZTPsVMz.js","/assets/infoDiagram-27XIBGKW-CTrKdr6o.js","/assets/init-Ci81MKL9.js","/assets/input-CEkc3K5m.js","/assets/invite-accept-CqkVAjF-.js","/assets/ishikawaDiagram-5VMMS53U-DIvBTqIb.js","/assets/journeyDiagram-3NMN7TZE-C6ZT6XFm.js","/assets/kanban-definition-UXKFOSKX-BxKEof08.js","/assets/katex-wiD0lAuA.js","/assets/label-peYVr8aT.js","/assets/lakehouse-feature-CjhPLzSV.js","/assets/last-section-Du-MLOSM.js","/assets/layout-BB_zrIqs.js","/assets/layout-DttRcmB5.js","/assets/linear-P9Dd9X1L.js","/assets/load-error-state-CW38QD0b.js","/assets/marketing-page-TD68SrQ1.js","/assets/master-CjHbornm.js","/assets/memory-YfQ-ZYlr.js","/assets/mermaid.core-BmWgT6Wg.js","/assets/migrate-BYVObSWd.js","/assets/mindmap-definition-YA3MSWOX-WEohAYv9.js","/assets/mobile-slides-view-DapKsSNM.js","/assets/moderation-CU7wAt_3.js","/assets/notes-detail-DR_1Giqg.js","/assets/notes-editor-engine-CfpiZvy4.js","/assets/notes-toolbar-CGbBYfyY.js","/assets/notes-view-BHMR2YOV.js","/assets/ordinal-Dnj_-T_A.js","/assets/page-BUNV77uu.js","/assets/page-DPhZjKhq.js","/assets/page-DdXIWw1y.js","/assets/page-DuVrFfct.js","/assets/page-ZN334FbX.js","/assets/page-sblZAj-I.js","/assets/page-title-bnAFZUaK.js","/assets/pdf-BVKZAXug.js","/assets/pdf-CUo_neIc.js","/assets/pdf-actions-CQHbmvTU.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-C8v2dxoB.js","/assets/pieDiagram-E7YTZNPT-Bz9S7tib.js","/assets/pivot-editor-panel-70y6sGha.js","/assets/platform-CC3B5cCx.js","/assets/popover-BpCKm8zw.js","/assets/pptx-actions-BLH3DQnq.js","/assets/preview-surface-YV4pOpgk.js","/assets/public-templates-CsCRP2Vy.js","/assets/purify.es-DuqCneSW.js","/assets/quadrantDiagram-AXDQQJYC-D7qRB4hT.js","/assets/radio-group-Ugj18kmD.js","/assets/railroadDiagram-O6MQD6OU-SdxeyRkR.js","/assets/report-queue-CUCVePIy.js","/assets/requirementDiagram-BXWQKSXE-BeD6epzS.js","/assets/revision-preview-Be3SKWQF.js","/assets/ruler-backdrop-DTYEaEDl.js","/assets/sankeyDiagram-P5KCCOFB-BqGD6Svt.js","/assets/scroll-behavior-BbYD3NfU.js","/assets/section-BAEU-g7u.js","/assets/section-head-CW3ZFss4.js","/assets/select-vhSTNE2Z.js","/assets/send-to-chat-C14B79Ke.js","/assets/send-to-chat-items-CrMzQ7cC.js","/assets/separator-BnK-eQQb.js","/assets/sequenceDiagram-WJ2MYXX4-C-7ZWW4Z.js","/assets/shape-CcDoXlRA.js","/assets/share-links-yy0fHinw.js","/assets/shared-document-CvNbZn7n.js","/assets/sheet-core-C7CSDLWn.js","/assets/sheet-formula-eval-CWnovGl4.js","/assets/sheet-formula-parser-BQ6eocok.js","/assets/sheet-import-actions-boh9DLPF.js","/assets/sheet-view-DBMl2A_U.js","/assets/shortcuts-help-dialog-lvFJjFdq.js","/assets/side-panel-layout-Ckc6OtAh.js","/assets/site-header-BA4xXTHP.js","/assets/site-pages-CJkYFLSz.js","/assets/sizeCapture-INFHLROL-B-ZCvmhN.js","/assets/skeleton-BhG4h_ut.js","/assets/slider-DitTwvtk.js","/assets/slides-detail-CsvQbl8B.js","/assets/slides-editor-engine-J4fgRUAI.js","/assets/slides-image-input-DdGrt_0I.js","/assets/slides-view-CbQOWzjp.js","/assets/stateDiagram-D77RDMKH-BsO7hNVO.js","/assets/stateDiagram-v2-MP3YSRHH-Bxp5To0m.js","/assets/string-8sYi7Riw.js","/assets/swimlanes-42K2YHIH-qHzmHzZG.js","/assets/swimlanesDiagram-VR7AAH4N-DNKUPKmw.js","/assets/switch-Bis4RPCP.js","/assets/table-grid-picker-Bl32hylx.js","/assets/table-rtoJVfyW.js","/assets/tabs-BoRrLBjF.js","/assets/template-category-items-CFfa-UvV.js","/assets/template-gallery-CPQkzhUo.js","/assets/template-landing-B4v3jn49.js","/assets/template-review-queue-CY9EPpwJ.js","/assets/templates-Cvl7hNOM.js","/assets/text-edit-section-BvA_4IWe.js","/assets/textarea-C6d9t14E.js","/assets/theme-panel-nMLBwMOx.js","/assets/theme-toggle-Bslbd7Hd.js","/assets/thread-view-CON_LH9o.js","/assets/time-KS4acuIA.js","/assets/timeline-definition-24CTP7MA-CyfWOi89.js","/assets/toggle-BdjoLr4g.js","/assets/toolbar-gGmA-M0W.js","/assets/trash-page-C-toszOF.js","/assets/unread-dot-BtwlkRdY.js","/assets/upload-kind-DmzwMp1o.js","/assets/upload-queue-cl3A20Nn.js","/assets/use-account-settings-BR6eLJR3.js","/assets/use-chat-CxdYjED_.js","/assets/use-chat-badge-CkM1Pbld.js","/assets/use-chat-stream-CG1ja0JM.js","/assets/use-coarse-pointer-2jrNA8Ot.js","/assets/use-discussion-signal-Cpv6gQwZ.js","/assets/use-mobile-sheet-gestures-CgJaCOKf.js","/assets/use-moderation-Dyy7yVVo.js","/assets/use-object-layer-B-jBDUO5.js","/assets/use-presence-updater-B-GpF-fI.js","/assets/use-reveal-BiLCKYIN.js","/assets/use-revision-history-BKuYddfp.js","/assets/use-send-to-chat-DGfjaLc3.js","/assets/use-workspace-bots-DbvXCz1p.js","/assets/use-workspace-nav-items-D5gti0Fm.js","/assets/vendor-app-DMdPVeCT.js","/assets/vendor-react-mBXy0zzs.js","/assets/vendor-ui-DMuw0aTZ.js","/assets/vendor-ui-history-CZNd6lzf.js","/assets/vendor-yorkie-DpFuDPDx.js","/assets/vennDiagram-4TSXK5OY-D0Av2Aov.js","/assets/views-trend-chart-DreZFae-.js","/assets/wardleyDiagram-VM6X3IG4-CH5Iy9VV.js","/assets/wb-button-Cjk33C3E.js","/assets/webhook-copy-Da9RgG6f.js","/assets/webhook-detail-page-BQt2R79M.js","/assets/webhooks-section-Bue7Ilwe.js","/assets/workspace-analytics-DYgiqb_F.js","/assets/workspace-documents-CacIwruy.js","/assets/workspace-home-DEU-kPfm.js","/assets/workspace-settings-BtIORL0M.js","/assets/workspace-templates-CEFGoqtE.js","/assets/xychartDiagram-S5SC5T6Z-zlPD2I7H.js","/assets/yield-2CkuDRuU.js","/assets/yorkie-array-remove-Df6CkZb_.js","/assets/yorkie-board-store-Btblie3X.js","/assets/yorkie-doc-store-BFwQK3FU.js","/assets/yorkie-plain-CVuogqIZ.js","/assets/yorkie-slides-store-Cr5rnN05.js","/assets/zoom-controller-Br7fTQzH.js"]};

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
