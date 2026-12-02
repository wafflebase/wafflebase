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
const MANIFEST = {"version":"03464f3f6457e421","base":"/","precache":["/assets/PrivateRoute-BmKdJYeC.js","/assets/index-B12CgILp.js","/assets/index-ifNUwYXy.css","/assets/use-chat-stream-C4_uBdN3.js","/assets/vendor-app-B_9zWHH-.js","/assets/vendor-react-C7W141vO.js","/assets/vendor-ui-9F7xwP66.js","/assets/vendor-yorkie-BklHLZha.js"],"assets":["/assets/AuthorAvatar-BIEcgJ_9.js","/assets/CommentSidePanel-DvNyR1yC.js","/assets/CommentThreadCard-CLIZgBU4.js","/assets/IconArrowDown-BCZYwrNh.js","/assets/IconArrowUp-BlChRt7j.js","/assets/IconBorderAll-BC8BNy4C.js","/assets/IconBrush-DZABlEtD.js","/assets/IconChevronDown-CjVsZfq-.js","/assets/IconChevronRight-Cc4MEycj.js","/assets/IconChevronUp-ChlSIr6T.js","/assets/IconCopy-CirOTqQC.js","/assets/IconCut-BWZvpCs-.js","/assets/IconDownload-CyCP8r_O.js","/assets/IconEye-CalrSgMO.js","/assets/IconEyeOff-DXOW81OY.js","/assets/IconFileTypePdf-Cs98cB3x.js","/assets/IconHash-CiIBofnS.js","/assets/IconLink-DMzCBJOG.js","/assets/IconList-OqIcNR2e.js","/assets/IconListCheck-D0tMnqex.js","/assets/IconLock-mZDKHqXG.js","/assets/IconLogout-MQ5g_Uhn.js","/assets/IconMessagePlus-CUV01rUu.js","/assets/IconPencil-BPgTSI1N.js","/assets/IconPlayerPlay-CCN8ETgj.js","/assets/IconPlus-CSil1F1I.js","/assets/IconRowInsertTop-55OLl4Nl.js","/assets/IconTable-BQSBkApS.js","/assets/IconTrash-Cbp6jl3H.js","/assets/IconUser-DWEkzRrn.js","/assets/IconX-Bnc9A5fY.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-Ba7GvrM7.js","/assets/PrivateRoute-BmKdJYeC.js","/assets/abnfDiagram-VCTEODGH-DTj7ArEv.js","/assets/alert-dialog-DFhwY1wd.js","/assets/analytics-CNnvGpcT.js","/assets/apply-imported-content-D0cIJLTZ.js","/assets/arc-FklmnsmI.js","/assets/architectureDiagram-5GKGNRK7-RjRCvN7f.js","/assets/avatar-CzojAuF-.js","/assets/avatar-stack-BYjYW7Kc.js","/assets/badge-C6kKU842.js","/assets/band-CRZErVK0.js","/assets/band-numerics-DDfkJ5qk.js","/assets/bar-chart-renderer-D4cTylEJ.js","/assets/blockDiagram-I7D4REHJ-BBGlFcJ_.js","/assets/board-detail-k57cwP3F.js","/assets/board-document-CUcPpfjR.js","/assets/board-export-CwIZqk09.js","/assets/board-follow-bridge-Cgit1ypP.js","/assets/board-view-DuGmBZlH.js","/assets/c4Diagram-7LVT6UL2-7WuKhBhZ.js","/assets/channel-BYZhlMl1.js","/assets/chart-D_hepyAl.js","/assets/chart-editor-panel-shDxKWRL.js","/assets/chart-object-layer-CMna_4Tl.js","/assets/chat-anchor-C9YGVrhv.js","/assets/chat-page-BxQ3yHsu.js","/assets/chat-panel-BNs20-Rw.js","/assets/chat-panel-context-DV4usI4t.js","/assets/chat-panel-slot-DNo7eWCH.js","/assets/checkbox-B7GR189z.js","/assets/chunk-2Q5K7J3B-BvbjeOc0.js","/assets/chunk-5VM5RSS4-1pcn4su2.js","/assets/chunk-F27PBJKO-CxFUdGfc.js","/assets/chunk-IMKFNOWR-BTmDxlLa.js","/assets/chunk-JWPE2WC7-r14qbp22.js","/assets/chunk-POPQ4Y6H-B4aPmT3K.js","/assets/chunk-SVP7TREG-DWYZ5opG.js","/assets/chunk-TICWLB2K-D_2afDzJ.js","/assets/chunk-XXDRQBXY-BAM4FFSm.js","/assets/classDiagram-ZZMXUADV-BoTzUAyJ.js","/assets/classDiagram-v2-VYDZK3BY-VznM3msH.js","/assets/code-language-packs-ByNTLKvO.js","/assets/color-swatch-button-CHb32o-j.js","/assets/conditional-format-panel-DmvCtoEj.js","/assets/cose-bilkent-JH36ORCC-CQBGafvW.js","/assets/createReactComponent-Cn4En0Xm.js","/assets/cynefin-OW5HDTMX-zgYcTRBr.js","/assets/cynefinDiagram-5FMLGOSQ-oFNuHb9S.js","/assets/cytoscape.esm-C67lDsI5.js","/assets/dagre-GXQ25YYZ-C8FIb08I.js","/assets/data-validation-panel-BJohXbzL.js","/assets/datasource-dialog-JF7ZWmlx.js","/assets/datasource-selector-8myb1AEq.js","/assets/datasource-view-CP21taQU.js","/assets/datasources-pMhbBtQo.js","/assets/date-cell-Da8OTLgv.js","/assets/date-format-preference-CASOE73s.js","/assets/default-light-BQR35o0Y.js","/assets/defaultLocale-Cy__Hfzm.js","/assets/diagram-S7CK7UJ4-CzqpGJEG.js","/assets/diagram-UQ7AKVKN-CSXipNgg.js","/assets/diagram-VSXAHHWV-BxfHygRa.js","/assets/diagram-VX7I27RA-C9R4ebov.js","/assets/diagram-Z3DM3KII-o2N4mPCm.js","/assets/docs-detail-CHYseLHV.js","/assets/docs-formatting-toolbar-CwxWGgxr.js","/assets/document-analytics-BArK7IBI.js","/assets/document-detail-D75sV0k6.js","/assets/document-link-B_2GA27R.js","/assets/document-list-CTbdFBne.js","/assets/document-list-utils-CMf2puje.js","/assets/document-type-meta-CNSq6OAC.js","/assets/documents-BAmzvUyd.js","/assets/docx-actions-B4iinqHD.js","/assets/download-file-B7huSocu.js","/assets/draft-store-oSaQElSq.js","/assets/dropdown-menu-B7lKtpuj.js","/assets/ebnfDiagram-PWID7BFC-Il-uxJ85.js","/assets/en_US-5Xs3lbpF.js","/assets/en_US-CdXMl3pN.js","/assets/erDiagram-RLTQ6QDP-DLohzUmY.js","/assets/export-utils-CHUhNiBI.js","/assets/file-detail-rx4adBth.js","/assets/file-meta-C0L0110-.js","/assets/fit-to-content-DbTPDowX.js","/assets/flowDiagram-HODETNUW-BWu618f-.js","/assets/folders-xOO2QlIU.js","/assets/font-catalog.full-B8ZhFDah.js","/assets/font-files.data-CJBWso22.js","/assets/font-size-picker-BlwtTgvU.js","/assets/footer-D-I5vowq.js","/assets/ganttDiagram-EL5Y4UJY-D-HkOHy-.js","/assets/generic-file-view-Cl5tcVEl.js","/assets/gitGraphDiagram-WWUBYQGX-do8QGcrm.js","/assets/group-channels-DYcCUY9v.js","/assets/history-panel-Crxaj6Ep.js","/assets/image-cache-CrB-Moml.js","/assets/image-object-layer-U0R2eKjU.js","/assets/image-upload-CossNb5Y.js","/assets/index-B12CgILp.js","/assets/index-CNohbr2I.js","/assets/index-CfMt85LZ.js","/assets/index-CkYDozuE.js","/assets/index-Dg2U6sIg.js","/assets/index-ifNUwYXy.css","/assets/infoDiagram-27XIBGKW-CEe0Tbod.js","/assets/init-CRNmhS_2.js","/assets/input-CXxbcfQ_.js","/assets/invite-accept-DFWFZrHk.js","/assets/ishikawaDiagram-5VMMS53U-jTN7h7Ta.js","/assets/journeyDiagram-3NMN7TZE-BD4VDzpI.js","/assets/kanban-definition-UXKFOSKX-DVxMo2sO.js","/assets/katex-DaD7T3kz.js","/assets/label-Dw0WTXVb.js","/assets/lakehouse-feature-D08-frFT.js","/assets/layout-BQf4mSTr.js","/assets/layout-C5tIIRzh.js","/assets/linear-CHVuqWrT.js","/assets/load-error-state-hQzHvmXw.js","/assets/marketing-page-BqI3cTlN.js","/assets/master-CXWF4xhT.js","/assets/memory-IdAqk7M2.js","/assets/mentions-eCzIYXJK.js","/assets/mermaid.core-BQNcSwOd.js","/assets/migrate-Cy6BUexn.js","/assets/mindmap-definition-YA3MSWOX-CS4GTrfy.js","/assets/mobile-slides-view-BgPNHBdM.js","/assets/notes-detail-DuNczM9e.js","/assets/notes-editor-engine-zSSKZYG3.js","/assets/notes-toolbar-Du61pWEb.js","/assets/notes-view-DL8ZRV2t.js","/assets/ordinal-CHfAnmsO.js","/assets/page-3WJ3G1DV.js","/assets/page-BJHbF9IF.js","/assets/page-BR6fJHKl.js","/assets/page-CgG2-hWD.js","/assets/page-D6CJkiRH.js","/assets/page-fAU9ccwK.js","/assets/pdf-CrI5YuzP.js","/assets/pdf-CtUS4u8H.js","/assets/pdf-actions-BxLVw2Da.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-BgECgGUq.js","/assets/pieDiagram-E7YTZNPT-CxY870cY.js","/assets/pivot-editor-panel-BZHyIM2P.js","/assets/platform-BFPfQV1J.js","/assets/popover-BRPgW8fx.js","/assets/pptx-actions-CMbPJoxM.js","/assets/preview-surface-CgihshmP.js","/assets/public-templates-DR62UpJB.js","/assets/purify.es-ByJOhQsB.js","/assets/quadrantDiagram-AXDQQJYC-D5H9C7W4.js","/assets/radio-group-CqygQ-I_.js","/assets/railroadDiagram-O6MQD6OU-DjUiOb5f.js","/assets/requirementDiagram-BXWQKSXE-QH5TCXM5.js","/assets/revision-preview-DZRPVjcK.js","/assets/ruler-backdrop-CpFJ66ZV.js","/assets/sankeyDiagram-P5KCCOFB-cWdDeivI.js","/assets/scroll-behavior-D1Htb1MI.js","/assets/section-BgNWgFOb.js","/assets/section-head-spb2HsDw.js","/assets/select-_NacKjEP.js","/assets/send-to-chat-B3pztvXz.js","/assets/send-to-chat-items-mDz8HNkJ.js","/assets/separator-1ei5YIi4.js","/assets/sequenceDiagram-WJ2MYXX4-BQT-ApcD.js","/assets/shape-PiN6kx33.js","/assets/share-links-pbKP2aIV.js","/assets/shared-document-9jdnxz11.js","/assets/sheet-core-Dyc-D-xj.js","/assets/sheet-formula-eval-DQDFxtUI.js","/assets/sheet-formula-parser-BnFlieRc.js","/assets/sheet-import-actions-BBMoiy1W.js","/assets/sheet-view-D43Upwon.js","/assets/shortcuts-help-dialog-CcLIuY1b.js","/assets/side-panel-layout-DXS2j_q9.js","/assets/site-header-5skJaYOG.js","/assets/sizeCapture-INFHLROL-DEtFhfkY.js","/assets/skeleton-BFYtkzVC.js","/assets/slider-CNT01zhf.js","/assets/slides-detail-DNsMdATU.js","/assets/slides-editor-engine-Bwl9RpXf.js","/assets/slides-image-input-B-UEdxr6.js","/assets/slides-view-CZTSVeva.js","/assets/stateDiagram-D77RDMKH-LakT9fZf.js","/assets/stateDiagram-v2-MP3YSRHH-CT9MbzDT.js","/assets/string-BLpNNkgh.js","/assets/swimlanes-42K2YHIH-BMVp23EB.js","/assets/swimlanesDiagram-VR7AAH4N-f_FuFcf0.js","/assets/switch-uuw93oJ1.js","/assets/table-DLOpTpg8.js","/assets/table-grid-picker-CTne1z2N.js","/assets/tabs-BU5ojbcq.js","/assets/template-category-items-BtDp9ZdZ.js","/assets/template-gallery-DpJIbnD6.js","/assets/template-landing-Clp9Z-cI.js","/assets/template-review-queue-RS4dmvdN.js","/assets/templates-C4EKG7jc.js","/assets/text-edit-section-B7WeoJGu.js","/assets/textarea-B0E5laoN.js","/assets/theme-panel-DVtlPl2a.js","/assets/theme-toggle-CipgYVPP.js","/assets/time-C13Hgp83.js","/assets/timeline-definition-24CTP7MA-DNs8GYcM.js","/assets/toggle-BZ2dAehw.js","/assets/toolbar-D_uiUAff.js","/assets/trash-page-Vby32Q4K.js","/assets/upload-queue-BRZO6Wiz.js","/assets/use-chat-fv9cDn6H.js","/assets/use-chat-stream-C4_uBdN3.js","/assets/use-coarse-pointer-BeZSi7dC.js","/assets/use-mobile-sheet-gestures-BWDttIWF.js","/assets/use-object-layer-FjDteaCh.js","/assets/use-presence-updater-CDEZUZG2.js","/assets/use-revision-history-6J9eUT7z.js","/assets/use-right-panels-C7Zyh2tf.js","/assets/use-send-to-chat-ybe-Tui_.js","/assets/use-workspace-bots-DRGg5nyA.js","/assets/use-workspace-members-D-tp0xkN.js","/assets/use-workspace-nav-items-Cg_8yF6h.js","/assets/vendor-app-B_9zWHH-.js","/assets/vendor-react-C7W141vO.js","/assets/vendor-ui-9F7xwP66.js","/assets/vendor-ui-history-CTOw5e3t.js","/assets/vendor-yorkie-BklHLZha.js","/assets/vennDiagram-4TSXK5OY-ufphoTIH.js","/assets/views-trend-chart-BihPyQH2.js","/assets/waffle-logo-Nlfl1kCG.js","/assets/wardleyDiagram-VM6X3IG4-DnsCd314.js","/assets/wb-button-fTsadHlx.js","/assets/webhook-copy-BTF-aCsB.js","/assets/webhook-detail-page-BTtkHy9C.js","/assets/webhooks-section-DxLW1V8E.js","/assets/workspace-analytics-Ckdk7MdT.js","/assets/workspace-documents-By2V8_9r.js","/assets/workspace-settings-BtH9qeIQ.js","/assets/workspace-templates-uFJMtm5O.js","/assets/xychartDiagram-S5SC5T6Z-D_6iLbS8.js","/assets/yield-DoyPqK5A.js","/assets/yorkie-array-remove-DLAltAFL.js","/assets/yorkie-board-store-SY17FEex.js","/assets/yorkie-doc-store-BLRNDXo5.js","/assets/yorkie-plain-C7kaqBB2.js","/assets/yorkie-slides-store-ByhLfcp-.js","/assets/zoom-controller-BdhfbKMm.js"]};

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
