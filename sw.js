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
const MANIFEST = {"version":"4c154dd0da691100","base":"/","precache":["/assets/PrivateRoute-B0PmI_cp.js","/assets/chat-cache-CfGQcmwg.js","/assets/index-D05rBK2j.js","/assets/index-D4keuA_4.css","/assets/use-chat-stream-C9OXE35Z.js","/assets/vendor-app-OmtYk-EV.js","/assets/vendor-react-Bh3gY-CB.js","/assets/vendor-ui-DLT-l7mO.js","/assets/vendor-yorkie-B93OR-xQ.js"],"assets":["/assets/AuthorAvatar-2AeZDg8E.js","/assets/CommentSidePanel-CmhRH7Lk.js","/assets/CommentThreadCard-z3lAhIHG.js","/assets/IconArrowDown-Y_qbSPnH.js","/assets/IconArrowUp-Beds6T0z.js","/assets/IconBorderAll--jYOFQdK.js","/assets/IconBrush-D7ebOdCP.js","/assets/IconChevronDown-D32lEh_Z.js","/assets/IconChevronRight-DtDXHqg2.js","/assets/IconChevronUp-edDfGbYn.js","/assets/IconCopy-DByRhU0U.js","/assets/IconCut-CT7rwyvo.js","/assets/IconDotsVertical-DBVeztkO.js","/assets/IconDownload-kMhSQjwO.js","/assets/IconEye-5-rtW2q0.js","/assets/IconEyeOff-DEHswjW7.js","/assets/IconFileTypePdf-B_ZsSXVl.js","/assets/IconHash-RtGnVpjj.js","/assets/IconLink-DnlnrCcf.js","/assets/IconList-BUEbrPOo.js","/assets/IconListCheck-BuzliGbV.js","/assets/IconLock-B5-ih6zo.js","/assets/IconLogout-C-rMsHPS.js","/assets/IconMessagePlus-jwufkaVv.js","/assets/IconPencil-DzCY49lQ.js","/assets/IconPlayerPlay-gqgYQWDi.js","/assets/IconPlus-CFiN3Bk2.js","/assets/IconRowInsertTop-CdpT4hID.js","/assets/IconTable-DC64j2cC.js","/assets/IconTrash-D-TV-j6g.js","/assets/IconUser-BW45RGl_.js","/assets/IconX-Drz4dwAv.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-E2w7hLmw.js","/assets/PrivateRoute-B0PmI_cp.js","/assets/abnfDiagram-VCTEODGH-B_t4Zge-.js","/assets/alert-dialog-CczQvIUl.js","/assets/analytics-RzGc6bE5.js","/assets/apply-imported-content-DKshjpvV.js","/assets/arc-ktT2e-O6.js","/assets/architectureDiagram-5GKGNRK7-Jb3tPo5e.js","/assets/avatar-BNtCRq_l.js","/assets/avatar-stack-BCdGiM7i.js","/assets/badge-BV1nJ9Wd.js","/assets/band-CvVu76JR.js","/assets/band-numerics-cnIoO0px.js","/assets/bar-chart-renderer-vmhIFXot.js","/assets/blockDiagram-I7D4REHJ-B59xF-P9.js","/assets/board-detail-nb6XWIyv.js","/assets/board-document-B_KlJ5OL.js","/assets/board-export-CEq5QDrK.js","/assets/board-follow-bridge-BEZ3-1Oa.js","/assets/board-view-CMvo2M-f.js","/assets/c4Diagram-7LVT6UL2-CqgwUdfC.js","/assets/channel-DTzTV2BL.js","/assets/chart-DxS4UPOf.js","/assets/chart-editor-panel-Cn73QJ-a.js","/assets/chart-object-layer-Kh1Fi7EB.js","/assets/chat-anchor-CsOvTI6R.js","/assets/chat-cache-CfGQcmwg.js","/assets/chat-page-DMB6fxU2.js","/assets/chat-panel-L7XnzJp2.js","/assets/chat-panel-context-BFDlv-bF.js","/assets/chat-panel-slot-BLFanCxG.js","/assets/checkbox-DIYulPz9.js","/assets/chunk-2Q5K7J3B-CbQ05Ehr.js","/assets/chunk-5VM5RSS4-DPtc5TID.js","/assets/chunk-F27PBJKO-DvvgdRwa.js","/assets/chunk-IMKFNOWR-CohURFQp.js","/assets/chunk-JWPE2WC7-u35fiMDw.js","/assets/chunk-POPQ4Y6H-DAruYdN1.js","/assets/chunk-SVP7TREG-B30m__VD.js","/assets/chunk-TICWLB2K-CnzY02k4.js","/assets/chunk-XXDRQBXY-DdLdMfvh.js","/assets/classDiagram-ZZMXUADV-DK5Ec-FB.js","/assets/classDiagram-v2-VYDZK3BY-DO5S2Ztq.js","/assets/code-language-packs-Caoxq-2y.js","/assets/color-swatch-button-CdcxNWED.js","/assets/conditional-format-panel-B4ECHJ3K.js","/assets/cose-bilkent-JH36ORCC-kctnHZt3.js","/assets/createReactComponent-B82_UVpf.js","/assets/cynefin-OW5HDTMX-BQtveuBL.js","/assets/cynefinDiagram-5FMLGOSQ-4a9lNsBn.js","/assets/cytoscape.esm-C0BHjBuO.js","/assets/dagre-GXQ25YYZ-B0N87QR2.js","/assets/data-validation-panel-B_Kn6gCL.js","/assets/datasource-dialog-yHgl5DJA.js","/assets/datasource-selector-BdLNCL4V.js","/assets/datasource-view-D2keV1L-.js","/assets/datasources-xH5h3OTP.js","/assets/date-cell-B32z4VD6.js","/assets/date-format-preference-DnPMnmMN.js","/assets/default-light-BZ3agM0q.js","/assets/defaultLocale-D6p5s-rM.js","/assets/diagram-S7CK7UJ4-B080sXll.js","/assets/diagram-UQ7AKVKN-BPCGBihh.js","/assets/diagram-VSXAHHWV-BGzXWEI1.js","/assets/diagram-VX7I27RA-xGpqlP75.js","/assets/diagram-Z3DM3KII-Dnon3HRc.js","/assets/docs-detail-DzVJJCgS.js","/assets/docs-formatting-toolbar-B_c0DcbD.js","/assets/document-analytics-rZqwG4wi.js","/assets/document-detail-DVLxjojo.js","/assets/document-link-sj2b8Rxt.js","/assets/document-list-Dn_QTrd8.js","/assets/document-list-utils-CVTAeome.js","/assets/document-type-meta-aRhy--ps.js","/assets/documents-DeE1knDj.js","/assets/docx-actions-Bo0svpLY.js","/assets/download-file-Cs2E6x7w.js","/assets/draft-store-DFjoIQaQ.js","/assets/dropdown-menu-Dm8x2FbZ.js","/assets/ebnfDiagram-PWID7BFC-BcLM0VyJ.js","/assets/emoji-picker-BvqKmYEm.js","/assets/en_US-CBlVajiQ.js","/assets/en_US-CfPL5_bV.js","/assets/erDiagram-RLTQ6QDP-CjzQ0vSt.js","/assets/export-utils-CxlRQtg3.js","/assets/file-detail-CfflWSy4.js","/assets/file-meta-s1OQGyK2.js","/assets/fit-to-content-DlJSU_ml.js","/assets/flowDiagram-HODETNUW-wah3kFYt.js","/assets/folders-UlZpeEx1.js","/assets/font-catalog.full-BNGyBR9p.js","/assets/font-files.data-CUFsAt9j.js","/assets/font-size-picker-yZ4cWnrM.js","/assets/footer-DtZtrzbx.js","/assets/ganttDiagram-EL5Y4UJY-DLvKtlDx.js","/assets/generic-file-view-DbszO5hu.js","/assets/gitGraphDiagram-WWUBYQGX-mjVydlwb.js","/assets/group-channels-CPfbHp1r.js","/assets/history-panel-C6qb2HF0.js","/assets/image-cache-BMxv6nDV.js","/assets/image-object-layer-BpHAv6te.js","/assets/image-upload-ji6fto7Z.js","/assets/index-BHPBf8eE.js","/assets/index-Cnt5k3nr.js","/assets/index-D05rBK2j.js","/assets/index-D4keuA_4.css","/assets/index-DIw1NqNA.js","/assets/index-cqMSpMKD.js","/assets/infoDiagram-27XIBGKW-Z706e5xt.js","/assets/init-DHOvX39w.js","/assets/input-aT3twL4p.js","/assets/invite-accept-DSXTsodA.js","/assets/ishikawaDiagram-5VMMS53U-Bg18rbv6.js","/assets/journeyDiagram-3NMN7TZE-Dw-0D8DW.js","/assets/kanban-definition-UXKFOSKX-2hBDein8.js","/assets/katex-Cc1IwrDK.js","/assets/label-BbtM89V-.js","/assets/lakehouse-feature-Cw4VXJfX.js","/assets/layout-CQdAMrc6.js","/assets/layout-D6WUDNVf.js","/assets/linear-BfnGZQ1A.js","/assets/load-error-state-B84xWnht.js","/assets/marketing-page-8Rm8B1c9.js","/assets/master-8CaJGikc.js","/assets/memory-CShnW2yH.js","/assets/mermaid.core-BO0qNNzL.js","/assets/migrate-DtveCzVk.js","/assets/mindmap-definition-YA3MSWOX-Bk7BUGXQ.js","/assets/mobile-slides-view-DVErRf_U.js","/assets/moderation-ChLcDDm8.js","/assets/notes-detail-Bvud2BeT.js","/assets/notes-editor-engine-BRHJiDCz.js","/assets/notes-toolbar-BTM7wyVD.js","/assets/notes-view-nkojoGuW.js","/assets/ordinal-L4hg4jFU.js","/assets/page-CaC86a_V.js","/assets/page-CeAH-eZD.js","/assets/page-CpjOQoKP.js","/assets/page-DgLPmwfu.js","/assets/page-Qg8ZQrfO.js","/assets/page-YjvPyS_Y.js","/assets/pdf-Csm-CuIO.js","/assets/pdf-actions-C9GWHFQ4.js","/assets/pdf-fybLOYqp.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-Du8Fk31O.js","/assets/pieDiagram-E7YTZNPT-BYzvtmE_.js","/assets/pivot-editor-panel-DAaD2Gyk.js","/assets/platform-BSWNb4ui.js","/assets/popover-Be6hXiuG.js","/assets/pptx-actions-Cjj9lf01.js","/assets/preview-surface-8AcuYB9m.js","/assets/public-templates-Br7zNYbU.js","/assets/purify.es-5edkuuW9.js","/assets/quadrantDiagram-AXDQQJYC-C7v9bZWR.js","/assets/radio-group-DFf1HXsb.js","/assets/railroadDiagram-O6MQD6OU-Dp1FEAhq.js","/assets/report-queue-CuM54H1z.js","/assets/requirementDiagram-BXWQKSXE-BwJJOwdH.js","/assets/revision-preview-CAR61uI7.js","/assets/ruler-backdrop-C17AHSj-.js","/assets/sankeyDiagram-P5KCCOFB-DQ_fwaCf.js","/assets/scroll-behavior-sDlQzSz9.js","/assets/section-Bbi8catl.js","/assets/section-head-4e7oSsaV.js","/assets/select-Drqhkd3i.js","/assets/send-to-chat-items-XdogSyDn.js","/assets/send-to-chat-ufJYeLQU.js","/assets/separator-CvPuks-a.js","/assets/sequenceDiagram-WJ2MYXX4-B2z4mDsH.js","/assets/shape-CzjNkhI1.js","/assets/share-links-BHr6lqKb.js","/assets/shared-document-GjD_x5sI.js","/assets/sheet-core-uDkrdz3S.js","/assets/sheet-formula-eval-Bfs7eppR.js","/assets/sheet-formula-parser-6gTnmzvO.js","/assets/sheet-import-actions-CqxAe_Ug.js","/assets/sheet-view-DRujKsSr.js","/assets/shortcuts-help-dialog-BpdQTLFe.js","/assets/side-panel-layout-Boi1UQR4.js","/assets/site-header-Cqx_AW3Z.js","/assets/site-pages-CWVasKLd.js","/assets/sizeCapture-INFHLROL-C-Toi9cv.js","/assets/skeleton-Bb_MXdm6.js","/assets/slider-Qa89YiYA.js","/assets/slides-detail-DGlH1JMu.js","/assets/slides-editor-engine-RSp19Ylv.js","/assets/slides-image-input-C7Qtt4Qt.js","/assets/slides-view-6YbOQhss.js","/assets/stateDiagram-D77RDMKH-Cp_5GssW.js","/assets/stateDiagram-v2-MP3YSRHH-B64GBwIg.js","/assets/string-7HKSeonA.js","/assets/swimlanes-42K2YHIH-DwXJFua5.js","/assets/swimlanesDiagram-VR7AAH4N-DE4JFIl7.js","/assets/switch-T7QSdX7N.js","/assets/table-Ck_8nniv.js","/assets/table-grid-picker-w0tMyaXu.js","/assets/tabs-DauRy_kC.js","/assets/template-category-items-B6F2Kq5_.js","/assets/template-gallery-DlS7sYv1.js","/assets/template-landing-Cnrc9mpu.js","/assets/template-review-queue-OKtGdIqx.js","/assets/templates-4kk8y-FN.js","/assets/text-edit-section-4FX19mut.js","/assets/textarea-gLyOZzKG.js","/assets/theme-panel-C_FBF4n4.js","/assets/time-Chb6H8ZJ.js","/assets/timeline-definition-24CTP7MA-DD658Ea2.js","/assets/toggle-DZrBB3xk.js","/assets/toolbar-D6YZAzBo.js","/assets/trash-page-JTEezulP.js","/assets/upload-queue-bEdSYlBX.js","/assets/use-chat-B1o9Dksj.js","/assets/use-chat-stream-C9OXE35Z.js","/assets/use-coarse-pointer-DBHioc0v.js","/assets/use-mobile-sheet-gestures-CzXWYCGu.js","/assets/use-moderation-DHuqRncs.js","/assets/use-object-layer-BbWPUFLJ.js","/assets/use-presence-updater-Ohc9eIfj.js","/assets/use-reveal-CH0TQZfa.js","/assets/use-revision-history-Ro4EH_Tv.js","/assets/use-right-panels-D69DqcBc.js","/assets/use-send-to-chat-Dh_kGnQN.js","/assets/use-workspace-bots-KLIk8-E6.js","/assets/use-workspace-nav-items-DE6QKyrX.js","/assets/vendor-app-OmtYk-EV.js","/assets/vendor-react-Bh3gY-CB.js","/assets/vendor-ui-DLT-l7mO.js","/assets/vendor-ui-history-TWcIVkTl.js","/assets/vendor-yorkie-B93OR-xQ.js","/assets/vennDiagram-4TSXK5OY-8NyPp96a.js","/assets/views-trend-chart-RVjN4vlv.js","/assets/waffle-logo--UMuv1XF.js","/assets/wardleyDiagram-VM6X3IG4-D8CfW9Te.js","/assets/wb-button-DW7aAI8K.js","/assets/webhook-copy-DTE5ejve.js","/assets/webhook-detail-page-Boq-pXke.js","/assets/webhooks-section-DrFRzn07.js","/assets/workspace-analytics-B7JiFulS.js","/assets/workspace-documents-ClLYlCQr.js","/assets/workspace-settings-4KqkVFN5.js","/assets/workspace-templates-O7JJODPw.js","/assets/xychartDiagram-S5SC5T6Z-DNQPlg5Y.js","/assets/yield-DvTdE4AA.js","/assets/yorkie-array-remove-Di6Ca1rm.js","/assets/yorkie-board-store-DyylrViV.js","/assets/yorkie-doc-store-Bg3sCAHO.js","/assets/yorkie-plain-Bnc2vBmu.js","/assets/yorkie-slides-store-GmmJW2WV.js","/assets/zoom-controller-aL50E1Hu.js"]};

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
