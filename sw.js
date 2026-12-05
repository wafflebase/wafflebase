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
const MANIFEST = {"version":"77573d8a242561d3","base":"/","precache":["/assets/PrivateRoute-BkR4bIKh.js","/assets/chat-DkC0V5zR.js","/assets/chat-cache-BjJW4VQZ.js","/assets/index-DV7YLTGr.js","/assets/index-iIXIBKW1.css","/assets/page-title-DYApA8zF.js","/assets/use-account-settings-DrVHamqK.js","/assets/use-chat-badge-DfCu7sZm.js","/assets/use-chat-stream-BemIc3aA.js","/assets/vendor-app-b7hxfC01.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-D3ArNnAs.js","/assets/vendor-yorkie-6vtMBw9m.js"],"assets":["/assets/AuthorAvatar-7TEteLod.js","/assets/CommentSidePanel-ESsDrLAV.js","/assets/CommentThreadCard-CH4z6Ipv.js","/assets/IconArrowDown-Dcuh6AvL.js","/assets/IconArrowUp-DZYB0Fd6.js","/assets/IconBorderAll-Doz7ZusG.js","/assets/IconBrush-V3F6iXtM.js","/assets/IconCalendar-BxpGPgmA.js","/assets/IconChevronDown-_jciXroH.js","/assets/IconChevronRight-DB9rlAJG.js","/assets/IconChevronUp-vcvvVxgp.js","/assets/IconCut-2jg-TYSf.js","/assets/IconDots-DaeS2mH3.js","/assets/IconDotsVertical-DXRcHFbV.js","/assets/IconDownload-Cp0EMc3G.js","/assets/IconExternalLink-CuemtrKc.js","/assets/IconEye-CWfRtCmt.js","/assets/IconEyeOff-Pva_0CZ1.js","/assets/IconFileTypePdf-BbH_BA7r.js","/assets/IconHash-BtowO9pF.js","/assets/IconLink-BxpZK-Dn.js","/assets/IconList-DPJkM-Zo.js","/assets/IconListCheck-Cgp7GEcB.js","/assets/IconLock-C4YuijU-.js","/assets/IconMessagePlus-BcvLjP-Y.js","/assets/IconPalette-BGKREj20.js","/assets/IconPencil-8XIKr8m6.js","/assets/IconPlayerPlay-BktVv7a7.js","/assets/IconPlus-DH4Wk_FK.js","/assets/IconRowInsertTop-BX5jp75n.js","/assets/IconStrikethrough-kRg6Rybw.js","/assets/IconTable-B6cteUy7.js","/assets/IconTrash-DBj1zAzd.js","/assets/IconUser-Bn09dVNh.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-DmUmAHxK.js","/assets/PrivateRoute-BkR4bIKh.js","/assets/abnfDiagram-VCTEODGH-C6KuDdOC.js","/assets/alert-dialog-D_xhtL4r.js","/assets/analytics-JM0O-g6E.js","/assets/apply-imported-content-Dd4-19ai.js","/assets/arc-DAawp8bh.js","/assets/architectureDiagram-5GKGNRK7-9PplGwMP.js","/assets/avatar-CYtdlC9h.js","/assets/avatar-stack-Cy8r9Hn1.js","/assets/badge-CXduJCMG.js","/assets/band-CrecLdUZ.js","/assets/band-numerics-uTF7S4sN.js","/assets/bar-chart-renderer-DnYvhHZw.js","/assets/blockDiagram-I7D4REHJ-ZKiSxgks.js","/assets/board-detail-BTm2n9VX.js","/assets/board-document-mq8iZOxJ.js","/assets/board-export-IDZ63_Z4.js","/assets/board-follow-bridge-DhlxbHHa.js","/assets/board-view-Dqn8ag1k.js","/assets/brand-ground-BL6tP1zB.js","/assets/brand-notice-DuJ0CeW7.js","/assets/c4Diagram-7LVT6UL2-Bh6iQNKa.js","/assets/channel-ZgPwASFm.js","/assets/chart-CbmbHaZo.js","/assets/chart-editor-panel-CJhojfjO.js","/assets/chart-object-layer-_2cham-Y.js","/assets/chat-DkC0V5zR.js","/assets/chat-anchor-hzguZwlt.js","/assets/chat-cache-BjJW4VQZ.js","/assets/chat-page-6WqTKsaO.js","/assets/chat-panel-BTW3axZc.js","/assets/chat-panel-context-D8vBWinR.js","/assets/chat-panel-slot-BUTXhvZE.js","/assets/checkbox-GCcYG91L.js","/assets/chunk-2Q5K7J3B-w6GrMEMy.js","/assets/chunk-5VM5RSS4-UgpX7Co1.js","/assets/chunk-F27PBJKO-VVWbZZbb.js","/assets/chunk-IMKFNOWR-DODwZRW5.js","/assets/chunk-JWPE2WC7-BWkM-g61.js","/assets/chunk-POPQ4Y6H-CREgALIk.js","/assets/chunk-SVP7TREG-CzxWMNB-.js","/assets/chunk-TICWLB2K-DCxG61Pi.js","/assets/chunk-XXDRQBXY-Ci6tlUk-.js","/assets/classDiagram-ZZMXUADV-Bu8olnQO.js","/assets/classDiagram-v2-VYDZK3BY-BRWA7OJe.js","/assets/code-language-packs-DLFd7wR4.js","/assets/color-swatch-button-Brkhd9Ws.js","/assets/conditional-format-panel-wyFo-29a.js","/assets/context-menu-Cig2NQ0Y.js","/assets/copy-demo-page-C17MnzIn.js","/assets/cose-bilkent-JH36ORCC-DcC6vaPK.js","/assets/cynefin-OW5HDTMX-MGN0gxrc.js","/assets/cynefinDiagram-5FMLGOSQ-XeJ3xKRO.js","/assets/cytoscape.esm-BkiEEj3W.js","/assets/dagre-GXQ25YYZ-CCYCp0e5.js","/assets/data-validation-panel-CO-LVTNW.js","/assets/datasource-dialog-COiy9aqO.js","/assets/datasource-selector-s-MvAKt0.js","/assets/datasource-view-CyU9Gl6O.js","/assets/datasources-BSWd4RXG.js","/assets/date-cell-drFq5FM_.js","/assets/date-format-preference-XnDQXZGn.js","/assets/default-light-DSavBAML.js","/assets/defaultLocale-B5s4GzU9.js","/assets/diagram-S7CK7UJ4-CjM-WPRW.js","/assets/diagram-UQ7AKVKN-Bb4DKS2P.js","/assets/diagram-VSXAHHWV-0VcVKEqI.js","/assets/diagram-VX7I27RA-D3_xtkt-.js","/assets/diagram-Z3DM3KII-DmUISbFd.js","/assets/docs-detail-BNTINFvy.js","/assets/docs-formatting-toolbar-DunprOs4.js","/assets/document-analytics-B2OcYYeY.js","/assets/document-detail-CjYVkLTu.js","/assets/document-link-55BvAJHD.js","/assets/document-list-DzDiK451.js","/assets/document-list-utils-Cel5yGf9.js","/assets/document-type-meta-D9dVMNB1.js","/assets/documents-DiONorwa.js","/assets/docx-actions-B1omF4Bq.js","/assets/download-file-BkYLZEnj.js","/assets/dropdown-menu-F1soGGkX.js","/assets/ebnfDiagram-PWID7BFC-C0M0Jevl.js","/assets/emoji-picker-Bnl9zj0Z.js","/assets/en_US-BFixbRZa.js","/assets/en_US-Cu_VOD08.js","/assets/erDiagram-RLTQ6QDP-CHtt_MCH.js","/assets/export-utils-B66dAA8I.js","/assets/file-detail-xyYI6xwS.js","/assets/file-meta-D5Euhzzp.js","/assets/fit-to-content-Cw9rNeUv.js","/assets/flowDiagram-HODETNUW-CLghYyR6.js","/assets/folders-CiY_BHLy.js","/assets/font-catalog.full-B6RIu-W0.js","/assets/font-files.data-DYiLiEwh.js","/assets/font-size-picker-BUl8joL-.js","/assets/footer-CX_qZOGY.js","/assets/ganttDiagram-EL5Y4UJY-B0wGv-HE.js","/assets/generic-file-view-CDZ_CkrC.js","/assets/gitGraphDiagram-WWUBYQGX-DChHMtmU.js","/assets/group-channels-CpWrjh68.js","/assets/history-panel--2eswePc.js","/assets/image-cache-DozjpE1d.js","/assets/image-object-layer-DpvYrRxK.js","/assets/image-upload-CnsR85zk.js","/assets/index-9Yb_bgJS.js","/assets/index-BTdIePVO.js","/assets/index-Cf9OekNh.js","/assets/index-DV7YLTGr.js","/assets/index-DViys-E-.js","/assets/index-iIXIBKW1.css","/assets/infoDiagram-27XIBGKW-CXMVFkDm.js","/assets/init-V93U5Ve0.js","/assets/input-mK-wu1sv.js","/assets/invite-accept-DqEZge0i.js","/assets/ios-shell-CMJ60nWO.js","/assets/ishikawaDiagram-5VMMS53U-sGqav1Be.js","/assets/journeyDiagram-3NMN7TZE-BG99Fz_B.js","/assets/kanban-definition-UXKFOSKX-DPNy8CNc.js","/assets/katex-42pIM-D0.js","/assets/label-BvQ7STEe.js","/assets/lakehouse-feature-CIFVNhML.js","/assets/last-section-BjJUWWJC.js","/assets/layout-Bfxr255V.js","/assets/layout-T61ugkPq.js","/assets/linear-BhgvsDUi.js","/assets/list-empty-state-BaBtBNc_.js","/assets/load-error-state-DPr2Tvmi.js","/assets/marketing-page-CGZThDOg.js","/assets/master-BIGu4LTP.js","/assets/memory-DL895nHE.js","/assets/mermaid.core-H9i56B4X.js","/assets/migrate-BsmAFX2h.js","/assets/mindmap-definition-YA3MSWOX-yhQabFGI.js","/assets/mobile-slides-view-DSQlgAlk.js","/assets/moderation-DkSO3sV0.js","/assets/not-found-page-CXP1O1NW.js","/assets/notes-detail-KxFist0P.js","/assets/notes-editor-engine-TZ8jB7dv.js","/assets/notes-toolbar-DyVsLlQJ.js","/assets/notes-view-C7ptMIP4.js","/assets/ordinal-fGxgbFy-.js","/assets/page-0zjyalcK.js","/assets/page-B7tQtkSU.js","/assets/page-C7MaIkVl.js","/assets/page-D5FzA2vh.js","/assets/page-DGrdFSW7.js","/assets/page-Dkrh4XKE.js","/assets/page-title-DYApA8zF.js","/assets/pdf-CVg6rHJZ.js","/assets/pdf-CZnUSMM-.js","/assets/pdf-actions-DfTB6_cn.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-DRZpqT_f.js","/assets/pieDiagram-E7YTZNPT-DrZJKqRk.js","/assets/pivot-editor-panel-BiB3BYU9.js","/assets/platform-CEW9VAeJ.js","/assets/popover-nmb1MRtD.js","/assets/pptx-actions-BZMVYw34.js","/assets/preview-surface-DnfEW_DU.js","/assets/profile-card-D1pMuISx.js","/assets/public-templates-CMCOj2nW.js","/assets/purify.es-BEok1DAW.js","/assets/quadrantDiagram-AXDQQJYC-Di-wSVQy.js","/assets/radio-group-CZ4mbCFw.js","/assets/railroadDiagram-O6MQD6OU-DIlRUWrX.js","/assets/report-queue-CYTmwDVo.js","/assets/requirementDiagram-BXWQKSXE-Bbp80LCq.js","/assets/revision-preview-BAlPreyu.js","/assets/ruler-backdrop-xW2zvAuy.js","/assets/sankeyDiagram-P5KCCOFB-D-iUrGcU.js","/assets/scroll-behavior-CfQP4dxo.js","/assets/section-BRpy0XLE.js","/assets/section-head-DqR53-Hp.js","/assets/select-BlKE4cdf.js","/assets/send-to-chat-C-8zJGja.js","/assets/send-to-chat-items-DlraVODR.js","/assets/separator-DY44Jgwf.js","/assets/sequenceDiagram-WJ2MYXX4-Ow9Z4YLK.js","/assets/shape-Hd117Mjh.js","/assets/share-links-COktwcY_.js","/assets/shared-document-CLeTtyO_.js","/assets/sheet-core-BY2AkZeb.js","/assets/sheet-formula-eval-CccyWh9U.js","/assets/sheet-formula-parser-Dk8EVV5D.js","/assets/sheet-import-actions-C4mu7E95.js","/assets/sheet-view-D4Jgw51R.js","/assets/shortcuts-help-dialog-O7IasF0-.js","/assets/side-panel-layout-Dvtx3pJA.js","/assets/site-header-BYuiPLIe.js","/assets/site-pages-CqWokXkq.js","/assets/sizeCapture-INFHLROL-DFjW2DCA.js","/assets/skeleton-YYyQp8WO.js","/assets/slider-B_h650FB.js","/assets/slides-detail-BBVBLUD-.js","/assets/slides-editor-engine-CHIx3vNy.js","/assets/slides-image-input-B4BK8Flz.js","/assets/slides-view-eyERTXqV.js","/assets/stateDiagram-D77RDMKH-8Xo21vC3.js","/assets/stateDiagram-v2-MP3YSRHH-BwA84I4V.js","/assets/string-Soed2ezU.js","/assets/swimlanes-42K2YHIH-CXTVbN1I.js","/assets/swimlanesDiagram-VR7AAH4N-fIcmbuM2.js","/assets/switch-D-EPUn-c.js","/assets/table-Cf6VyYw_.js","/assets/table-grid-picker-Ccsv-JZu.js","/assets/tabs-D-22IBuR.js","/assets/template-category-items-BYjmCmVt.js","/assets/template-gallery-clb3aE2q.js","/assets/template-landing-BwCcr6yg.js","/assets/template-review-queue-CWdO0weK.js","/assets/templates-CHrRJxpt.js","/assets/text-edit-section-BAG2bYZ2.js","/assets/textarea-2EEIweUc.js","/assets/theme-panel-BAmnzpRG.js","/assets/thread-view-BB1lgh7s.js","/assets/time-CXhbQlRe.js","/assets/timeline-definition-24CTP7MA-CplUTQE1.js","/assets/toggle-BoiyOuyz.js","/assets/toolbar-CMg8K_SM.js","/assets/trash-page-CMg0gSUN.js","/assets/unread-dot-B_Asamzn.js","/assets/upload-kind-CfK-_SSA.js","/assets/upload-queue-C1Efu52L.js","/assets/use-account-settings-DrVHamqK.js","/assets/use-chat-badge-DfCu7sZm.js","/assets/use-chat-o708q5EU.js","/assets/use-chat-stream-BemIc3aA.js","/assets/use-coarse-pointer-tlwHvDRJ.js","/assets/use-discussion-signal-DbqmDMkd.js","/assets/use-mobile-sheet-gestures-a736rlPr.js","/assets/use-moderation-iKp9Lp4P.js","/assets/use-object-layer-Chrr2t7s.js","/assets/use-presence-updater-COI0euvt.js","/assets/use-reveal-DYrLz-mh.js","/assets/use-revision-history-CorecrUd.js","/assets/use-send-to-chat-CAxDhj9y.js","/assets/use-workspace-bots-nODI7G3x.js","/assets/use-workspace-members-BAjEb2Ri.js","/assets/use-workspace-nav-items-9DpWGz-U.js","/assets/vendor-app-b7hxfC01.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-D3ArNnAs.js","/assets/vendor-ui-history-DzyQsZ5G.js","/assets/vendor-yorkie-6vtMBw9m.js","/assets/vennDiagram-4TSXK5OY-DfmE366d.js","/assets/views-trend-chart-BvDI0mqG.js","/assets/wardleyDiagram-VM6X3IG4-DPMCiFqM.js","/assets/wb-button-DeA8B7_S.js","/assets/webhook-copy-EwRO-X7f.js","/assets/webhook-detail-page-DxCx6-3M.js","/assets/webhooks-section-Dl1kDUE5.js","/assets/workspace-analytics-20xBVbjf.js","/assets/workspace-documents-BhbsKhjq.js","/assets/workspace-home-BRTNl5jx.js","/assets/workspace-settings-0XmRgI3j.js","/assets/workspace-templates-BCld633f.js","/assets/xychartDiagram-S5SC5T6Z-C3NmmO_4.js","/assets/yield-Ck8uOiDY.js","/assets/yorkie-array-remove-8OMT-rz7.js","/assets/yorkie-board-store-fj-u1pPd.js","/assets/yorkie-doc-store-CjNVYGbm.js","/assets/yorkie-plain-CcLb0xGe.js","/assets/yorkie-slides-store-Ren_G4ao.js","/assets/zoom-controller-CRq5xU1B.js"]};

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
