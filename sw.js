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
const MANIFEST = {"version":"4061d31e1c419791","base":"/","precache":["/assets/PrivateRoute-ByWUbiu4.js","/assets/index-CahkOs0Q.js","/assets/index-DEE9O1uy.css","/assets/use-chat-stream-QE1qMqWf.js","/assets/vendor-app-BvZTr-pA.js","/assets/vendor-react-C7W141vO.js","/assets/vendor-ui-Dqa0Z4NB.js","/assets/vendor-yorkie-BklHLZha.js"],"assets":["/assets/AuthorAvatar-ifF9h0Rp.js","/assets/CommentSidePanel-DNQ1myG9.js","/assets/CommentThreadCard-DhzuJBk9.js","/assets/IconArrowDown-BCZYwrNh.js","/assets/IconArrowUp-BlChRt7j.js","/assets/IconBorderAll-BC8BNy4C.js","/assets/IconBrush-DZABlEtD.js","/assets/IconChevronDown-CjVsZfq-.js","/assets/IconChevronRight-Cc4MEycj.js","/assets/IconChevronUp-ChlSIr6T.js","/assets/IconCopy-CirOTqQC.js","/assets/IconCut-BWZvpCs-.js","/assets/IconDownload-CyCP8r_O.js","/assets/IconEye-CalrSgMO.js","/assets/IconEyeOff-DXOW81OY.js","/assets/IconFileTypePdf-Cs98cB3x.js","/assets/IconHash-CiIBofnS.js","/assets/IconLink-DMzCBJOG.js","/assets/IconList-OqIcNR2e.js","/assets/IconListCheck-D0tMnqex.js","/assets/IconLock-mZDKHqXG.js","/assets/IconLogout-MQ5g_Uhn.js","/assets/IconMessagePlus-CUV01rUu.js","/assets/IconPencil-BPgTSI1N.js","/assets/IconPlayerPlay-CCN8ETgj.js","/assets/IconPlus-CSil1F1I.js","/assets/IconRowInsertTop-55OLl4Nl.js","/assets/IconTable-BQSBkApS.js","/assets/IconTrash-Cbp6jl3H.js","/assets/IconUser-DWEkzRrn.js","/assets/IconX-Bnc9A5fY.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-X4fw_NaK.js","/assets/PrivateRoute-ByWUbiu4.js","/assets/abnfDiagram-VCTEODGH-DhwJWxuv.js","/assets/alert-dialog-B1UsDLkn.js","/assets/analytics-fvyn0nUV.js","/assets/apply-imported-content-bqQL4FU-.js","/assets/arc-De05bjca.js","/assets/architectureDiagram-5GKGNRK7-nIVy2uFy.js","/assets/avatar-Cfv6dAqK.js","/assets/avatar-stack-J6XVKx7O.js","/assets/badge-DShk6Z76.js","/assets/band-CY3kljYB.js","/assets/band-numerics-UgqFgJzD.js","/assets/bar-chart-renderer-ZcMaymjs.js","/assets/blockDiagram-I7D4REHJ-1veWY1Rq.js","/assets/board-detail-DmP81ItS.js","/assets/board-document-CUcPpfjR.js","/assets/board-export-BA98qJQz.js","/assets/board-follow-bridge-Cgit1ypP.js","/assets/board-view-M4vX_SE7.js","/assets/c4Diagram-7LVT6UL2-DWdp5PdI.js","/assets/channel-CXKgoFoi.js","/assets/chart-SfuHqT3k.js","/assets/chart-editor-panel-BvcGxAkd.js","/assets/chart-object-layer-DWDM7NDB.js","/assets/chat-anchor-Cg5WtCO2.js","/assets/chat-page-CLPZcfMO.js","/assets/chat-panel-context-Cc0-U9F6.js","/assets/chat-panel-eF4KWjja.js","/assets/chat-panel-slot-Dpgg6cKH.js","/assets/checkbox-D-RKT-9y.js","/assets/chunk-2Q5K7J3B-BB9SELsz.js","/assets/chunk-5VM5RSS4-Bhx6srhD.js","/assets/chunk-F27PBJKO-BmBdUuVm.js","/assets/chunk-IMKFNOWR-DZI50c7S.js","/assets/chunk-JWPE2WC7-ByfpY3_z.js","/assets/chunk-POPQ4Y6H-DYn2tqCP.js","/assets/chunk-SVP7TREG-bcwQC2po.js","/assets/chunk-TICWLB2K-BtLq49Xp.js","/assets/chunk-XXDRQBXY-BRxnEyzv.js","/assets/classDiagram-ZZMXUADV-BV7ZmSbn.js","/assets/classDiagram-v2-VYDZK3BY-Dsj4hfiS.js","/assets/code-language-packs-o87aDvlC.js","/assets/color-swatch-button-BAp7eKx9.js","/assets/conditional-format-panel-Der5Us8B.js","/assets/cose-bilkent-JH36ORCC-CknYyqao.js","/assets/createReactComponent-Cn4En0Xm.js","/assets/cynefin-OW5HDTMX-CNBf_0cv.js","/assets/cynefinDiagram-5FMLGOSQ-CrqHkgEj.js","/assets/cytoscape.esm-C67lDsI5.js","/assets/dagre-GXQ25YYZ-UYuTyV9l.js","/assets/data-validation-panel-Cs7bO8h9.js","/assets/datasource-dialog-LF557jHY.js","/assets/datasource-selector-DUtdErjU.js","/assets/datasource-view-CCA9golg.js","/assets/datasources-ByaFe6lI.js","/assets/date-cell-Cxc9Fbag.js","/assets/date-format-preference-CASOE73s.js","/assets/default-light-BQR35o0Y.js","/assets/defaultLocale-Cy__Hfzm.js","/assets/diagram-S7CK7UJ4-DMQkAN-l.js","/assets/diagram-UQ7AKVKN-Q-7UAZ_T.js","/assets/diagram-VSXAHHWV-DKsECSZu.js","/assets/diagram-VX7I27RA-CGQJT4IQ.js","/assets/diagram-Z3DM3KII-Bs3-diLu.js","/assets/docs-detail-CDfnCU0l.js","/assets/docs-formatting-toolbar-DY16_Bx5.js","/assets/document-analytics-P0nDPKRb.js","/assets/document-detail-CPW82dkZ.js","/assets/document-link-go-hyBcZ.js","/assets/document-list-BoUXOT9K.js","/assets/document-list-utils-CJ87k8lk.js","/assets/document-type-meta-Cz3vpiXT.js","/assets/documents-B7_Jcxad.js","/assets/docx-actions-BwXorHg2.js","/assets/download-file-ClmZ_xqJ.js","/assets/draft-store-oSaQElSq.js","/assets/dropdown-menu-BHPA8jl6.js","/assets/ebnfDiagram-PWID7BFC-DZwIILvw.js","/assets/en_US-5Xs3lbpF.js","/assets/en_US-CdXMl3pN.js","/assets/erDiagram-RLTQ6QDP-CDysYjQO.js","/assets/export-utils-DOI4YzjK.js","/assets/file-detail-DZVWmX9z.js","/assets/file-meta-B31GMRHQ.js","/assets/fit-to-content-yANsO-1d.js","/assets/flowDiagram-HODETNUW-DAsy5I3N.js","/assets/folders-__XKmqDh.js","/assets/font-catalog.full-B8ZhFDah.js","/assets/font-files.data-CJBWso22.js","/assets/font-size-picker-C8TlnOLx.js","/assets/footer-CULUasBg.js","/assets/ganttDiagram-EL5Y4UJY-bFWVQ21r.js","/assets/generic-file-view-DUbYr_8M.js","/assets/gitGraphDiagram-WWUBYQGX-BhDQeIt2.js","/assets/group-channels-DRl11csh.js","/assets/history-panel-BsNyIrKo.js","/assets/image-cache-BiG3S41o.js","/assets/image-object-layer-CHf92Yag.js","/assets/image-upload-mdas9nP_.js","/assets/index-BSiUy6Qo.js","/assets/index-BZMh-zIT.js","/assets/index-CahkOs0Q.js","/assets/index-CerI5DFY.js","/assets/index-DEE9O1uy.css","/assets/index-iZMs_4yQ.js","/assets/infoDiagram-27XIBGKW-B33LoIyT.js","/assets/init-CRNmhS_2.js","/assets/input-g-DhZmCd.js","/assets/invite-accept-CmTmfevT.js","/assets/ishikawaDiagram-5VMMS53U-CMcSYBEI.js","/assets/journeyDiagram-3NMN7TZE-7-e9JBi6.js","/assets/kanban-definition-UXKFOSKX-3RYtlsEI.js","/assets/katex-DaD7T3kz.js","/assets/label-BFqhxRPY.js","/assets/lakehouse-feature-B8iHsvHT.js","/assets/layout-AP93QHxK.js","/assets/layout-ClL3bDbE.js","/assets/linear-Kb64WmOA.js","/assets/load-error-state-Cd0gWSJd.js","/assets/marketing-page-DctNtGYH.js","/assets/master-CXWF4xhT.js","/assets/memory-h-ODt2KZ.js","/assets/mentions-B3tfJW7_.js","/assets/mermaid.core-DHkC__jZ.js","/assets/migrate-Cwrzcc8D.js","/assets/mindmap-definition-YA3MSWOX-BYlxTu11.js","/assets/mobile-slides-view-BrD7p1i8.js","/assets/notes-detail-p2IGOzbi.js","/assets/notes-editor-engine-DQruevIw.js","/assets/notes-toolbar-ZIQpQkZ0.js","/assets/notes-view-BxIkjKUN.js","/assets/ordinal-0JGRee0U.js","/assets/page-B8x2pW6A.js","/assets/page-BaFV3lZd.js","/assets/page-BiZZC1Gi.js","/assets/page-CKXeLbzM.js","/assets/page-DjBzgNcb.js","/assets/page-Dmb9l8mB.js","/assets/pdf-BGo4dKZW.js","/assets/pdf-CrI5YuzP.js","/assets/pdf-actions-ZPkXI_Ig.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-v0kBQ6tX.js","/assets/pieDiagram-E7YTZNPT-lFqGYN_N.js","/assets/pivot-editor-panel-D02TdwIH.js","/assets/platform-BFPfQV1J.js","/assets/popover-D9J2avBP.js","/assets/pptx-actions-Bk417JCJ.js","/assets/preview-surface-C9dsjeqH.js","/assets/public-templates-lrDO7kLR.js","/assets/purify.es-ByJOhQsB.js","/assets/quadrantDiagram-AXDQQJYC-DmBUAwce.js","/assets/radio-group-CjTfw_1c.js","/assets/railroadDiagram-O6MQD6OU-BF7U5HXd.js","/assets/requirementDiagram-BXWQKSXE-COZVeQOS.js","/assets/revision-preview-CeWwPkUN.js","/assets/ruler-backdrop-CKxzhBEK.js","/assets/sankeyDiagram-P5KCCOFB-1-x5282g.js","/assets/scroll-behavior-D1Htb1MI.js","/assets/section-BrV50LGn.js","/assets/section-head-BZsg8UZ4.js","/assets/select-u79imhLi.js","/assets/send-to-chat-Sxl_lGcU.js","/assets/send-to-chat-items-BP-x9Q9N.js","/assets/separator-CgpPfvCp.js","/assets/sequenceDiagram-WJ2MYXX4-S0jntUOy.js","/assets/shape-DayQDfEN.js","/assets/share-links-D2RGlDdo.js","/assets/shared-document-FV10XGTE.js","/assets/sheet-core-BiWok4y-.js","/assets/sheet-formula-eval-BA0PT_nZ.js","/assets/sheet-formula-parser-BnFlieRc.js","/assets/sheet-import-actions-BMvW7nwp.js","/assets/sheet-view-ChH8_Rdu.js","/assets/shortcuts-help-dialog-D8Cju58c.js","/assets/side-panel-layout-DXS2j_q9.js","/assets/site-header-CHG02SYB.js","/assets/sizeCapture-INFHLROL-JulbaCH9.js","/assets/skeleton-p4hrty0i.js","/assets/slider-DvokQduq.js","/assets/slides-detail-DFiMuc2t.js","/assets/slides-editor-engine-BlwN1t57.js","/assets/slides-image-input-D5ttuWwP.js","/assets/slides-view-Df_yku7Q.js","/assets/stateDiagram-D77RDMKH-BBYP9iQN.js","/assets/stateDiagram-v2-MP3YSRHH-CxXt4hGP.js","/assets/string-BLpNNkgh.js","/assets/swimlanes-42K2YHIH-C4JHqUAA.js","/assets/swimlanesDiagram-VR7AAH4N-BV7YZtb9.js","/assets/switch-BFB6Mcn_.js","/assets/table-DmWhUeGH.js","/assets/table-grid-picker-CTne1z2N.js","/assets/tabs-Sh1AjIhV.js","/assets/template-category-items-CAA-0h2s.js","/assets/template-gallery-CZ0Lwg3v.js","/assets/template-landing-YjzsPVz7.js","/assets/template-review-queue-N5x2joH4.js","/assets/templates-DwZ49d3T.js","/assets/text-edit-section-B9WTYRxS.js","/assets/textarea-nEHHYc-V.js","/assets/theme-panel-BtvXeMn8.js","/assets/theme-toggle-DKbXUE42.js","/assets/time-BW-392ne.js","/assets/timeline-definition-24CTP7MA-B4qSEKpg.js","/assets/toggle-DhNTiDHT.js","/assets/toolbar-C_Rvndny.js","/assets/trash-page-CEbRBkT-.js","/assets/upload-queue-CtOcWqGh.js","/assets/use-chat-stream-QE1qMqWf.js","/assets/use-chat-vq61wvvB.js","/assets/use-coarse-pointer-BeZSi7dC.js","/assets/use-mobile-sheet-gestures-BYcXjxAP.js","/assets/use-object-layer-CNHzEE9h.js","/assets/use-presence-updater-Befw09Iq.js","/assets/use-revision-history-9Ztq5qyj.js","/assets/use-right-panels-C7Zyh2tf.js","/assets/use-send-to-chat-C0paJtQN.js","/assets/use-workspace-bots-DCN1yZ-w.js","/assets/use-workspace-members-CtGg7n2_.js","/assets/use-workspace-nav-items-BTBlG2wg.js","/assets/vendor-app-BvZTr-pA.js","/assets/vendor-react-C7W141vO.js","/assets/vendor-ui-Dqa0Z4NB.js","/assets/vendor-ui-history-CXtjjKDr.js","/assets/vendor-yorkie-BklHLZha.js","/assets/vennDiagram-4TSXK5OY-B_5m_w2L.js","/assets/views-trend-chart-LbhclFDZ.js","/assets/waffle-logo-Nlfl1kCG.js","/assets/wardleyDiagram-VM6X3IG4-D8JjIRjy.js","/assets/wb-button-iTEcKW6p.js","/assets/webhook-copy-BTF-aCsB.js","/assets/webhook-detail-page-DABoHHzZ.js","/assets/webhooks-section-pcBlJsag.js","/assets/workspace-analytics-BdX4H3_8.js","/assets/workspace-documents-BJNXAzM3.js","/assets/workspace-settings-CeFxFrZP.js","/assets/workspace-templates-CEHCMHFH.js","/assets/xychartDiagram-S5SC5T6Z-YVc6SGMg.js","/assets/yield-DoyPqK5A.js","/assets/yorkie-array-remove-7fnMPkfP.js","/assets/yorkie-board-store-16nhrvoF.js","/assets/yorkie-doc-store-D1x3BpHi.js","/assets/yorkie-plain-C7kaqBB2.js","/assets/yorkie-slides-store-BP5kUfM-.js","/assets/zoom-controller-BdhfbKMm.js"]};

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
