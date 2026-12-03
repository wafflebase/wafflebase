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
const MANIFEST = {"version":"fd843f2ab49aa793","base":"/","precache":["/assets/PrivateRoute-FwoIb54B.js","/assets/index-Dn2kRR71.css","/assets/index-fux7v72x.js","/assets/use-chat-stream-DmYLQ18n.js","/assets/vendor-app--2Xqc3f4.js","/assets/vendor-react-Bh3gY-CB.js","/assets/vendor-ui-CFzouSPO.js","/assets/vendor-yorkie-B93OR-xQ.js"],"assets":["/assets/AuthorAvatar-DF3g1Oa3.js","/assets/CommentSidePanel-DHFz6plm.js","/assets/CommentThreadCard-CYXZNjr5.js","/assets/IconArrowDown-Y_qbSPnH.js","/assets/IconArrowUp-Beds6T0z.js","/assets/IconBorderAll--jYOFQdK.js","/assets/IconBrush-D7ebOdCP.js","/assets/IconChevronDown-D32lEh_Z.js","/assets/IconChevronRight-DtDXHqg2.js","/assets/IconChevronUp-edDfGbYn.js","/assets/IconCopy-DByRhU0U.js","/assets/IconCut-CT7rwyvo.js","/assets/IconDownload-kMhSQjwO.js","/assets/IconEye-5-rtW2q0.js","/assets/IconEyeOff-DEHswjW7.js","/assets/IconFileTypePdf-B_ZsSXVl.js","/assets/IconHash-RtGnVpjj.js","/assets/IconLink-DnlnrCcf.js","/assets/IconList-BUEbrPOo.js","/assets/IconListCheck-BuzliGbV.js","/assets/IconLock-B5-ih6zo.js","/assets/IconLogout-C-rMsHPS.js","/assets/IconMessagePlus-jwufkaVv.js","/assets/IconPencil-DzCY49lQ.js","/assets/IconPlayerPlay-gqgYQWDi.js","/assets/IconPlus-CFiN3Bk2.js","/assets/IconRowInsertTop-CdpT4hID.js","/assets/IconTable-DC64j2cC.js","/assets/IconTrash-D-TV-j6g.js","/assets/IconUser-BW45RGl_.js","/assets/IconX-Drz4dwAv.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-DSbyx-xe.js","/assets/PrivateRoute-FwoIb54B.js","/assets/abnfDiagram-VCTEODGH-DSNrpklY.js","/assets/alert-dialog-CXIkZlg-.js","/assets/analytics-Ct54UUKh.js","/assets/apply-imported-content-BLYFuxs-.js","/assets/arc-DUPJvSKz.js","/assets/architectureDiagram-5GKGNRK7-B-auVAz7.js","/assets/avatar-Bahxx0Rd.js","/assets/avatar-stack-BMWOl3tN.js","/assets/badge-D_pewE4O.js","/assets/band-C2Xg9WGd.js","/assets/band-numerics-4hYDuTeq.js","/assets/bar-chart-renderer-npBZbLgF.js","/assets/blockDiagram-I7D4REHJ-DIeOTKcp.js","/assets/board-detail-CP9ncnkM.js","/assets/board-document-B_KlJ5OL.js","/assets/board-export-DVCSfrgH.js","/assets/board-follow-bridge-BEZ3-1Oa.js","/assets/board-view-DKor1H0z.js","/assets/c4Diagram-7LVT6UL2-DRrUaBh7.js","/assets/channel-nylbell-.js","/assets/chart-DIm0UULd.js","/assets/chart-editor-panel-pHSfYM0k.js","/assets/chart-object-layer-CoKpjwo8.js","/assets/chat-anchor-CfejinGb.js","/assets/chat-page-DpSdRLJe.js","/assets/chat-panel-C2lohzqe.js","/assets/chat-panel-context-DfEsa77F.js","/assets/chat-panel-slot-DVLzzwuz.js","/assets/checkbox-BGzO49eF.js","/assets/chunk-2Q5K7J3B-qAruqC71.js","/assets/chunk-5VM5RSS4-DaNBf7nD.js","/assets/chunk-F27PBJKO-DQRUoahe.js","/assets/chunk-IMKFNOWR-CMjnBUK4.js","/assets/chunk-JWPE2WC7-2uHCVAdi.js","/assets/chunk-POPQ4Y6H-CUwAijOu.js","/assets/chunk-SVP7TREG-CzumVr6B.js","/assets/chunk-TICWLB2K-BSXWJ7dF.js","/assets/chunk-XXDRQBXY-CaSzqjMM.js","/assets/classDiagram-ZZMXUADV-Ds_ekq8O.js","/assets/classDiagram-v2-VYDZK3BY-n_99rPdR.js","/assets/code-language-packs-BmRPMolp.js","/assets/color-swatch-button-DeQ2KHHC.js","/assets/conditional-format-panel-BCGsw3DF.js","/assets/cose-bilkent-JH36ORCC-C_mVIHIS.js","/assets/createReactComponent-B82_UVpf.js","/assets/cynefin-OW5HDTMX-DAQAKEPH.js","/assets/cynefinDiagram-5FMLGOSQ-B6eHOW3S.js","/assets/cytoscape.esm-C0BHjBuO.js","/assets/dagre-GXQ25YYZ-BBhEjW1C.js","/assets/data-validation-panel-C2wQSkaJ.js","/assets/datasource-dialog-BLcF5leD.js","/assets/datasource-selector-CTFqFNZ7.js","/assets/datasource-view-D0Vc1Ili.js","/assets/datasources-CDJJA9eZ.js","/assets/date-cell-BdFvvqB4.js","/assets/date-format-preference-DnPMnmMN.js","/assets/default-light-BZ3agM0q.js","/assets/defaultLocale-D6p5s-rM.js","/assets/diagram-S7CK7UJ4-ziiU0Mz-.js","/assets/diagram-UQ7AKVKN-BTmys7mk.js","/assets/diagram-VSXAHHWV-CmVAMw3E.js","/assets/diagram-VX7I27RA-vFSJPbnl.js","/assets/diagram-Z3DM3KII-D6eeaiT0.js","/assets/docs-detail-uXgc9HzY.js","/assets/docs-formatting-toolbar-BlOrrCEt.js","/assets/document-analytics-CgRFyTt9.js","/assets/document-detail-Dt46_XcP.js","/assets/document-link-_hDBsHk_.js","/assets/document-list-d05qVizB.js","/assets/document-list-utils-VT9oqba5.js","/assets/document-type-meta-SPEMOw8i.js","/assets/documents-CRrd8ck5.js","/assets/docx-actions-2SIWP3wN.js","/assets/download-file-Ca4IiEBk.js","/assets/draft-store-DFjoIQaQ.js","/assets/dropdown-menu-DDsxDhu_.js","/assets/ebnfDiagram-PWID7BFC-CX62_DIN.js","/assets/emoji-picker-Bxp0DcDA.js","/assets/en_US-CBlVajiQ.js","/assets/en_US-CfPL5_bV.js","/assets/erDiagram-RLTQ6QDP-JaYTV198.js","/assets/export-utils-DlOFajs5.js","/assets/file-detail-5EB9OTHv.js","/assets/file-meta-BfcjWiSB.js","/assets/fit-to-content-B169HTRv.js","/assets/flowDiagram-HODETNUW-B5OIqWCQ.js","/assets/folders-DXcfnNXg.js","/assets/font-catalog.full-BNGyBR9p.js","/assets/font-files.data-CUFsAt9j.js","/assets/font-size-picker-rN1APhPE.js","/assets/footer-BVgH2wNJ.js","/assets/ganttDiagram-EL5Y4UJY-CfUS6vDj.js","/assets/generic-file-view-CAOrknzv.js","/assets/gitGraphDiagram-WWUBYQGX-D4fNLMHA.js","/assets/group-channels-CXqOyeea.js","/assets/history-panel-BGsdUqCL.js","/assets/image-cache-zGRjegxV.js","/assets/image-object-layer-zU_w2E-j.js","/assets/image-upload-Seb3eK0I.js","/assets/index-B3Ml7Key.js","/assets/index-C44I-Ami.js","/assets/index-DCBo2dtG.js","/assets/index-Dg_w6XOA.js","/assets/index-Dn2kRR71.css","/assets/index-fux7v72x.js","/assets/infoDiagram-27XIBGKW-4l6g10aE.js","/assets/init-DHOvX39w.js","/assets/input-Ccvl85yB.js","/assets/invite-accept-CODsNA8Z.js","/assets/ishikawaDiagram-5VMMS53U-CeUj-_5a.js","/assets/journeyDiagram-3NMN7TZE-CCNfisJn.js","/assets/kanban-definition-UXKFOSKX-BWFLOgIa.js","/assets/katex-Cc1IwrDK.js","/assets/label-BtR9NvQx.js","/assets/lakehouse-feature-Bocw02ql.js","/assets/layout-B38G1JPv.js","/assets/layout-C5iyaN5z.js","/assets/linear-HWEn0C2L.js","/assets/load-error-state-DAmLnVxS.js","/assets/marketing-page-BkBHJuIZ.js","/assets/master-8CaJGikc.js","/assets/memory-CCLaS886.js","/assets/mentions-DH7_aRdW.js","/assets/mermaid.core-BeF7KCn0.js","/assets/migrate-DmkgWxqf.js","/assets/mindmap-definition-YA3MSWOX-ClQ3ZqJ-.js","/assets/mobile-slides-view-DjiHechY.js","/assets/notes-detail-Cm_w4Bfj.js","/assets/notes-editor-engine-DGHJAF68.js","/assets/notes-toolbar-Dn1p0Xsi.js","/assets/notes-view-BoWkoWBN.js","/assets/ordinal-CiefTARh.js","/assets/page-CVp5C9zK.js","/assets/page-Ch1ZRtTY.js","/assets/page-Di30u0G8.js","/assets/page-QNA-b3bT.js","/assets/page-aUijsRP0.js","/assets/page-rsaHax8x.js","/assets/pdf-Csm-CuIO.js","/assets/pdf-WkyWCGW1.js","/assets/pdf-actions-CXazdZ0A.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-DzLeGPUq.js","/assets/pieDiagram-E7YTZNPT-C4M2gFcw.js","/assets/pivot-editor-panel-Bs6niibz.js","/assets/platform-BSWNb4ui.js","/assets/popover-BnL5bO5l.js","/assets/pptx-actions-DIeeTohC.js","/assets/preview-surface-CL_sDbeu.js","/assets/public-templates-CLg9wypV.js","/assets/purify.es-5edkuuW9.js","/assets/quadrantDiagram-AXDQQJYC-pW8DMy5u.js","/assets/radio-group-CLiDd6q9.js","/assets/railroadDiagram-O6MQD6OU-MZkw0GZJ.js","/assets/requirementDiagram-BXWQKSXE-BXnSJVMf.js","/assets/revision-preview-DTaXjhh6.js","/assets/ruler-backdrop-DRSSYnGa.js","/assets/sankeyDiagram-P5KCCOFB-C4BDECYc.js","/assets/scroll-behavior-sDlQzSz9.js","/assets/section-DvmdLrXR.js","/assets/section-head-CgxgTpvg.js","/assets/select-0ZMbKvY8.js","/assets/send-to-chat-CHfwNqOC.js","/assets/send-to-chat-items-BIjhRJPE.js","/assets/separator-HruYudSQ.js","/assets/sequenceDiagram-WJ2MYXX4-C3bYuKq2.js","/assets/shape-CLIdwhhK.js","/assets/share-links-Ddpg48sw.js","/assets/shared-document-BV68ufjl.js","/assets/sheet-core-D61ye5Bw.js","/assets/sheet-formula-eval-lSk391jO.js","/assets/sheet-formula-parser-6gTnmzvO.js","/assets/sheet-import-actions-Cm_OWViZ.js","/assets/sheet-view-CEmFBv-j.js","/assets/shortcuts-help-dialog-BIRlILnS.js","/assets/side-panel-layout-Boi1UQR4.js","/assets/site-header-DBQTrFLS.js","/assets/sizeCapture-INFHLROL-mLd3RYsh.js","/assets/skeleton-DxkipW8_.js","/assets/slider-NwBIsXZz.js","/assets/slides-detail-CZU45xW2.js","/assets/slides-editor-engine-DQ1_peOg.js","/assets/slides-image-input-uOIxPy30.js","/assets/slides-view-BAZKKfpM.js","/assets/stateDiagram-D77RDMKH-BETCjx3Q.js","/assets/stateDiagram-v2-MP3YSRHH-CgOgzElV.js","/assets/string-7HKSeonA.js","/assets/swimlanes-42K2YHIH-DVf0b9f5.js","/assets/swimlanesDiagram-VR7AAH4N-C94YfENT.js","/assets/switch-BA2DMtdj.js","/assets/table-DNoVqK8V.js","/assets/table-grid-picker-w0tMyaXu.js","/assets/tabs-O_RoXn0R.js","/assets/template-category-items-rRG-rMYI.js","/assets/template-gallery-CLBGiyt9.js","/assets/template-landing-CssHDfGW.js","/assets/template-review-queue-BjEZb3D1.js","/assets/templates-BKjV0F6I.js","/assets/text-edit-section-BWVjtASB.js","/assets/textarea-BaZZH8SK.js","/assets/theme-panel-DVJ9P_pc.js","/assets/theme-toggle-BUcyVHXi.js","/assets/time-Btq-aXTj.js","/assets/timeline-definition-24CTP7MA-CrbuXeUi.js","/assets/toggle-BYrqwW2D.js","/assets/toolbar-Cek8wK24.js","/assets/trash-page-CBfp7-wf.js","/assets/upload-queue-6R1tjCwp.js","/assets/use-chat-hk-kDPNY.js","/assets/use-chat-stream-DmYLQ18n.js","/assets/use-coarse-pointer-DBHioc0v.js","/assets/use-mobile-sheet-gestures-CHmG689k.js","/assets/use-object-layer-C4xl-Es4.js","/assets/use-presence-updater-DhpaF2S2.js","/assets/use-revision-history-BHT-RzZh.js","/assets/use-right-panels-jol-bRK-.js","/assets/use-send-to-chat-DmDXhYIX.js","/assets/use-workspace-bots-B2h0mgJJ.js","/assets/use-workspace-members-cl6Z6Dvc.js","/assets/use-workspace-nav-items-DCEMNnF-.js","/assets/vendor-app--2Xqc3f4.js","/assets/vendor-react-Bh3gY-CB.js","/assets/vendor-ui-CFzouSPO.js","/assets/vendor-ui-history-BYYs3o3a.js","/assets/vendor-yorkie-B93OR-xQ.js","/assets/vennDiagram-4TSXK5OY-7I4c46a-.js","/assets/views-trend-chart-Duj19RwT.js","/assets/waffle-logo--UMuv1XF.js","/assets/wardleyDiagram-VM6X3IG4-Cj0c30jX.js","/assets/wb-button-B_A8VI3m.js","/assets/webhook-copy-DTE5ejve.js","/assets/webhook-detail-page-CW3bgdKa.js","/assets/webhooks-section-C9zDiPZN.js","/assets/workspace-analytics-4wdWB6uC.js","/assets/workspace-documents-CB8umw-7.js","/assets/workspace-settings-DbzvZhL7.js","/assets/workspace-templates-YZIKD_DD.js","/assets/xychartDiagram-S5SC5T6Z-BNuzqi3P.js","/assets/yield-DvTdE4AA.js","/assets/yorkie-array-remove-5ZtWW5u_.js","/assets/yorkie-board-store-Dez4Xa0k.js","/assets/yorkie-doc-store-DtMwwP2C.js","/assets/yorkie-plain-Bnc2vBmu.js","/assets/yorkie-slides-store-ap3OkBzE.js","/assets/zoom-controller-aL50E1Hu.js"]};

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
