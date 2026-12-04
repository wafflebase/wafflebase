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
const MANIFEST = {"version":"618e46ea200fe98e","base":"/","precache":["/assets/PrivateRoute-DGxrmWDB.js","/assets/chat-B9QOTTfD.js","/assets/chat-cache-M2kz6HZp.js","/assets/index-GOMO1XnC.css","/assets/index-up-U1mW5.js","/assets/page-title-bnAFZUaK.js","/assets/use-chat-badge-BBijbXHm.js","/assets/use-chat-stream-BodPyaou.js","/assets/vendor-app-ZUgKtXe4.js","/assets/vendor-react-mBXy0zzs.js","/assets/vendor-ui-DryKBp9L.js","/assets/vendor-yorkie-DpFuDPDx.js"],"assets":["/assets/AuthorAvatar-DmyspTig.js","/assets/CommentSidePanel-Bo-xBQTA.js","/assets/CommentThreadCard-CtRegR7C.js","/assets/IconArrowDown-CeQoG4rh.js","/assets/IconArrowUp-2FugyL27.js","/assets/IconBorderAll-DbyljSt_.js","/assets/IconBrush-DaNlhC1t.js","/assets/IconChevronDown-DclN0PD4.js","/assets/IconChevronRight-DZeCv2He.js","/assets/IconChevronUp-GbZi_ZHU.js","/assets/IconCopy-DZIhfd8o.js","/assets/IconCut-BFNcgqoU.js","/assets/IconDotsVertical-GMXnlRnl.js","/assets/IconDownload-DHrfV_f5.js","/assets/IconEye-3ISL_v-v.js","/assets/IconEyeOff-CGiF5yQm.js","/assets/IconFileTypePdf-CxsMUS67.js","/assets/IconHash-DpLO1F5Z.js","/assets/IconLink-MQCjU_tF.js","/assets/IconList-BZczdmsq.js","/assets/IconListCheck-Cl-0uBDz.js","/assets/IconLoader2-umneXi5y.js","/assets/IconLock-CtpWaHZV.js","/assets/IconLogout-Bc4KlgqY.js","/assets/IconMessagePlus-BDUfiSLh.js","/assets/IconPencil-BxvonP3n.js","/assets/IconPlayerPlay-BTpyPycv.js","/assets/IconPlus-CcTVt8Bu.js","/assets/IconRowInsertTop-DbzpImWu.js","/assets/IconTable-BPmRnwlz.js","/assets/IconTrash-DV7vbfvL.js","/assets/IconUser-CuG6evHN.js","/assets/IconX-CUIdfdlG.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-nIdvDsfG.js","/assets/PrivateRoute-DGxrmWDB.js","/assets/abnfDiagram-VCTEODGH-CXz8BuRJ.js","/assets/alert-dialog-jkCM7T4V.js","/assets/analytics-IvlHt1zC.js","/assets/apply-imported-content-Qy7vaAct.js","/assets/arc-dDvRUuWx.js","/assets/architectureDiagram-5GKGNRK7-B_ADahq4.js","/assets/avatar-CHu_VPPG.js","/assets/avatar-stack-XEuKKzMn.js","/assets/badge-Drjr_c0O.js","/assets/band-C8JO_oJf.js","/assets/band-numerics-CrVcgaWM.js","/assets/bar-chart-renderer-Dut8XeU1.js","/assets/blockDiagram-I7D4REHJ-DrdtC3Of.js","/assets/board-detail-CVGKfeM8.js","/assets/board-document-BPnCpk1q.js","/assets/board-export-BLpzNBRm.js","/assets/board-follow-bridge-BfaiQ1W2.js","/assets/board-view-CFul1-98.js","/assets/c4Diagram-7LVT6UL2-D1DT3m8n.js","/assets/channel-C2wKCMkk.js","/assets/chart-CL20KyvO.js","/assets/chart-editor-panel-B34vquRX.js","/assets/chart-object-layer-kZgcXoA9.js","/assets/chat-B9QOTTfD.js","/assets/chat-anchor-DXjyoIY4.js","/assets/chat-cache-M2kz6HZp.js","/assets/chat-page-BrfmOyJb.js","/assets/chat-panel-CkBU75YW.js","/assets/chat-panel-context-CkwB91W8.js","/assets/chat-panel-slot-DBoSA6NM.js","/assets/checkbox-BgbmiT48.js","/assets/chunk-2Q5K7J3B-BAUVnclZ.js","/assets/chunk-5VM5RSS4-8bZEqndh.js","/assets/chunk-F27PBJKO-D9QD5qjL.js","/assets/chunk-IMKFNOWR-DpeDjvl3.js","/assets/chunk-JWPE2WC7-CPrwnwsq.js","/assets/chunk-POPQ4Y6H-vfTZvkeY.js","/assets/chunk-SVP7TREG-T4jrXUvt.js","/assets/chunk-TICWLB2K-CuRIRuHT.js","/assets/chunk-XXDRQBXY-ClOVnRgG.js","/assets/classDiagram-ZZMXUADV-B2f9qqoD.js","/assets/classDiagram-v2-VYDZK3BY-BCyReElr.js","/assets/code-language-packs-Cxh05jyB.js","/assets/color-swatch-button-CJ3WTkD7.js","/assets/conditional-format-panel-Dhw_CnP1.js","/assets/context-menu-5vSnpBZw.js","/assets/cose-bilkent-JH36ORCC-D6UgsuxH.js","/assets/createReactComponent-HhCFkLiy.js","/assets/cynefin-OW5HDTMX-Cj6VbXV7.js","/assets/cynefinDiagram-5FMLGOSQ-DnCbBCVy.js","/assets/cytoscape.esm-DNWELjsA.js","/assets/dagre-GXQ25YYZ-JyqYf24E.js","/assets/data-validation-panel-BHdQy0Oi.js","/assets/datasource-dialog-2sclhuQf.js","/assets/datasource-selector-DifFoij5.js","/assets/datasource-view-DVQHqvI6.js","/assets/datasources-B4kA5fcM.js","/assets/date-cell-BLq7Yl-S.js","/assets/date-format-preference-BBjxa0c-.js","/assets/default-light-BiYq_3uJ.js","/assets/defaultLocale-VYL60O5A.js","/assets/diagram-S7CK7UJ4-Oo22n4k5.js","/assets/diagram-UQ7AKVKN-D816aGuf.js","/assets/diagram-VSXAHHWV-CQEDw7Em.js","/assets/diagram-VX7I27RA-Boon_F-V.js","/assets/diagram-Z3DM3KII-CoEbdGEO.js","/assets/docs-detail-CMQSWqwf.js","/assets/docs-formatting-toolbar-pFF0OA0G.js","/assets/document-analytics-BqCkAd_X.js","/assets/document-detail-DAlqf0zf.js","/assets/document-link-4JGG2W96.js","/assets/document-list-DO1HJdvO.js","/assets/document-list-utils-F-ooqy9I.js","/assets/document-type-meta-2GnvOv5d.js","/assets/documents-B7mBlP1a.js","/assets/docx-actions-EvrYbfsz.js","/assets/download-file-DV3-Yuk8.js","/assets/dropdown-menu-lwH1Z6VJ.js","/assets/ebnfDiagram-PWID7BFC-063wXl0s.js","/assets/emoji-picker-BpmIOKRZ.js","/assets/en_US-Dzw7FEKu.js","/assets/en_US-ukuX07W0.js","/assets/erDiagram-RLTQ6QDP-Csm2vf8S.js","/assets/export-utils-DTpUX164.js","/assets/file-detail-rzKJqHkE.js","/assets/file-meta-Cjg_S0rF.js","/assets/fit-to-content-DefF4b1V.js","/assets/flowDiagram-HODETNUW-z_BfzL3-.js","/assets/folders-D4N1nwJ0.js","/assets/font-catalog.full-CdPAPyY9.js","/assets/font-files.data-B65Linad.js","/assets/font-size-picker-BalrI8GL.js","/assets/footer-BNar9md_.js","/assets/ganttDiagram-EL5Y4UJY-DhreR2y2.js","/assets/generic-file-view-BT9eg9jG.js","/assets/gitGraphDiagram-WWUBYQGX-BIOiYoNV.js","/assets/group-channels-DLVQjB_l.js","/assets/history-panel-DIbmLoru.js","/assets/image-cache-vPPWBOHm.js","/assets/image-object-layer-BIRkvq4R.js","/assets/image-upload-C8mgWFjC.js","/assets/index--FphP434.js","/assets/index-B-HSvzBR.js","/assets/index-BbsNb7sY.js","/assets/index-CuBQB4me.js","/assets/index-GOMO1XnC.css","/assets/index-up-U1mW5.js","/assets/infoDiagram-27XIBGKW-B-DO1faq.js","/assets/init-Ci81MKL9.js","/assets/input-BmeRc407.js","/assets/invite-accept-RjDp3cQi.js","/assets/ishikawaDiagram-5VMMS53U-xolcv0NR.js","/assets/journeyDiagram-3NMN7TZE-DNrdObjL.js","/assets/kanban-definition-UXKFOSKX-CgQYJ3Hc.js","/assets/katex-wiD0lAuA.js","/assets/label-BS9bAwCW.js","/assets/lakehouse-feature-u_qxIrFi.js","/assets/last-section-Du-MLOSM.js","/assets/layout-Do_BLdJ8.js","/assets/layout-DrcXucUj.js","/assets/linear-DA3YZlb4.js","/assets/load-error-state-BBTAyLFk.js","/assets/marketing-page-DQaNS0o5.js","/assets/master-CjHbornm.js","/assets/memory-DOGI5qpo.js","/assets/mermaid.core-BYHSv4ge.js","/assets/migrate-CVENZzyk.js","/assets/mindmap-definition-YA3MSWOX-Berk8K1w.js","/assets/mobile-slides-view-D18oSrxM.js","/assets/moderation-B8bijEPv.js","/assets/notes-detail-P3lAyxYF.js","/assets/notes-editor-engine-DNYfDyoW.js","/assets/notes-toolbar-w95mBlJw.js","/assets/notes-view-B_P1NK7w.js","/assets/ordinal-Yaijqvj4.js","/assets/page-CIqCIH2i.js","/assets/page-CW2hNIGe.js","/assets/page-D1vw28BG.js","/assets/page-DUD-vh6E.js","/assets/page-nz8THm23.js","/assets/page-title-bnAFZUaK.js","/assets/page-wYZKkt7o.js","/assets/pdf-CUo_neIc.js","/assets/pdf-CXLS6oPg.js","/assets/pdf-actions-CnCd4qAx.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-JWeAQIzL.js","/assets/pieDiagram-E7YTZNPT-Ds6NWsAV.js","/assets/pivot-editor-panel-D1f2zWtQ.js","/assets/platform-CC3B5cCx.js","/assets/popover-CGqP6ksi.js","/assets/pptx-actions-gOEgYnpz.js","/assets/preview-surface-43f9pRSB.js","/assets/public-templates-Dg6nKlnN.js","/assets/purify.es-DuqCneSW.js","/assets/quadrantDiagram-AXDQQJYC-DXHh_Uza.js","/assets/radio-group-DbhDfPO8.js","/assets/railroadDiagram-O6MQD6OU-D68L73kK.js","/assets/report-queue-DbxlKa22.js","/assets/requirementDiagram-BXWQKSXE-CGN0OKkf.js","/assets/revision-preview-BFrCVtKR.js","/assets/ruler-backdrop-CJQ4AN8J.js","/assets/sankeyDiagram-P5KCCOFB-R53iFHw4.js","/assets/scroll-behavior-BbYD3NfU.js","/assets/section-CcWgWfj5.js","/assets/section-head-H6RKGvzt.js","/assets/select-DxveWqHg.js","/assets/send-to-chat-CAvxc0x9.js","/assets/send-to-chat-items-ZhSSSBj4.js","/assets/separator-DTHdPX2W.js","/assets/sequenceDiagram-WJ2MYXX4-DYRPYJe4.js","/assets/shape-DskenKVl.js","/assets/share-links-CpzqL3Sc.js","/assets/shared-document-B81rxLEE.js","/assets/sheet-core-Bo7qnEvN.js","/assets/sheet-formula-eval-DRiJPv9_.js","/assets/sheet-formula-parser-BQ6eocok.js","/assets/sheet-import-actions-BgulRBLe.js","/assets/sheet-view-CG4OlB0I.js","/assets/shortcuts-help-dialog-DC9oRzwV.js","/assets/side-panel-layout-DaHxIs8P.js","/assets/site-header-B9zze5Y4.js","/assets/site-pages-CtWs3CZl.js","/assets/sizeCapture-INFHLROL-1AiBaOV4.js","/assets/skeleton-C9u3Papj.js","/assets/slider-BXUMvphA.js","/assets/slides-detail-DV6mcArQ.js","/assets/slides-editor-engine-CVyMjKjG.js","/assets/slides-image-input-DUlLyH1O.js","/assets/slides-view-Ch5t_-EL.js","/assets/stateDiagram-D77RDMKH-BxIU_a7s.js","/assets/stateDiagram-v2-MP3YSRHH-C8z3YNuc.js","/assets/string-8sYi7Riw.js","/assets/swimlanes-42K2YHIH-Dyqg9Ycu.js","/assets/swimlanesDiagram-VR7AAH4N-DdSRCcrw.js","/assets/switch-Oe4TUgcn.js","/assets/table-CK5Qxdxn.js","/assets/table-grid-picker-Bl32hylx.js","/assets/tabs-DcxfnHip.js","/assets/template-category-items-BMAIKubA.js","/assets/template-gallery-CAZNcPO6.js","/assets/template-landing-Cqadv2OH.js","/assets/template-review-queue-D4HBSTMl.js","/assets/templates-Dv51OAUV.js","/assets/text-edit-section-C_weTTK1.js","/assets/textarea-OuW6ul_j.js","/assets/theme-panel-AQ9O1bdm.js","/assets/thread-view-54CTECVX.js","/assets/time-7OFN29-b.js","/assets/timeline-definition-24CTP7MA-BVeIqoCw.js","/assets/toggle-CB6K_43Z.js","/assets/toolbar-7ASuOWZe.js","/assets/trash-page-BCb5AcbV.js","/assets/unread-dot-D3ZaHV_D.js","/assets/upload-kind-DmzwMp1o.js","/assets/upload-queue-DGlDOvYR.js","/assets/use-chat-B3hjEhn4.js","/assets/use-chat-badge-BBijbXHm.js","/assets/use-chat-stream-BodPyaou.js","/assets/use-coarse-pointer-2jrNA8Ot.js","/assets/use-discussion-signal-P-t_3ygt.js","/assets/use-mobile-sheet-gestures-fQsy2AGV.js","/assets/use-moderation-DR_vLADa.js","/assets/use-object-layer-Clcm2DZh.js","/assets/use-presence-updater-ouMLbPDH.js","/assets/use-reveal-CVMySdzi.js","/assets/use-revision-history-DV9vbLqj.js","/assets/use-send-to-chat-BX73FHnZ.js","/assets/use-workspace-bots--neQ8PlI.js","/assets/use-workspace-nav-items-peOr_fBY.js","/assets/vendor-app-ZUgKtXe4.js","/assets/vendor-react-mBXy0zzs.js","/assets/vendor-ui-DryKBp9L.js","/assets/vendor-ui-history-B8BxZQxG.js","/assets/vendor-yorkie-DpFuDPDx.js","/assets/vennDiagram-4TSXK5OY-CIWTi9YV.js","/assets/views-trend-chart-CTmeRV-7.js","/assets/waffle-logo-BQS5iSNZ.js","/assets/wardleyDiagram-VM6X3IG4-Kh2aMMqu.js","/assets/wb-button-44Sgm0yy.js","/assets/webhook-copy-Da9RgG6f.js","/assets/webhook-detail-page-KPlTXO_N.js","/assets/webhooks-section-CQ6GnEK7.js","/assets/workspace-analytics-DNqIhyHM.js","/assets/workspace-documents-C5dAHFwc.js","/assets/workspace-home-VeH420F7.js","/assets/workspace-settings-DFZwi9sw.js","/assets/workspace-templates-8uQRzqIB.js","/assets/xychartDiagram-S5SC5T6Z-DyxqYrP8.js","/assets/yield-2CkuDRuU.js","/assets/yorkie-array-remove-zgAGvaxo.js","/assets/yorkie-board-store-RGcKjpTu.js","/assets/yorkie-doc-store-BFqPh2qh.js","/assets/yorkie-plain-CVuogqIZ.js","/assets/yorkie-slides-store-DZmdkWvA.js","/assets/zoom-controller-Br7fTQzH.js"]};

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
