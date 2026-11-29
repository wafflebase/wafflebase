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
const MANIFEST = {"version":"dd27c80cab6ca0b6","base":"/","precache":["/assets/PrivateRoute-C_x8iq0i.js","/assets/index-BJPX-dW1.js","/assets/index-C5PyvEc8.css","/assets/use-chat-stream-C1kS5cu9.js","/assets/vendor-app-BvZTr-pA.js","/assets/vendor-react-C7W141vO.js","/assets/vendor-ui-Dqa0Z4NB.js","/assets/vendor-yorkie-BklHLZha.js"],"assets":["/assets/AuthorAvatar-Jqz6_HVL.js","/assets/CommentSidePanel-DbVFFPFj.js","/assets/CommentThreadCard-DgGgKU4E.js","/assets/IconArrowDown-BCZYwrNh.js","/assets/IconArrowUp-BlChRt7j.js","/assets/IconBorderAll-BC8BNy4C.js","/assets/IconBrush-DZABlEtD.js","/assets/IconChevronDown-CjVsZfq-.js","/assets/IconChevronRight-Cc4MEycj.js","/assets/IconChevronUp-ChlSIr6T.js","/assets/IconCopy-CirOTqQC.js","/assets/IconCut-BWZvpCs-.js","/assets/IconDownload-CyCP8r_O.js","/assets/IconEye-CalrSgMO.js","/assets/IconEyeOff-DXOW81OY.js","/assets/IconFileTypePdf-Cs98cB3x.js","/assets/IconHash-CiIBofnS.js","/assets/IconLink-DMzCBJOG.js","/assets/IconList-OqIcNR2e.js","/assets/IconListCheck-D0tMnqex.js","/assets/IconLock-mZDKHqXG.js","/assets/IconLogout-MQ5g_Uhn.js","/assets/IconMessagePlus-CUV01rUu.js","/assets/IconPencil-BPgTSI1N.js","/assets/IconPlayerPlay-CCN8ETgj.js","/assets/IconPlus-CSil1F1I.js","/assets/IconRowInsertTop-55OLl4Nl.js","/assets/IconTable-BQSBkApS.js","/assets/IconTrash-Cbp6jl3H.js","/assets/IconUser-DWEkzRrn.js","/assets/IconX-Bnc9A5fY.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-BGjqq3SO.js","/assets/PrivateRoute-C_x8iq0i.js","/assets/abnfDiagram-VCTEODGH-DhwJWxuv.js","/assets/alert-dialog-C5eo3Zvb.js","/assets/analytics-DLQvRCM_.js","/assets/apply-imported-content-BCBxVVyG.js","/assets/arc-De05bjca.js","/assets/architectureDiagram-5GKGNRK7-nIVy2uFy.js","/assets/avatar-stack-DCQN4M6A.js","/assets/avatar-y4Hl8W41.js","/assets/badge-BJedN_t7.js","/assets/band-CY3kljYB.js","/assets/band-numerics-UgqFgJzD.js","/assets/bar-chart-renderer-DQLLftNy.js","/assets/blockDiagram-I7D4REHJ-1veWY1Rq.js","/assets/board-detail-IxmuQiKs.js","/assets/board-document-CUcPpfjR.js","/assets/board-export-DSW3DudY.js","/assets/board-follow-bridge-Cgit1ypP.js","/assets/board-view-DFZ3fygg.js","/assets/c4Diagram-7LVT6UL2-DWdp5PdI.js","/assets/channel-CXKgoFoi.js","/assets/chart-CGkfArjV.js","/assets/chart-editor-panel-EFnIxSqm.js","/assets/chart-object-layer-62PpOiPg.js","/assets/chat-anchor-Dycevwqf.js","/assets/chat-page-B49HWjUb.js","/assets/chat-panel-Nyqn7ybl.js","/assets/chat-panel-context-BFAxmOLO.js","/assets/chat-panel-slot-C5iwcMAY.js","/assets/checkbox-ZV37Xsea.js","/assets/chunk-2Q5K7J3B-BB9SELsz.js","/assets/chunk-5VM5RSS4-Bhx6srhD.js","/assets/chunk-F27PBJKO-BmBdUuVm.js","/assets/chunk-IMKFNOWR-DZI50c7S.js","/assets/chunk-JWPE2WC7-ByfpY3_z.js","/assets/chunk-POPQ4Y6H-DYn2tqCP.js","/assets/chunk-SVP7TREG-bcwQC2po.js","/assets/chunk-TICWLB2K-BtLq49Xp.js","/assets/chunk-XXDRQBXY-BRxnEyzv.js","/assets/classDiagram-ZZMXUADV-BV7ZmSbn.js","/assets/classDiagram-v2-VYDZK3BY-Dsj4hfiS.js","/assets/code-language-packs-o87aDvlC.js","/assets/color-swatch-button-CAckpSMp.js","/assets/conditional-format-panel-Dhpa0BWB.js","/assets/cose-bilkent-JH36ORCC-CknYyqao.js","/assets/createReactComponent-Cn4En0Xm.js","/assets/cynefin-OW5HDTMX-CNBf_0cv.js","/assets/cynefinDiagram-5FMLGOSQ-CrqHkgEj.js","/assets/cytoscape.esm-C67lDsI5.js","/assets/dagre-GXQ25YYZ-UYuTyV9l.js","/assets/data-validation-panel-BrgsNWCu.js","/assets/datasource-dialog-ChVM70qJ.js","/assets/datasource-selector-Cj486EtU.js","/assets/datasource-view-BTgJB7Ak.js","/assets/datasources-DNaUGc4c.js","/assets/date-cell-Cxc9Fbag.js","/assets/date-format-preference-CASOE73s.js","/assets/default-light-BQR35o0Y.js","/assets/defaultLocale-Cy__Hfzm.js","/assets/diagram-S7CK7UJ4-DMQkAN-l.js","/assets/diagram-UQ7AKVKN-Q-7UAZ_T.js","/assets/diagram-VSXAHHWV-DKsECSZu.js","/assets/diagram-VX7I27RA-CGQJT4IQ.js","/assets/diagram-Z3DM3KII-Bs3-diLu.js","/assets/docs-detail-Bytv7VZI.js","/assets/docs-formatting-toolbar-BzqI9BLP.js","/assets/document-analytics-CHM_ALhp.js","/assets/document-detail-B6K4xrzz.js","/assets/document-link-go-hyBcZ.js","/assets/document-list-BNnwafSi.js","/assets/document-list-utils-CJ87k8lk.js","/assets/document-type-meta-Cz3vpiXT.js","/assets/documents-CZDMqrhA.js","/assets/docx-actions-CyXRJ9o2.js","/assets/download-file-C9I_u6ak.js","/assets/draft-store-oSaQElSq.js","/assets/dropdown-menu-CFgPha78.js","/assets/ebnfDiagram-PWID7BFC-DZwIILvw.js","/assets/en_US-5Xs3lbpF.js","/assets/en_US-CdXMl3pN.js","/assets/erDiagram-RLTQ6QDP-CDysYjQO.js","/assets/export-utils-xSaubFSQ.js","/assets/file-detail-jtHHduWD.js","/assets/file-meta-BfNJSHIs.js","/assets/fit-to-content-yANsO-1d.js","/assets/flowDiagram-HODETNUW-DAsy5I3N.js","/assets/folders-R1_4QLfr.js","/assets/font-catalog.full-B8ZhFDah.js","/assets/font-files.data-CJBWso22.js","/assets/font-size-picker-aco4UrD_.js","/assets/footer-Cd_sNC3l.js","/assets/ganttDiagram-EL5Y4UJY-bFWVQ21r.js","/assets/generic-file-view-CXPaJvbg.js","/assets/gitGraphDiagram-WWUBYQGX-BhDQeIt2.js","/assets/group-channels-BTl2zf_E.js","/assets/history-panel-p02WvLZX.js","/assets/image-cache-BiG3S41o.js","/assets/image-object-layer-CHf92Yag.js","/assets/image-upload-DYoXvcLD.js","/assets/index-BJPX-dW1.js","/assets/index-BSiUy6Qo.js","/assets/index-C5PyvEc8.css","/assets/index-Cfkww7cl.js","/assets/index-CwZPxwPH.js","/assets/index-EVywE1mD.js","/assets/infoDiagram-27XIBGKW-B33LoIyT.js","/assets/init-CRNmhS_2.js","/assets/input-C5LRVZsS.js","/assets/invite-accept-LtQABOTR.js","/assets/ishikawaDiagram-5VMMS53U-CMcSYBEI.js","/assets/journeyDiagram-3NMN7TZE-7-e9JBi6.js","/assets/kanban-definition-UXKFOSKX-3RYtlsEI.js","/assets/katex-DaD7T3kz.js","/assets/label-CARpFZMP.js","/assets/lakehouse-feature-vLKMmyS4.js","/assets/layout-AP93QHxK.js","/assets/layout-ClL3bDbE.js","/assets/linear-Kb64WmOA.js","/assets/load-error-state-C-zijB2h.js","/assets/marketing-page--YSJvU3o.js","/assets/master-CXWF4xhT.js","/assets/memory-h-ODt2KZ.js","/assets/mentions-RXnt5p6z.js","/assets/mermaid.core-DHkC__jZ.js","/assets/migrate-Cwrzcc8D.js","/assets/mindmap-definition-YA3MSWOX-BYlxTu11.js","/assets/mobile-slides-view-S7uKFENm.js","/assets/notes-detail-ByY96uxs.js","/assets/notes-editor-engine-DQruevIw.js","/assets/notes-toolbar-CH0E37pi.js","/assets/notes-view-DpRMNi8N.js","/assets/ordinal-0JGRee0U.js","/assets/page-Bk5Kf9N_.js","/assets/page-C-aRtUQ9.js","/assets/page-CPMS3o3I.js","/assets/page-DRG6Jo-A.js","/assets/page-DjBzgNcb.js","/assets/page-z_1pCwSO.js","/assets/pdf-BGo4dKZW.js","/assets/pdf-CrI5YuzP.js","/assets/pdf-actions-DMjJqyRK.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-v0kBQ6tX.js","/assets/pieDiagram-E7YTZNPT-lFqGYN_N.js","/assets/pivot-editor-panel-cmK0KT8G.js","/assets/platform-BFPfQV1J.js","/assets/popover-B98VYhZa.js","/assets/pptx-actions-Cy3uuSPl.js","/assets/preview-surface-GheYHPAY.js","/assets/public-templates-sxrX6ev1.js","/assets/purify.es-ByJOhQsB.js","/assets/quadrantDiagram-AXDQQJYC-DmBUAwce.js","/assets/radio-group-CVGhxfpG.js","/assets/railroadDiagram-O6MQD6OU-BF7U5HXd.js","/assets/requirementDiagram-BXWQKSXE-COZVeQOS.js","/assets/revision-preview-CKDm7wXg.js","/assets/ruler-backdrop-DI1MtQLX.js","/assets/sankeyDiagram-P5KCCOFB-1-x5282g.js","/assets/scroll-behavior-D1Htb1MI.js","/assets/section-BrV50LGn.js","/assets/section-head-BgqISP3O.js","/assets/select-Cpz0YB7e.js","/assets/send-to-chat-Sxl_lGcU.js","/assets/send-to-chat-items-BP-x9Q9N.js","/assets/separator-BXKdHexY.js","/assets/sequenceDiagram-WJ2MYXX4-S0jntUOy.js","/assets/shape-DayQDfEN.js","/assets/share-links-r6UxtApE.js","/assets/shared-document-BjQysYJQ.js","/assets/sheet-core-BiWok4y-.js","/assets/sheet-formula-eval-BA0PT_nZ.js","/assets/sheet-formula-parser-BnFlieRc.js","/assets/sheet-import-actions-SkSsOBEF.js","/assets/sheet-view-Do9llQta.js","/assets/shortcuts-help-dialog-Br2712Ct.js","/assets/side-panel-layout-DXS2j_q9.js","/assets/site-header-Bb3NfuGp.js","/assets/sizeCapture-INFHLROL-JulbaCH9.js","/assets/skeleton-Cp9NWbLl.js","/assets/slider-2367ImXI.js","/assets/slides-detail-BTk6WYh5.js","/assets/slides-editor-engine-BlwN1t57.js","/assets/slides-image-input-DmucXg-9.js","/assets/slides-view-DtQWXK06.js","/assets/stateDiagram-D77RDMKH-BBYP9iQN.js","/assets/stateDiagram-v2-MP3YSRHH-CxXt4hGP.js","/assets/string-BLpNNkgh.js","/assets/swimlanes-42K2YHIH-C4JHqUAA.js","/assets/swimlanesDiagram-VR7AAH4N-BV7YZtb9.js","/assets/switch-DudrUD72.js","/assets/table-grid-picker-CTne1z2N.js","/assets/table-iDl9k6Am.js","/assets/tabs-BqSJlt95.js","/assets/template-category-items-CWV4A6vR.js","/assets/template-gallery-qXHTRnBM.js","/assets/template-landing-BkRZTgM5.js","/assets/template-review-queue-Csr2Vsey.js","/assets/templates-DnMpvstC.js","/assets/text-edit-section-B8raTXzc.js","/assets/textarea-79h36r2b.js","/assets/theme-panel-Dbgc_Iqy.js","/assets/theme-toggle-DSYLOvyY.js","/assets/time-BW-392ne.js","/assets/timeline-definition-24CTP7MA-B4qSEKpg.js","/assets/toggle-DZMKXDo0.js","/assets/toolbar-sj3nfYPy.js","/assets/trash-page-Bu5MfmRF.js","/assets/upload-queue-CIC9tySB.js","/assets/use-chat-CiUbDB6D.js","/assets/use-chat-stream-C1kS5cu9.js","/assets/use-coarse-pointer-BeZSi7dC.js","/assets/use-mobile-sheet-gestures-CUN656-j.js","/assets/use-object-layer-CNHzEE9h.js","/assets/use-presence-updater-ip5WKKTR.js","/assets/use-revision-history-BvzKdw_e.js","/assets/use-right-panels-C7Zyh2tf.js","/assets/use-send-to-chat-DnlQFmMe.js","/assets/use-workspace-bots-DzmoBa9u.js","/assets/use-workspace-members-CJyWtR0j.js","/assets/use-workspace-nav-items-DLp-URRz.js","/assets/vendor-app-BvZTr-pA.js","/assets/vendor-react-C7W141vO.js","/assets/vendor-ui-Dqa0Z4NB.js","/assets/vendor-ui-history-CXtjjKDr.js","/assets/vendor-yorkie-BklHLZha.js","/assets/vennDiagram-4TSXK5OY-B_5m_w2L.js","/assets/views-trend-chart-BLvxoO17.js","/assets/waffle-logo-Nlfl1kCG.js","/assets/wardleyDiagram-VM6X3IG4-D8JjIRjy.js","/assets/wb-button-B9w95vaM.js","/assets/webhook-copy-BTF-aCsB.js","/assets/webhook-detail-page-CIZHCrYB.js","/assets/webhooks-section-TvZWT5w-.js","/assets/workspace-analytics-CqpIZql3.js","/assets/workspace-documents-CmM2K_yK.js","/assets/workspace-settings-P6brCOln.js","/assets/workspace-templates-qAKZbl7F.js","/assets/xychartDiagram-S5SC5T6Z-YVc6SGMg.js","/assets/yield-DoyPqK5A.js","/assets/yorkie-array-remove-7fnMPkfP.js","/assets/yorkie-board-store-16nhrvoF.js","/assets/yorkie-doc-store-D1x3BpHi.js","/assets/yorkie-plain-C7kaqBB2.js","/assets/yorkie-slides-store-BP5kUfM-.js","/assets/zoom-controller-BdhfbKMm.js"]};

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
