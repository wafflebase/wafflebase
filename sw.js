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
const MANIFEST = {"version":"6133ea7a1f80b4f3","base":"/","precache":["/assets/PrivateRoute-IBTCf9d2.js","/assets/chat-Xtm1wbq2.js","/assets/chat-cache-M2kz6HZp.js","/assets/index-FaBR01R2.js","/assets/index-iIXIBKW1.css","/assets/page-title-bnAFZUaK.js","/assets/use-account-settings-C_OWBTZD.js","/assets/use-chat-badge-BEG0pwM3.js","/assets/use-chat-stream-B-NAy68S.js","/assets/vendor-app-Xp52gxKt.js","/assets/vendor-react-CIHCPtmn.js","/assets/vendor-ui-DmMByzvC.js","/assets/vendor-yorkie-BXDPDYhu.js"],"assets":["/assets/AuthorAvatar-C_Zoh0X4.js","/assets/CommentSidePanel-CRk1mVN9.js","/assets/CommentThreadCard-FCBBYlCc.js","/assets/IconArrowDown-h5fI-SxW.js","/assets/IconArrowUp-OX8kPqRv.js","/assets/IconBorderAll-qwf003UG.js","/assets/IconBrush-p-3fv865.js","/assets/IconCalendar-Cle1-3kf.js","/assets/IconChevronDown-VPHDyRvk.js","/assets/IconChevronRight-ycrHyPEE.js","/assets/IconChevronUp-C0iENG50.js","/assets/IconCut-K1RA72DI.js","/assets/IconDots-DaezrMUa.js","/assets/IconDotsVertical-C9gypCfv.js","/assets/IconDownload-h7g4B0dv.js","/assets/IconExternalLink-iO-YlHNB.js","/assets/IconEye-Bfgsx80g.js","/assets/IconEyeOff-LTjy85H9.js","/assets/IconFileTypePdf-BwstL5Bq.js","/assets/IconHash-Bg-E_PXo.js","/assets/IconLink-DgXirDpx.js","/assets/IconList-BRRKNvH4.js","/assets/IconListCheck-COLbiEci.js","/assets/IconLock-DxH6Hpy2.js","/assets/IconMessagePlus-Cg_n5sSU.js","/assets/IconPalette-IzSZlAkI.js","/assets/IconPencil-D5_27lEa.js","/assets/IconPlayerPlay-2t4M17su.js","/assets/IconPlus-Bg_sgjmH.js","/assets/IconRowInsertTop-BpQFPXxR.js","/assets/IconStrikethrough-CyoHy_CN.js","/assets/IconTable-D4r4nQLH.js","/assets/IconTrash-DAmkfok3.js","/assets/IconUser-Ci4jYzIT.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-DSAa8Oy8.js","/assets/PrivateRoute-IBTCf9d2.js","/assets/abnfDiagram-VCTEODGH-CGfQqxbZ.js","/assets/alert-dialog-Bleg-_Qw.js","/assets/analytics-Dvnrb2V9.js","/assets/apply-imported-content-GD77q3Mv.js","/assets/arc-BqV7cBAC.js","/assets/architectureDiagram-5GKGNRK7-Cdz8yWDl.js","/assets/avatar-DBwWzl22.js","/assets/avatar-stack-DUNZ2cI7.js","/assets/badge-Db9u2Ke4.js","/assets/band-BdT7dlMm.js","/assets/band-numerics-DGXK-KEr.js","/assets/bar-chart-renderer-C_INBmCg.js","/assets/blockDiagram-I7D4REHJ-BN3WZhmG.js","/assets/board-detail-BLSjLuDC.js","/assets/board-document-BPnCpk1q.js","/assets/board-export-CrYbHonL.js","/assets/board-follow-bridge-BfaiQ1W2.js","/assets/board-view-BlFuCwAd.js","/assets/brand-ground-BnER3ylM.js","/assets/brand-notice-Brq-S8H1.js","/assets/c4Diagram-7LVT6UL2-B7356yGe.js","/assets/channel-BoCnro5q.js","/assets/chart-editor-panel-CarbBzpE.js","/assets/chart-object-layer-B3q0vwhO.js","/assets/chart-uZbfBt4w.js","/assets/chat-Xtm1wbq2.js","/assets/chat-anchor-Nafwp5h7.js","/assets/chat-cache-M2kz6HZp.js","/assets/chat-page-Cwcg6TyU.js","/assets/chat-panel-DWgt_mCt.js","/assets/chat-panel-context-DRU9nsBq.js","/assets/chat-panel-slot-FyKjX--a.js","/assets/checkbox-CWc5kikj.js","/assets/chunk-2Q5K7J3B-CEpYAS_o.js","/assets/chunk-5VM5RSS4-CLvNlau_.js","/assets/chunk-F27PBJKO-CHYV7fO7.js","/assets/chunk-IMKFNOWR-ChTYQ-eF.js","/assets/chunk-JWPE2WC7-DlJTme9a.js","/assets/chunk-POPQ4Y6H-Ddec5LWr.js","/assets/chunk-SVP7TREG-r5-CfVmd.js","/assets/chunk-TICWLB2K-Cjhw0-yh.js","/assets/chunk-XXDRQBXY-qsHK6YFq.js","/assets/classDiagram-ZZMXUADV-0mLL_D--.js","/assets/classDiagram-v2-VYDZK3BY-DdBt0nbs.js","/assets/code-language-packs-DoKZiSe9.js","/assets/color-swatch-button-i1DwxxW_.js","/assets/conditional-format-panel-BySJt7lI.js","/assets/context-menu-CnG-4Zr5.js","/assets/copy-demo-page-WcPFCdG6.js","/assets/cose-bilkent-JH36ORCC-N5TNm5Mw.js","/assets/cynefin-OW5HDTMX-nQzh90dH.js","/assets/cynefinDiagram-5FMLGOSQ-D3orcfBK.js","/assets/cytoscape.esm-DNWELjsA.js","/assets/dagre-GXQ25YYZ-BlKJNmy1.js","/assets/data-validation-panel-SAAkDNky.js","/assets/datasource-dialog-CjHJnG20.js","/assets/datasource-selector-C9j1YQ3D.js","/assets/datasource-view-Bh5FqWrz.js","/assets/datasources-n2Z-XLit.js","/assets/date-cell-Dvm7-eel.js","/assets/date-format-preference-Dlp6_ugA.js","/assets/default-light-BiYq_3uJ.js","/assets/defaultLocale-VYL60O5A.js","/assets/diagram-S7CK7UJ4-BsyqbGqC.js","/assets/diagram-UQ7AKVKN-Dit2DLcJ.js","/assets/diagram-VSXAHHWV-mdhvoodz.js","/assets/diagram-VX7I27RA-CjU5KqZV.js","/assets/diagram-Z3DM3KII-CnInGlhG.js","/assets/docs-detail-CFcse3jo.js","/assets/docs-formatting-toolbar-BjNc5Wjj.js","/assets/document-analytics-Bq-oTd2D.js","/assets/document-detail-D32nhJKn.js","/assets/document-link-ZIwhQVea.js","/assets/document-list-CCADFVr6.js","/assets/document-list-utils-DO3M8_M2.js","/assets/document-type-meta-B4yEdPmm.js","/assets/documents-DhXnU6i8.js","/assets/docx-actions-CaktTEcf.js","/assets/download-file-BSapbStG.js","/assets/dropdown-menu-C65Il_7m.js","/assets/ebnfDiagram-PWID7BFC-D8ytY32X.js","/assets/emoji-picker-55pJfVvc.js","/assets/en_US-Dzw7FEKu.js","/assets/en_US-ukuX07W0.js","/assets/erDiagram-RLTQ6QDP-BF9Ot45u.js","/assets/export-utils-C4DCPzMI.js","/assets/file-detail-D9S-Mzjm.js","/assets/file-meta-CxZ8E8yY.js","/assets/fit-to-content-Bwn0E1i2.js","/assets/flowDiagram-HODETNUW-HjsRWowD.js","/assets/folders-elRkh764.js","/assets/font-catalog.full-CdPAPyY9.js","/assets/font-files.data-B65Linad.js","/assets/font-size-picker-CNh8etv4.js","/assets/footer-BgVq-oCg.js","/assets/ganttDiagram-EL5Y4UJY-CvRa3j1T.js","/assets/generic-file-view-CJ509Ki3.js","/assets/gitGraphDiagram-WWUBYQGX-CRNGaPuj.js","/assets/group-channels-DLVQjB_l.js","/assets/history-panel-B6n87fQz.js","/assets/image-cache-CFAMuHti.js","/assets/image-object-layer-DW_49Jkx.js","/assets/image-upload-2wF_-miL.js","/assets/index-BbAmnyQt.js","/assets/index-BuC5UcU3.js","/assets/index-CYLgM_af.js","/assets/index-CjOSmhjs.js","/assets/index-FaBR01R2.js","/assets/index-iIXIBKW1.css","/assets/infoDiagram-27XIBGKW-eMoT4jDl.js","/assets/init-Ci81MKL9.js","/assets/input-Dk-7jwSn.js","/assets/invite-accept-ShsQaxp8.js","/assets/ios-shell-BvWRCs--.js","/assets/ishikawaDiagram-5VMMS53U-DxBJMqRQ.js","/assets/journeyDiagram-3NMN7TZE-9scPYB12.js","/assets/kanban-definition-UXKFOSKX-B6oZCV_Y.js","/assets/katex-wiD0lAuA.js","/assets/label-CHcloKtL.js","/assets/lakehouse-feature-DFpi2sU6.js","/assets/last-section-Du-MLOSM.js","/assets/layout-CXcuJcwV.js","/assets/layout-Yc1zeskk.js","/assets/linear-CTQTT0L-.js","/assets/list-empty-state-DxNfQivp.js","/assets/load-error-state-ATovxn3e.js","/assets/marketing-page-YqYyEK2U.js","/assets/master-CjHbornm.js","/assets/memory-r3GS4sYW.js","/assets/mermaid.core-BMAmV300.js","/assets/migrate-DfAS6J8i.js","/assets/mindmap-definition-YA3MSWOX-DTLg-7NM.js","/assets/mobile-slides-view-DWgGoSR9.js","/assets/moderation-BasROrvh.js","/assets/not-found-page-CqkNrNY2.js","/assets/notes-detail-BiB1P1px.js","/assets/notes-editor-engine-CFl4ko9-.js","/assets/notes-toolbar-DzBZYFL2.js","/assets/notes-view-D3zz-4wt.js","/assets/ordinal-CwSIaSLZ.js","/assets/page-1ThsQLOM.js","/assets/page-BgnnMomn.js","/assets/page-CAl6HIzN.js","/assets/page-DTfCmFlg.js","/assets/page-Hrryi4nW.js","/assets/page-kGpNSLgs.js","/assets/page-title-bnAFZUaK.js","/assets/pdf-CUo_neIc.js","/assets/pdf-Cz8PXTZV.js","/assets/pdf-actions-Bf2lyUqI.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-DU8Tu9Wh.js","/assets/pieDiagram-E7YTZNPT-BXGlOC1f.js","/assets/pivot-editor-panel--4HnPFqf.js","/assets/platform-CC3B5cCx.js","/assets/popover-BBR4BZ2k.js","/assets/pptx-actions-BJ8nstS2.js","/assets/preview-surface-DyV2Uidl.js","/assets/profile-card-BYEUQpFU.js","/assets/public-templates-CBrSaCUB.js","/assets/purify.es-DuqCneSW.js","/assets/quadrantDiagram-AXDQQJYC-nNnosx8h.js","/assets/radio-group-P9SNselz.js","/assets/railroadDiagram-O6MQD6OU-CxbXngox.js","/assets/report-queue-6qtu5J5J.js","/assets/requirementDiagram-BXWQKSXE-DW-G5Ov0.js","/assets/revision-preview-D1EBikvf.js","/assets/ruler-backdrop-DDmSOd6P.js","/assets/sankeyDiagram-P5KCCOFB-D3xSamQr.js","/assets/scroll-behavior-BbYD3NfU.js","/assets/section-YAG_57ns.js","/assets/section-head-Bl9BIMus.js","/assets/select-BVGB86Jp.js","/assets/send-to-chat-Cs9EJNTk.js","/assets/send-to-chat-items-sjskmc2w.js","/assets/separator-ChERfPdC.js","/assets/sequenceDiagram-WJ2MYXX4-D3EHSKEx.js","/assets/shape-CC-vyttq.js","/assets/share-links-h8dmXBOW.js","/assets/shared-document-DVi6XYkb.js","/assets/sheet-core-CY8xEU_T.js","/assets/sheet-formula-eval-LRX1Xsri.js","/assets/sheet-formula-parser-CE8zA5ys.js","/assets/sheet-import-actions-_wxA90mZ.js","/assets/sheet-view-DhMTQDeq.js","/assets/shortcuts-help-dialog-DrynU6Ps.js","/assets/side-panel-layout-BcT6rU36.js","/assets/site-header-B7bv37Db.js","/assets/site-pages-CJkYFLSz.js","/assets/sizeCapture-INFHLROL-COUGzKQP.js","/assets/skeleton-CupYg-YU.js","/assets/slider-_FDnQkEo.js","/assets/slides-detail-C5wrTOr8.js","/assets/slides-editor-engine-3DLJkRW3.js","/assets/slides-image-input-BA0s0CdJ.js","/assets/slides-view-DqIlrjZJ.js","/assets/stateDiagram-D77RDMKH-CdJxxN5t.js","/assets/stateDiagram-v2-MP3YSRHH-tQ62lz4g.js","/assets/string-8sYi7Riw.js","/assets/swimlanes-42K2YHIH-COj3z7m-.js","/assets/swimlanesDiagram-VR7AAH4N-LRuO9Lm9.js","/assets/switch-Dq5__TSg.js","/assets/table-grid-picker-Bjh0D49G.js","/assets/table-jzMurLF8.js","/assets/tabs-C7jwQQED.js","/assets/template-category-items-sR0TSj_v.js","/assets/template-gallery-BDVkhMln.js","/assets/template-landing-BSe17ZDj.js","/assets/template-review-queue-C5g0iQhE.js","/assets/templates-BmOulS4Y.js","/assets/text-edit-section-CQvClAz5.js","/assets/textarea-BFPikUbc.js","/assets/theme-panel-D9_ovWLo.js","/assets/thread-view-BEwpWCfg.js","/assets/time-CNS7Ynpe.js","/assets/timeline-definition-24CTP7MA-B6r97e2Q.js","/assets/toggle-Bf3nekxo.js","/assets/toolbar-YGgnL4Sj.js","/assets/trash-page-CZQ61EPd.js","/assets/unread-dot-Dq0swtj4.js","/assets/upload-kind-DmzwMp1o.js","/assets/upload-queue-CwlxNnVn.js","/assets/use-account-settings-C_OWBTZD.js","/assets/use-chat-CY9H8Zz6.js","/assets/use-chat-badge-BEG0pwM3.js","/assets/use-chat-stream-B-NAy68S.js","/assets/use-coarse-pointer-CF9XkgC_.js","/assets/use-discussion-signal-BfpxKujA.js","/assets/use-mobile-sheet-gestures-DXtKG1I1.js","/assets/use-moderation-H2jBD8VA.js","/assets/use-object-layer-BeZWJajI.js","/assets/use-presence-updater-D0fiC1Om.js","/assets/use-reveal-Bj8awUKh.js","/assets/use-revision-history-Cg_N4iqe.js","/assets/use-send-to-chat-BHZajYS8.js","/assets/use-workspace-bots-C9tLkL4c.js","/assets/use-workspace-members-CGckJSGe.js","/assets/use-workspace-nav-items-j-yQgX3S.js","/assets/vendor-app-Xp52gxKt.js","/assets/vendor-react-CIHCPtmn.js","/assets/vendor-ui-DmMByzvC.js","/assets/vendor-ui-history-CMjBurOq.js","/assets/vendor-yorkie-BXDPDYhu.js","/assets/vennDiagram-4TSXK5OY-Cop6yrt7.js","/assets/views-trend-chart-C7Nh5uO3.js","/assets/wardleyDiagram-VM6X3IG4-DQZTyjSE.js","/assets/wb-button-BuwYVV29.js","/assets/webhook-copy-Da9RgG6f.js","/assets/webhook-detail-page-COOYo2pe.js","/assets/webhooks-section-B1xmo_U0.js","/assets/workspace-analytics-DmjyN9Ig.js","/assets/workspace-documents-Bc5qlapb.js","/assets/workspace-home-16Xfsjy_.js","/assets/workspace-settings-CEIBFNzN.js","/assets/workspace-templates-Co3tp6GG.js","/assets/xychartDiagram-S5SC5T6Z-vipV84Ji.js","/assets/yield-2CkuDRuU.js","/assets/yorkie-array-remove-CfnLLHWD.js","/assets/yorkie-board-store-CRrZ_ewI.js","/assets/yorkie-doc-store-526Lmrne.js","/assets/yorkie-plain-CVuogqIZ.js","/assets/yorkie-slides-store-BNfjoFic.js","/assets/zoom-controller-Br7fTQzH.js"]};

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
