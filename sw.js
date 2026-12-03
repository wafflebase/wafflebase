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
const MANIFEST = {"version":"4d2f8997b89b0c10","base":"/","precache":["/assets/PrivateRoute-Cy9zpn73.js","/assets/index-CNlQcO9M.js","/assets/index-Dn2kRR71.css","/assets/use-chat-stream-YS3JKiOR.js","/assets/vendor-app-BnaXw0al.js","/assets/vendor-react-C7W141vO.js","/assets/vendor-ui-CfhhSitd.js","/assets/vendor-yorkie-BklHLZha.js"],"assets":["/assets/AuthorAvatar-WOmy6B_w.js","/assets/CommentSidePanel-_mL5L9-4.js","/assets/CommentThreadCard-CyOF-VHv.js","/assets/IconArrowDown-BCZYwrNh.js","/assets/IconArrowUp-BlChRt7j.js","/assets/IconBorderAll-BC8BNy4C.js","/assets/IconBrush-DZABlEtD.js","/assets/IconChevronDown-CjVsZfq-.js","/assets/IconChevronRight-Cc4MEycj.js","/assets/IconChevronUp-ChlSIr6T.js","/assets/IconCopy-CirOTqQC.js","/assets/IconCut-BWZvpCs-.js","/assets/IconDownload-CyCP8r_O.js","/assets/IconEye-CalrSgMO.js","/assets/IconEyeOff-DXOW81OY.js","/assets/IconFileTypePdf-Cs98cB3x.js","/assets/IconHash-CiIBofnS.js","/assets/IconLink-DMzCBJOG.js","/assets/IconList-OqIcNR2e.js","/assets/IconListCheck-D0tMnqex.js","/assets/IconLock-mZDKHqXG.js","/assets/IconLogout-MQ5g_Uhn.js","/assets/IconMessagePlus-CUV01rUu.js","/assets/IconPencil-BPgTSI1N.js","/assets/IconPlayerPlay-CCN8ETgj.js","/assets/IconPlus-CSil1F1I.js","/assets/IconRowInsertTop-55OLl4Nl.js","/assets/IconTable-BQSBkApS.js","/assets/IconTrash-Cbp6jl3H.js","/assets/IconUser-DWEkzRrn.js","/assets/IconX-Bnc9A5fY.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-CpR8oe74.js","/assets/PrivateRoute-Cy9zpn73.js","/assets/abnfDiagram-VCTEODGH-CvN_G5Ux.js","/assets/alert-dialog-DKMfe0ns.js","/assets/analytics-CZlXffpn.js","/assets/apply-imported-content-BTBYJCaK.js","/assets/arc-FklmnsmI.js","/assets/architectureDiagram-5GKGNRK7-CTar4yHr.js","/assets/avatar-DoIuSrTY.js","/assets/avatar-stack-KMiMcXNr.js","/assets/badge-BZfdY97R.js","/assets/band-CRZErVK0.js","/assets/band-numerics-WpngBp46.js","/assets/bar-chart-renderer-h66nrHjL.js","/assets/blockDiagram-I7D4REHJ-DK3Ap-S_.js","/assets/board-detail-PR9BY_vP.js","/assets/board-document-CUcPpfjR.js","/assets/board-export-DxCpRQCl.js","/assets/board-follow-bridge-Cgit1ypP.js","/assets/board-view-C8FrwP8V.js","/assets/c4Diagram-7LVT6UL2-D4oMiZCN.js","/assets/channel-Cv5SwjC0.js","/assets/chart-CyW2QHRz.js","/assets/chart-editor-panel-wwb8McPN.js","/assets/chart-object-layer-BfyUpNAT.js","/assets/chat-anchor-BeCaZ-2j.js","/assets/chat-page-0jjHLV8h.js","/assets/chat-panel-BjIYngmj.js","/assets/chat-panel-context-BpOA9DEC.js","/assets/chat-panel-slot-M-Bs3fQ1.js","/assets/checkbox-DvnhEZTl.js","/assets/chunk-2Q5K7J3B-BjNQVFW7.js","/assets/chunk-5VM5RSS4-CSZ0eKIw.js","/assets/chunk-F27PBJKO-DxIdG8Uf.js","/assets/chunk-IMKFNOWR-BUOuE83n.js","/assets/chunk-JWPE2WC7-C_FUwHoQ.js","/assets/chunk-POPQ4Y6H-CyTsR7we.js","/assets/chunk-SVP7TREG-DD801wEi.js","/assets/chunk-TICWLB2K-B-7vF7US.js","/assets/chunk-XXDRQBXY-BBtApwUg.js","/assets/classDiagram-ZZMXUADV-BNnHpqdZ.js","/assets/classDiagram-v2-VYDZK3BY-_Jtf_yCV.js","/assets/code-language-packs-CLwG9IYP.js","/assets/color-swatch-button-BJHvK3Pp.js","/assets/conditional-format-panel-BW8Np8k4.js","/assets/cose-bilkent-JH36ORCC-DsfuumeU.js","/assets/createReactComponent-Cn4En0Xm.js","/assets/cynefin-OW5HDTMX-BJoWCdjd.js","/assets/cynefinDiagram-5FMLGOSQ-vfUoLzoM.js","/assets/cytoscape.esm-C67lDsI5.js","/assets/dagre-GXQ25YYZ-D0M7RXPC.js","/assets/data-validation-panel-CP95VxLy.js","/assets/datasource-dialog-CY7zInPZ.js","/assets/datasource-selector-Dy2a4s6N.js","/assets/datasource-view-BXXEtFQl.js","/assets/datasources-DE6gipKY.js","/assets/date-cell-C3WzNJdO.js","/assets/date-format-preference-CASOE73s.js","/assets/default-light-BQR35o0Y.js","/assets/defaultLocale-Cy__Hfzm.js","/assets/diagram-S7CK7UJ4-2bOzM-9X.js","/assets/diagram-UQ7AKVKN-7ELELiqL.js","/assets/diagram-VSXAHHWV-CcLirEYR.js","/assets/diagram-VX7I27RA-CJlIqzw8.js","/assets/diagram-Z3DM3KII-B9x7-CL4.js","/assets/docs-detail-Cuaxctpe.js","/assets/docs-formatting-toolbar-DxFwvD6H.js","/assets/document-analytics-ChItbM9H.js","/assets/document-detail-BOMNDrDP.js","/assets/document-link-C0XezLgy.js","/assets/document-list-BEZwLj7N.js","/assets/document-list-utils-dxCbZR_w.js","/assets/document-type-meta-BAW9qMRm.js","/assets/documents-kw0ai0Jz.js","/assets/docx-actions-PWW8Gfdw.js","/assets/download-file-BWPrGUJM.js","/assets/draft-store-oSaQElSq.js","/assets/dropdown-menu-4TKbJSfN.js","/assets/ebnfDiagram-PWID7BFC-D3gGp4Tz.js","/assets/emoji-picker-DDAJSm8C.js","/assets/en_US-5Xs3lbpF.js","/assets/en_US-CdXMl3pN.js","/assets/erDiagram-RLTQ6QDP-BSleZanm.js","/assets/export-utils-DQfl3Prw.js","/assets/file-detail-wnxlqx-P.js","/assets/file-meta-CR6B66h-.js","/assets/fit-to-content-CaSvQlb_.js","/assets/flowDiagram-HODETNUW-BXrbY2UF.js","/assets/folders-CRoKicGb.js","/assets/font-catalog.full-B8ZhFDah.js","/assets/font-files.data-CJBWso22.js","/assets/font-size-picker-S0-mA0zw.js","/assets/footer-Deercwtv.js","/assets/ganttDiagram-EL5Y4UJY-BztWFbgD.js","/assets/generic-file-view-DTjxRfuE.js","/assets/gitGraphDiagram-WWUBYQGX-_fxE-Yn1.js","/assets/group-channels-BTviOT9V.js","/assets/history-panel-m1LAHZO5.js","/assets/image-cache-22Su2o7f.js","/assets/image-object-layer-DC-j3hAG.js","/assets/image-upload-Djtb4vVb.js","/assets/index-BXC9zP0F.js","/assets/index-CNlQcO9M.js","/assets/index-CUBQhxxZ.js","/assets/index-CbS43ux8.js","/assets/index-Dn2kRR71.css","/assets/index-Dxu7aCbU.js","/assets/infoDiagram-27XIBGKW-Dee-tjMQ.js","/assets/init-CRNmhS_2.js","/assets/input-DCqr8js7.js","/assets/invite-accept-DriR7fXs.js","/assets/ishikawaDiagram-5VMMS53U-d6CbpGUi.js","/assets/journeyDiagram-3NMN7TZE-B9S-kqa5.js","/assets/kanban-definition-UXKFOSKX-TEEI9grq.js","/assets/katex-DaD7T3kz.js","/assets/label-BlbLiDaP.js","/assets/lakehouse-feature-DHY06fyW.js","/assets/layout-B31b4PZO.js","/assets/layout-tJIRJo-Y.js","/assets/linear-CHVuqWrT.js","/assets/load-error-state-9aPGW367.js","/assets/marketing-page-Dh-KGuD1.js","/assets/master-CXWF4xhT.js","/assets/memory-B07IQjq9.js","/assets/mentions-BUVVsH0W.js","/assets/mermaid.core-C7oDXgnY.js","/assets/migrate-CeA2Y-2R.js","/assets/mindmap-definition-YA3MSWOX-DV7zJywm.js","/assets/mobile-slides-view-CW-r986t.js","/assets/notes-detail-IKqfEava.js","/assets/notes-editor-engine-D1xWSL9G.js","/assets/notes-toolbar-DvYxDEhd.js","/assets/notes-view-B0FhbI08.js","/assets/ordinal-CHfAnmsO.js","/assets/page-BO1chvW7.js","/assets/page-Bb93F3dA.js","/assets/page-C1WVQXQ-.js","/assets/page-Cjs4B5yq.js","/assets/page-D4xCteQL.js","/assets/page-DjAwkclq.js","/assets/pdf-Bmp3bxtf.js","/assets/pdf-CrI5YuzP.js","/assets/pdf-actions-BqR6DKFE.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-DXm6os8i.js","/assets/pieDiagram-E7YTZNPT-8istvgc7.js","/assets/pivot-editor-panel-DNHoWjTm.js","/assets/platform-BFPfQV1J.js","/assets/popover-DLirtiFX.js","/assets/pptx-actions-BS5TzOcQ.js","/assets/preview-surface-Ec_2GQgZ.js","/assets/public-templates-DQx2hDGr.js","/assets/purify.es-ByJOhQsB.js","/assets/quadrantDiagram-AXDQQJYC-DWGZDLQI.js","/assets/radio-group-SZ0OM-cO.js","/assets/railroadDiagram-O6MQD6OU-Bg6WSE75.js","/assets/requirementDiagram-BXWQKSXE-CeGz57jP.js","/assets/revision-preview-Ha4yET6U.js","/assets/ruler-backdrop-CV9ktjNT.js","/assets/sankeyDiagram-P5KCCOFB-vlyWVqjL.js","/assets/scroll-behavior-D1Htb1MI.js","/assets/section-B6bfZYgW.js","/assets/section-head-Cy2zgR7Q.js","/assets/select-C04yvDq_.js","/assets/send-to-chat-DeMdR5dC.js","/assets/send-to-chat-items-BajGoyAU.js","/assets/separator-DbDA-Hrw.js","/assets/sequenceDiagram-WJ2MYXX4-R9ZrZHP9.js","/assets/shape-BsxRomx1.js","/assets/share-links-Cb2EIDUV.js","/assets/shared-document-raQ9VELw.js","/assets/sheet-core-Boksi4VG.js","/assets/sheet-formula-eval-S0Wgxbt9.js","/assets/sheet-formula-parser-BnFlieRc.js","/assets/sheet-import-actions-M0-WiP9l.js","/assets/sheet-view-BrRMhx3p.js","/assets/shortcuts-help-dialog-CHCwz7HU.js","/assets/side-panel-layout-DXS2j_q9.js","/assets/site-header-D5qjVbQh.js","/assets/sizeCapture-INFHLROL-B_Qy7--T.js","/assets/skeleton-Bwol9RWD.js","/assets/slider-DnFlxnxk.js","/assets/slides-detail-DA_dNz1h.js","/assets/slides-editor-engine-DQzIiDU_.js","/assets/slides-image-input-gTFXY0aI.js","/assets/slides-view-D3iQyg4_.js","/assets/stateDiagram-D77RDMKH--IK2KIth.js","/assets/stateDiagram-v2-MP3YSRHH-BVbeyLVc.js","/assets/string-BLpNNkgh.js","/assets/swimlanes-42K2YHIH-BvCrP8OL.js","/assets/swimlanesDiagram-VR7AAH4N-DHzWxKiL.js","/assets/switch-BGAkwRJ3.js","/assets/table-D1h1O00g.js","/assets/table-grid-picker-CTne1z2N.js","/assets/tabs-CxqScolW.js","/assets/template-category-items-9jbv2C-s.js","/assets/template-gallery-C28of6-d.js","/assets/template-landing-CrhX8PMK.js","/assets/template-review-queue-D7PEEe9T.js","/assets/templates-CtX0FBxi.js","/assets/text-edit-section-tdfxXT7C.js","/assets/textarea-BtHGC0ah.js","/assets/theme-panel-B1yVhxyN.js","/assets/theme-toggle-CKTcKMOF.js","/assets/time-C13Hgp83.js","/assets/timeline-definition-24CTP7MA-dDwMlsUZ.js","/assets/toggle-DQ-8Q9pU.js","/assets/toolbar-CZNmRuJU.js","/assets/trash-page-CB4XnFsG.js","/assets/upload-queue-DyyM_XB6.js","/assets/use-chat-J9y9JRH9.js","/assets/use-chat-stream-YS3JKiOR.js","/assets/use-coarse-pointer-BeZSi7dC.js","/assets/use-mobile-sheet-gestures-CLyI8ach.js","/assets/use-object-layer-BIdU8vf5.js","/assets/use-presence-updater-Dz1zLnH6.js","/assets/use-revision-history-yjnejbMq.js","/assets/use-right-panels-C7Zyh2tf.js","/assets/use-send-to-chat-Cqy2w2Wy.js","/assets/use-workspace-bots-DcMB_qzB.js","/assets/use-workspace-members-ZL3kdmYq.js","/assets/use-workspace-nav-items-Dqi46kUo.js","/assets/vendor-app-BnaXw0al.js","/assets/vendor-react-C7W141vO.js","/assets/vendor-ui-CfhhSitd.js","/assets/vendor-ui-history-DF8Wxh8C.js","/assets/vendor-yorkie-BklHLZha.js","/assets/vennDiagram-4TSXK5OY-d1e8yIQj.js","/assets/views-trend-chart-D5AI3mA-.js","/assets/waffle-logo-Nlfl1kCG.js","/assets/wardleyDiagram-VM6X3IG4-DbYpjQbR.js","/assets/wb-button-C1WM1KST.js","/assets/webhook-copy-BTF-aCsB.js","/assets/webhook-detail-page-DNJeIwp_.js","/assets/webhooks-section-Cy5H9zka.js","/assets/workspace-analytics-D_sGG6C1.js","/assets/workspace-documents-aQvkvdUe.js","/assets/workspace-settings-UKaT7ys-.js","/assets/workspace-templates-BZmHOCva.js","/assets/xychartDiagram-S5SC5T6Z-hNcPxwwC.js","/assets/yield-DoyPqK5A.js","/assets/yorkie-array-remove-D6c5IFW8.js","/assets/yorkie-board-store-CyKfcUfk.js","/assets/yorkie-doc-store-CwybQ1Gz.js","/assets/yorkie-plain-C7kaqBB2.js","/assets/yorkie-slides-store-Bd_LK1p2.js","/assets/zoom-controller-BdhfbKMm.js"]};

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
