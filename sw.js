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
const MANIFEST = {"version":"94be662fe1fd3271","base":"/","precache":["/assets/PrivateRoute-5x2uIAOc.js","/assets/chat-DWs7jdde.js","/assets/chat-cache-M2kz6HZp.js","/assets/index-C-HgxVvx.js","/assets/index-Cpehtuw6.css","/assets/page-title-bnAFZUaK.js","/assets/use-account-settings-C_OWBTZD.js","/assets/use-chat-badge-YzY7QAK-.js","/assets/use-chat-stream-DYffM5Ow.js","/assets/vendor-app-Xp52gxKt.js","/assets/vendor-react-CIHCPtmn.js","/assets/vendor-ui-DmMByzvC.js","/assets/vendor-yorkie-BXDPDYhu.js"],"assets":["/assets/AuthorAvatar-Bjt4bKfU.js","/assets/CommentSidePanel-Bvo6zhyr.js","/assets/CommentThreadCard-BKW5S-OM.js","/assets/IconArrowDown-ClwqEi5X.js","/assets/IconArrowUp-CTgeZEtL.js","/assets/IconBorderAll-BE-7Osl0.js","/assets/IconBrush-C1ulU9UZ.js","/assets/IconCalendar-BKkrknXC.js","/assets/IconChevronDown-BsiaUGoa.js","/assets/IconChevronRight-DcR8R6kL.js","/assets/IconChevronUp-Cuy06EuW.js","/assets/IconCut-CHBbG2E-.js","/assets/IconDots-BZNsm3Dj.js","/assets/IconDotsVertical-DILh-ahu.js","/assets/IconDownload-Bxd3Ux0R.js","/assets/IconExternalLink-eJ6E1u5T.js","/assets/IconEye-DX74VRik.js","/assets/IconEyeOff-B-SNA5vj.js","/assets/IconFileTypePdf-QvTGaUOl.js","/assets/IconHash-BJgIfer-.js","/assets/IconLink-BIC_rtg6.js","/assets/IconList-Day9TbHz.js","/assets/IconListCheck-C4_SlbCx.js","/assets/IconLock-DLInQjOd.js","/assets/IconMessagePlus-BU17zyek.js","/assets/IconPalette-YbcvufNp.js","/assets/IconPencil-B80wwzKR.js","/assets/IconPlayerPlay-D4xU5i15.js","/assets/IconPlus-D9uzizdb.js","/assets/IconRowInsertTop-BIW1mBE_.js","/assets/IconStrikethrough-Ca1MifnN.js","/assets/IconTable-JBGrDwLp.js","/assets/IconTrash-CVv3br16.js","/assets/IconUser-Cr75ilNl.js","/assets/IconX-BCk3HTUl.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-BfHplk5R.js","/assets/PrivateRoute-5x2uIAOc.js","/assets/abnfDiagram-VCTEODGH-ZXa-kuZy.js","/assets/alert-dialog-DmquQKgp.js","/assets/analytics-8yruIAPY.js","/assets/apply-imported-content-ZTlUpRqY.js","/assets/arc-DoDCa_M0.js","/assets/architectureDiagram-5GKGNRK7-DuSBjn_q.js","/assets/avatar-DXdJ4eZN.js","/assets/avatar-stack-Dh7BsX7Q.js","/assets/badge-CQpGMnFy.js","/assets/band-CBnER50Y.js","/assets/band-numerics-CbD-1qIj.js","/assets/bar-chart-renderer-Bj04q6G9.js","/assets/blockDiagram-I7D4REHJ-CLVUOpNB.js","/assets/board-detail-CzzlkmEK.js","/assets/board-document-BPnCpk1q.js","/assets/board-export-iIo3QpkL.js","/assets/board-follow-bridge-BfaiQ1W2.js","/assets/board-view-DJmfDrpF.js","/assets/brand-ground-Jkb8sHnT.js","/assets/brand-notice-Brq-S8H1.js","/assets/c4Diagram-7LVT6UL2-DrIzE--_.js","/assets/channel-5HvrdKjq.js","/assets/chart-CkUrwYWt.js","/assets/chart-editor-panel-r4WzZSjN.js","/assets/chart-object-layer-CCzb0ycR.js","/assets/chat-DWs7jdde.js","/assets/chat-anchor-ez5zHXwp.js","/assets/chat-cache-M2kz6HZp.js","/assets/chat-page-zSZRtf_S.js","/assets/chat-panel-Dd7vp0a2.js","/assets/chat-panel-context-Dg7vWiE_.js","/assets/chat-panel-slot-CU60A5LA.js","/assets/checkbox-Df5vaCZM.js","/assets/chunk-2Q5K7J3B-CkMOLxOP.js","/assets/chunk-5VM5RSS4-DBhHaKgb.js","/assets/chunk-F27PBJKO-CAsxTeCR.js","/assets/chunk-IMKFNOWR-BkHV_COU.js","/assets/chunk-JWPE2WC7-BBaetTwx.js","/assets/chunk-POPQ4Y6H-Bv82nYxw.js","/assets/chunk-SVP7TREG-DAYAFIb6.js","/assets/chunk-TICWLB2K-BggwCgRr.js","/assets/chunk-XXDRQBXY-C1Iroy5a.js","/assets/classDiagram-ZZMXUADV-BtIzXMAN.js","/assets/classDiagram-v2-VYDZK3BY-CxV7FjvG.js","/assets/code-language-packs-DiAFm-Ck.js","/assets/color-swatch-button-CJwYDZNO.js","/assets/conditional-format-panel-CmccjA5i.js","/assets/context-menu-CMKWP4f3.js","/assets/cose-bilkent-JH36ORCC-2qMAwR-o.js","/assets/cynefin-OW5HDTMX-nQzh90dH.js","/assets/cynefinDiagram-5FMLGOSQ-efOA8mIP.js","/assets/cytoscape.esm-DNWELjsA.js","/assets/dagre-GXQ25YYZ-CYkh15xk.js","/assets/data-validation-panel-CbXupa6D.js","/assets/datasource-dialog-BOtjBxb3.js","/assets/datasource-selector-CkeBgrya.js","/assets/datasource-view-CfeMK3ST.js","/assets/datasources-MS7Jge-F.js","/assets/date-cell-Dvm7-eel.js","/assets/date-format-preference-Dlp6_ugA.js","/assets/default-light-BiYq_3uJ.js","/assets/defaultLocale-VYL60O5A.js","/assets/diagram-S7CK7UJ4-3sZpfLSf.js","/assets/diagram-UQ7AKVKN-BwMRujIA.js","/assets/diagram-VSXAHHWV-BXDbZ9V5.js","/assets/diagram-VX7I27RA-DTBjE5Dt.js","/assets/diagram-Z3DM3KII-DdOCRe1k.js","/assets/docs-detail-Dkk1DSsU.js","/assets/docs-formatting-toolbar-EZ4ylbhD.js","/assets/document-analytics-B0CsElm2.js","/assets/document-detail-wfUfDMEO.js","/assets/document-link-ZIwhQVea.js","/assets/document-list-lXwrNzpD.js","/assets/document-list-utils-DO3M8_M2.js","/assets/document-type-meta-Bu8CcbhZ.js","/assets/documents-bs5GhKYk.js","/assets/docx-actions-B2qpqsFJ.js","/assets/download-file-B0PGrzcj.js","/assets/dropdown-menu-gdkRc1tZ.js","/assets/ebnfDiagram-PWID7BFC-BNqAFSDD.js","/assets/emoji-picker-DsRmkhoM.js","/assets/en_US-Dzw7FEKu.js","/assets/en_US-ukuX07W0.js","/assets/erDiagram-RLTQ6QDP-Bq-Cm_HY.js","/assets/export-utils-BoGhbbod.js","/assets/file-detail-CIUCf7U3.js","/assets/file-meta-DL5TCh3T.js","/assets/fit-to-content-BexjBhS2.js","/assets/flowDiagram-HODETNUW-4VgZkNkI.js","/assets/folders-DzmvyaBP.js","/assets/font-catalog.full-CdPAPyY9.js","/assets/font-files.data-B65Linad.js","/assets/font-size-picker-DUGI03wk.js","/assets/footer-4ZSWyg-M.js","/assets/ganttDiagram-EL5Y4UJY-Cd4k2Zr_.js","/assets/generic-file-view-D3Byl3Km.js","/assets/gitGraphDiagram-WWUBYQGX-CoqOWLaF.js","/assets/group-channels-DLVQjB_l.js","/assets/history-panel-C7sxOan7.js","/assets/image-cache-CFAMuHti.js","/assets/image-object-layer-CkZO4SkX.js","/assets/image-upload-CoO-D3XF.js","/assets/index-BeJa66ds.js","/assets/index-C-HgxVvx.js","/assets/index-CRPt9AwG.js","/assets/index-Cpehtuw6.css","/assets/index-DTgx_y_S.js","/assets/index-wYQxx3HI.js","/assets/infoDiagram-27XIBGKW--lc-aSPm.js","/assets/init-Ci81MKL9.js","/assets/input-fwuVmDNq.js","/assets/invite-accept-DZwTpEmL.js","/assets/ios-shell-CwUq5EXm.js","/assets/ishikawaDiagram-5VMMS53U-CiggHGyq.js","/assets/journeyDiagram-3NMN7TZE-BBMf2jNP.js","/assets/kanban-definition-UXKFOSKX-DeKWJ03r.js","/assets/katex-wiD0lAuA.js","/assets/label-BL_R0GZS.js","/assets/lakehouse-feature-C5diRGId.js","/assets/last-section-Du-MLOSM.js","/assets/layout-CfRUT5hO.js","/assets/layout-jOk9b5V8.js","/assets/linear-BLG2rX2g.js","/assets/list-empty-state-BNFNE0ks.js","/assets/load-error-state-27DRmVDH.js","/assets/marketing-page-BJwWCJN-.js","/assets/master-CjHbornm.js","/assets/memory-BQ3Ab3G3.js","/assets/mermaid.core-DBfFGWBw.js","/assets/migrate-DWqfvU5Q.js","/assets/mindmap-definition-YA3MSWOX-Cq2Fz_A3.js","/assets/mobile-slides-view-BJWYEXlS.js","/assets/moderation-DnSHxBfO.js","/assets/not-found-page-Cga4QAxx.js","/assets/notes-detail-0t2fv_YT.js","/assets/notes-editor-engine-CjPnVgKi.js","/assets/notes-toolbar-Ck300LOJ.js","/assets/notes-view-Bti-YIIR.js","/assets/ordinal-zUORjLjU.js","/assets/page--llwo57l.js","/assets/page-47YJIP1O.js","/assets/page-C2aNufE-.js","/assets/page-C2pOsEr7.js","/assets/page-DX-66CuM.js","/assets/page-title-bnAFZUaK.js","/assets/page-z3LXrWFV.js","/assets/pdf-CAYjOrAe.js","/assets/pdf-CUo_neIc.js","/assets/pdf-actions-DFLbCO-Z.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-9BTDvJEM.js","/assets/pieDiagram-E7YTZNPT-BAzBbK7I.js","/assets/pivot-editor-panel-DoD2EHf3.js","/assets/platform-CC3B5cCx.js","/assets/popover-B58EoqF8.js","/assets/pptx-actions-UulzpCNd.js","/assets/preview-surface-Di0ZF4DJ.js","/assets/profile-card-OEsvBXH2.js","/assets/public-templates-DZjvfXVS.js","/assets/purify.es-DuqCneSW.js","/assets/quadrantDiagram-AXDQQJYC-BV9SZdvn.js","/assets/radio-group-BTCjRnDR.js","/assets/railroadDiagram-O6MQD6OU-BORlmRnt.js","/assets/report-queue-BNRSKic3.js","/assets/requirementDiagram-BXWQKSXE-DF9Iq7in.js","/assets/revision-preview-BFn4ZTNE.js","/assets/ruler-backdrop-CMLwhuJV.js","/assets/sankeyDiagram-P5KCCOFB-BZhG_upD.js","/assets/scroll-behavior-BbYD3NfU.js","/assets/section-BwyxkGuW.js","/assets/section-head-Zas20aHj.js","/assets/select-C5gKiMNv.js","/assets/send-to-chat-Cs9EJNTk.js","/assets/send-to-chat-items-sjskmc2w.js","/assets/separator-Ff7vfn0Q.js","/assets/sequenceDiagram-WJ2MYXX4-CyMKlhuf.js","/assets/shape-CZ6TbgWO.js","/assets/share-links-KzcitjLr.js","/assets/shared-document-DxLNBhsF.js","/assets/sheet-core-CY8xEU_T.js","/assets/sheet-formula-eval-LRX1Xsri.js","/assets/sheet-formula-parser-CE8zA5ys.js","/assets/sheet-import-actions-Dd4iolyL.js","/assets/sheet-view-CpL5r_yG.js","/assets/shortcuts-help-dialog-CUiQWOAN.js","/assets/side-panel-layout-gtVQ2Mpz.js","/assets/site-header-yyjgElYx.js","/assets/site-pages-CJkYFLSz.js","/assets/sizeCapture-INFHLROL-BeDhDyfL.js","/assets/skeleton-BKygoIy6.js","/assets/slider-BiLsWoEH.js","/assets/slides-detail-DFbA6Z4W.js","/assets/slides-editor-engine-saqS1gJY.js","/assets/slides-image-input-6IpSTwju.js","/assets/slides-view-BcPYk1Eh.js","/assets/stateDiagram-D77RDMKH-809ECbhv.js","/assets/stateDiagram-v2-MP3YSRHH-Fs2LrHmK.js","/assets/string-8sYi7Riw.js","/assets/swimlanes-42K2YHIH-r9pu64n0.js","/assets/swimlanesDiagram-VR7AAH4N-DvIt0EQa.js","/assets/switch-DVqJmSVH.js","/assets/table-C4InzWzz.js","/assets/table-grid-picker-Bjh0D49G.js","/assets/tabs-I4sIMI20.js","/assets/template-category-items-CqU-r2_G.js","/assets/template-gallery-B0OFTrC_.js","/assets/template-landing-pxROhZ20.js","/assets/template-review-queue-CVxPAoEb.js","/assets/templates-Dsa_aEt6.js","/assets/text-edit-section-Ddic46dd.js","/assets/textarea-BdAEnIzV.js","/assets/theme-panel-_z8MXQrG.js","/assets/thread-view-CG7ZtvAa.js","/assets/time-BEizb59X.js","/assets/timeline-definition-24CTP7MA-DDOsXK5I.js","/assets/toggle-Bt47AzIi.js","/assets/toolbar-PU4tMOxT.js","/assets/trash-page-wEe7MJ2W.js","/assets/unread-dot-Dn4UgNns.js","/assets/upload-kind-DmzwMp1o.js","/assets/upload-queue-CrkwrcQE.js","/assets/use-account-settings-C_OWBTZD.js","/assets/use-chat-CIreWfsM.js","/assets/use-chat-badge-YzY7QAK-.js","/assets/use-chat-stream-DYffM5Ow.js","/assets/use-coarse-pointer-CF9XkgC_.js","/assets/use-discussion-signal-CMAqdVK4.js","/assets/use-mobile-sheet-gestures-Br2YHUyq.js","/assets/use-moderation-DQ50HMJJ.js","/assets/use-object-layer-Cmaxcmb1.js","/assets/use-presence-updater-DANxjMIV.js","/assets/use-reveal-Bz44iOik.js","/assets/use-revision-history-C-SetAIP.js","/assets/use-send-to-chat-DT_v0uct.js","/assets/use-workspace-bots-PLYXfUvd.js","/assets/use-workspace-members-7X7nwJon.js","/assets/use-workspace-nav-items-lPF6RKDC.js","/assets/vendor-app-Xp52gxKt.js","/assets/vendor-react-CIHCPtmn.js","/assets/vendor-ui-DmMByzvC.js","/assets/vendor-ui-history-CMjBurOq.js","/assets/vendor-yorkie-BXDPDYhu.js","/assets/vennDiagram-4TSXK5OY-DXxjhzZT.js","/assets/views-trend-chart-DF-r7e0b.js","/assets/wardleyDiagram-VM6X3IG4-8rMpx46m.js","/assets/wb-button-B0Z3_FiG.js","/assets/webhook-copy-Da9RgG6f.js","/assets/webhook-detail-page-CXiYdWx_.js","/assets/webhooks-section-DrAkAntS.js","/assets/workspace-analytics-CvhLI9ON.js","/assets/workspace-documents-CnkIYSPF.js","/assets/workspace-home-DoNoiKyx.js","/assets/workspace-settings-BEWtTHv8.js","/assets/workspace-templates-Dzsq-uwc.js","/assets/xychartDiagram-S5SC5T6Z-BURooZ9Q.js","/assets/yield-2CkuDRuU.js","/assets/yorkie-array-remove-ChYSETht.js","/assets/yorkie-board-store-CcgZn0KS.js","/assets/yorkie-doc-store-DtgY2xtE.js","/assets/yorkie-plain-CVuogqIZ.js","/assets/yorkie-slides-store-CUvxV-uS.js","/assets/zoom-controller-Br7fTQzH.js"]};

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
