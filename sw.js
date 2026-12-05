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
const MANIFEST = {"version":"217bc4c856aecf41","base":"/","precache":["/assets/PrivateRoute-qFohza7J.js","/assets/chat-BmCy6SbM.js","/assets/chat-cache-M2kz6HZp.js","/assets/index-FWKOt8Nf.css","/assets/index-qJWaKocP.js","/assets/page-title-bnAFZUaK.js","/assets/use-account-settings-C_OWBTZD.js","/assets/use-chat-badge-7dStDVRy.js","/assets/use-chat-stream-COKxsGCV.js","/assets/vendor-app-Xp52gxKt.js","/assets/vendor-react-CIHCPtmn.js","/assets/vendor-ui-BM_Z_t9i.js","/assets/vendor-yorkie-BXDPDYhu.js"],"assets":["/assets/AuthorAvatar-BRlhQed7.js","/assets/CommentSidePanel-Bp3Hiarg.js","/assets/CommentThreadCard-BjyLBZd5.js","/assets/IconArrowDown-0LuwVoG9.js","/assets/IconArrowUp-BbiY0ZHy.js","/assets/IconBorderAll-DSo4Efop.js","/assets/IconBrush-CDBUvrMn.js","/assets/IconCalendar-bNuGgkw7.js","/assets/IconChevronDown-V5V4IQ3G.js","/assets/IconChevronRight-Dvh9BKZl.js","/assets/IconChevronUp-k0Xv_56F.js","/assets/IconCut-BPD1_vah.js","/assets/IconDots-BEHmMV1k.js","/assets/IconDotsVertical-BwUDKVya.js","/assets/IconDownload-B7XIBc3P.js","/assets/IconExternalLink-12TteS7A.js","/assets/IconEye-DB0oJk6y.js","/assets/IconEyeOff-BVi_IW0c.js","/assets/IconFileTypePdf-BkUkwqGG.js","/assets/IconHash-DQ5gYuSn.js","/assets/IconLink-BTH3Nvmh.js","/assets/IconList-Cm0YU1cv.js","/assets/IconListCheck-x0Z-sg-n.js","/assets/IconLock-BdRGoPhw.js","/assets/IconMessagePlus-CBR1RSBH.js","/assets/IconPalette-BtpPmsvO.js","/assets/IconPencil-D_zWG9xC.js","/assets/IconPlayerPlay-DdGSKSLG.js","/assets/IconPlus-C3F5NL0W.js","/assets/IconRowInsertTop-HhSK2PVc.js","/assets/IconStrikethrough-0Hk5kWuJ.js","/assets/IconTable-CC_I4Nl_.js","/assets/IconTrash-BRGgi39d.js","/assets/IconUser-HxSuFH1N.js","/assets/IconX-OK3eIKLO.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-BU9xTrK3.js","/assets/PrivateRoute-qFohza7J.js","/assets/abnfDiagram-VCTEODGH-DyhJOWmv.js","/assets/alert-dialog-BivifhQj.js","/assets/analytics-9H4eo2qj.js","/assets/apply-imported-content-BGmy11VO.js","/assets/arc-Du_btXQA.js","/assets/architectureDiagram-5GKGNRK7-CCrZxTdQ.js","/assets/avatar-j_pvIg4G.js","/assets/avatar-stack-D_Ay2Sjb.js","/assets/badge-Bmb4B0fa.js","/assets/band-HKkCKSx4.js","/assets/band-numerics-CbD-1qIj.js","/assets/bar-chart-renderer-BZZrhobQ.js","/assets/blockDiagram-I7D4REHJ-ypvV_wNo.js","/assets/board-detail-DxkHkfZ6.js","/assets/board-document-BPnCpk1q.js","/assets/board-export-CKn5PmW3.js","/assets/board-follow-bridge-BfaiQ1W2.js","/assets/board-view-MtJlZ9St.js","/assets/brand-ground-DrMCeAsE.js","/assets/brand-notice-Brq-S8H1.js","/assets/c4Diagram-7LVT6UL2-Dm6wbziz.js","/assets/channel-DpQcubW2.js","/assets/chart-CXvtlyWi.js","/assets/chart-editor-panel-D78Vefn5.js","/assets/chart-object-layer-C_p5wOiX.js","/assets/chat-BmCy6SbM.js","/assets/chat-anchor-BRy0F_WE.js","/assets/chat-cache-M2kz6HZp.js","/assets/chat-page-BW4ou2cg.js","/assets/chat-panel-BWRQEKlj.js","/assets/chat-panel-context-BI9Ad5A4.js","/assets/chat-panel-slot-_lhxo0Fx.js","/assets/checkbox-Bs4e25CK.js","/assets/chunk-2Q5K7J3B-S-IWAVea.js","/assets/chunk-5VM5RSS4-hrR6WPKt.js","/assets/chunk-F27PBJKO-DF59jqgY.js","/assets/chunk-IMKFNOWR-DM9O3b7v.js","/assets/chunk-JWPE2WC7-YJ9FbBNa.js","/assets/chunk-POPQ4Y6H-CWw0Aegd.js","/assets/chunk-SVP7TREG-DToW9ac1.js","/assets/chunk-TICWLB2K-B_60zBlq.js","/assets/chunk-XXDRQBXY-DCIsx7hJ.js","/assets/classDiagram-ZZMXUADV-Ben_U0g6.js","/assets/classDiagram-v2-VYDZK3BY-mz1FjGfu.js","/assets/code-language-packs-C2Jl4J5M.js","/assets/color-swatch-button-DB55h3aH.js","/assets/conditional-format-panel-CL8x08t6.js","/assets/context-menu-CIqUDQh0.js","/assets/cose-bilkent-JH36ORCC-DSVD4VZr.js","/assets/cynefin-OW5HDTMX-nQzh90dH.js","/assets/cynefinDiagram-5FMLGOSQ-CGfYfvsD.js","/assets/cytoscape.esm-DNWELjsA.js","/assets/dagre-GXQ25YYZ-DN7_37gM.js","/assets/data-validation-panel-TaN2Fvav.js","/assets/datasource-dialog-DbZSCXBO.js","/assets/datasource-selector-D7hiZITw.js","/assets/datasource-view-B8IJn1vx.js","/assets/datasources-lqeiDVdr.js","/assets/date-cell-Cffqm5-o.js","/assets/date-format-preference-Dlp6_ugA.js","/assets/default-light-BiYq_3uJ.js","/assets/defaultLocale-VYL60O5A.js","/assets/diagram-S7CK7UJ4-BV7WmMj-.js","/assets/diagram-UQ7AKVKN-BxTegzss.js","/assets/diagram-VSXAHHWV-BHN_EJFv.js","/assets/diagram-VX7I27RA-DiDtNawI.js","/assets/diagram-Z3DM3KII-B-X0kev8.js","/assets/docs-detail-MKEFDlx6.js","/assets/docs-formatting-toolbar-CSy3PCel.js","/assets/document-analytics-DEAT2aHr.js","/assets/document-detail-BtOanRcq.js","/assets/document-link-BJ_abYnu.js","/assets/document-list-BsFN4Kr2.js","/assets/document-list-utils-CFrLCFms.js","/assets/document-type-meta-DB6-Jtbd.js","/assets/documents-Bk6TaPJc.js","/assets/docx-actions-BcX4oIcR.js","/assets/download-file-qYQeDp8s.js","/assets/dropdown-menu-DIbF9qkY.js","/assets/ebnfDiagram-PWID7BFC-BMJVmK2g.js","/assets/emoji-picker-B4EKb0Z1.js","/assets/en_US-Dzw7FEKu.js","/assets/en_US-ukuX07W0.js","/assets/erDiagram-RLTQ6QDP-DjQq4NWj.js","/assets/export-utils-DTEsTvRU.js","/assets/file-detail-BXwXTFRD.js","/assets/file-meta-C9dO4V3B.js","/assets/fit-to-content-BexjBhS2.js","/assets/flowDiagram-HODETNUW-DEU-wTK9.js","/assets/folders-CaXKRD10.js","/assets/font-catalog.full-CdPAPyY9.js","/assets/font-files.data-B65Linad.js","/assets/font-size-picker-DD_DXeRy.js","/assets/footer-BuFyFD8x.js","/assets/ganttDiagram-EL5Y4UJY-BR27a-i5.js","/assets/generic-file-view-CwJ8CKoe.js","/assets/gitGraphDiagram-WWUBYQGX-DNkHVq3y.js","/assets/group-channels-DLVQjB_l.js","/assets/history-panel-Hm8Oh0lB.js","/assets/image-cache-CFAMuHti.js","/assets/image-object-layer-BHbevgvh.js","/assets/image-upload-DqPvUg8H.js","/assets/index-BdzVAjlv.js","/assets/index-CBxO9vJY.js","/assets/index-DTgx_y_S.js","/assets/index-FWKOt8Nf.css","/assets/index-_KG9js28.js","/assets/index-qJWaKocP.js","/assets/infoDiagram-27XIBGKW--_CpSJB2.js","/assets/init-Ci81MKL9.js","/assets/input-C-LYo4-k.js","/assets/invite-accept-BGM1dA39.js","/assets/ios-shell-CwUq5EXm.js","/assets/ishikawaDiagram-5VMMS53U-rwcDObDl.js","/assets/journeyDiagram-3NMN7TZE-D8bYZztJ.js","/assets/kanban-definition-UXKFOSKX-Bc-um5WJ.js","/assets/katex-wiD0lAuA.js","/assets/label-Nph1XAtU.js","/assets/lakehouse-feature-BQ6yAeOf.js","/assets/last-section-Du-MLOSM.js","/assets/layout-DE2zjFNK.js","/assets/layout-jOk9b5V8.js","/assets/linear-DIGKr51f.js","/assets/list-empty-state-BtYay3Ic.js","/assets/load-error-state-Gc1oVwH8.js","/assets/marketing-page-30D0oCXr.js","/assets/master-CjHbornm.js","/assets/memory-BQ3Ab3G3.js","/assets/mermaid.core-Dhp9LwY_.js","/assets/migrate-DWqfvU5Q.js","/assets/mindmap-definition-YA3MSWOX-BNOggDxq.js","/assets/mobile-slides-view-BIGWJZpS.js","/assets/moderation-CCS96_sE.js","/assets/not-found-page-jpn_u-2R.js","/assets/notes-detail-CtAzyvWc.js","/assets/notes-editor-engine-DUIkXLNU.js","/assets/notes-toolbar-DLMPzSRE.js","/assets/notes-view-CgWMpZfj.js","/assets/ordinal-zLh8X1Yk.js","/assets/page-C2pOsEr7.js","/assets/page-CDTDS9RV.js","/assets/page-LIJ2xhXr.js","/assets/page-ZWBDIAj-.js","/assets/page-aN0lifuA.js","/assets/page-title-bnAFZUaK.js","/assets/page-uTJiMo6C.js","/assets/pdf-CUo_neIc.js","/assets/pdf-CpTL2nvb.js","/assets/pdf-actions-HrTsY485.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-p2HRPxGx.js","/assets/pieDiagram-E7YTZNPT-CG2j_XpI.js","/assets/pivot-editor-panel-0wcokQha.js","/assets/platform-CC3B5cCx.js","/assets/popover-DlMQTbUU.js","/assets/pptx-actions-CZ69aFjD.js","/assets/preview-surface-CR5WbTuF.js","/assets/profile-card-BmROUx6j.js","/assets/public-templates-D0fw-EVu.js","/assets/purify.es-DuqCneSW.js","/assets/quadrantDiagram-AXDQQJYC-DONIWncM.js","/assets/radio-group-D9__bxt0.js","/assets/railroadDiagram-O6MQD6OU-BfNswQbk.js","/assets/report-queue-3AMsyz4P.js","/assets/requirementDiagram-BXWQKSXE-buLwa5tp.js","/assets/revision-preview-CrukNuOw.js","/assets/ruler-backdrop-C5qs3l0d.js","/assets/sankeyDiagram-P5KCCOFB-CAjiQIJ5.js","/assets/scroll-behavior-BbYD3NfU.js","/assets/section-BwyxkGuW.js","/assets/section-head-DsGla_hO.js","/assets/select-CRMJBgVT.js","/assets/send-to-chat-Cs9EJNTk.js","/assets/send-to-chat-items-sjskmc2w.js","/assets/separator-CeDQx9TC.js","/assets/sequenceDiagram-WJ2MYXX4-CXuWiEB3.js","/assets/shape-CZ6TbgWO.js","/assets/share-links-CiGjCxuZ.js","/assets/shared-document-fXsbRtmZ.js","/assets/sheet-core-CY8xEU_T.js","/assets/sheet-formula-eval-LRX1Xsri.js","/assets/sheet-formula-parser-CE8zA5ys.js","/assets/sheet-import-actions-leeIa3eD.js","/assets/sheet-view-DCSmt3ig.js","/assets/shortcuts-help-dialog-BrFGR1l6.js","/assets/side-panel-layout-BAuwMBYs.js","/assets/site-header-BW64s2n9.js","/assets/site-pages-CJkYFLSz.js","/assets/sizeCapture-INFHLROL-DDdaELnO.js","/assets/skeleton-D1mDsgQE.js","/assets/slider-T8G1MfC8.js","/assets/slides-detail-9f8Ao2tp.js","/assets/slides-editor-engine-saqS1gJY.js","/assets/slides-image-input-B8sKIkN3.js","/assets/slides-view-jyzHHeyF.js","/assets/stateDiagram-D77RDMKH-CNWWGipT.js","/assets/stateDiagram-v2-MP3YSRHH-DIhp4wtB.js","/assets/string-8sYi7Riw.js","/assets/swimlanes-42K2YHIH-BDJZ5fGX.js","/assets/swimlanesDiagram-VR7AAH4N-DN9rHbiD.js","/assets/switch-pDIQ50eB.js","/assets/table-DOW_GrgU.js","/assets/table-grid-picker-Bjh0D49G.js","/assets/tabs-DFKGbiHR.js","/assets/template-category-items-BM3551ka.js","/assets/template-gallery-MWir0A7m.js","/assets/template-landing-aXSCs37G.js","/assets/template-review-queue-AHpFl9zB.js","/assets/templates-DvKqKwED.js","/assets/text-edit-section-DXhvvx7K.js","/assets/textarea-DxWq-q1V.js","/assets/theme-panel-B-m1kdZB.js","/assets/thread-view-DaOXwZRw.js","/assets/time-DyvC4q1u.js","/assets/timeline-definition-24CTP7MA-BdNux_b6.js","/assets/toggle-Dj_Y92Rf.js","/assets/toolbar-ClvlQa_O.js","/assets/trash-page-CxzHXkoL.js","/assets/unread-dot-Brr_Pv61.js","/assets/upload-kind-DmzwMp1o.js","/assets/upload-queue-qSGVEO02.js","/assets/use-account-settings-C_OWBTZD.js","/assets/use-chat-Cw8QFczV.js","/assets/use-chat-badge-7dStDVRy.js","/assets/use-chat-stream-COKxsGCV.js","/assets/use-coarse-pointer-CF9XkgC_.js","/assets/use-discussion-signal-CZ2gtk5c.js","/assets/use-mobile-sheet-gestures-D36gtrK4.js","/assets/use-moderation-CX8w0-Pp.js","/assets/use-object-layer-Cmaxcmb1.js","/assets/use-presence-updater-CY4fMVPp.js","/assets/use-reveal-DmcXG2bV.js","/assets/use-revision-history-BMAriaga.js","/assets/use-send-to-chat-BBlWD_Ed.js","/assets/use-workspace-bots-B9YYy4Q7.js","/assets/use-workspace-members-BN9687dg.js","/assets/use-workspace-nav-items-C1DyORlU.js","/assets/vendor-app-Xp52gxKt.js","/assets/vendor-react-CIHCPtmn.js","/assets/vendor-ui-BM_Z_t9i.js","/assets/vendor-ui-history-AfGZDqZp.js","/assets/vendor-yorkie-BXDPDYhu.js","/assets/vennDiagram-4TSXK5OY-BxplU2s-.js","/assets/views-trend-chart-Ctx8DL02.js","/assets/wardleyDiagram-VM6X3IG4-ouTT5qdj.js","/assets/wb-button-C899oQSf.js","/assets/webhook-copy-Da9RgG6f.js","/assets/webhook-detail-page-p-0A4sUj.js","/assets/webhooks-section-B5HuDU4H.js","/assets/workspace-analytics-CU3rWGxz.js","/assets/workspace-documents-C6263IF4.js","/assets/workspace-home-C7F6hSSz.js","/assets/workspace-settings-CBt-J87i.js","/assets/workspace-templates-XnVI2h5W.js","/assets/xychartDiagram-S5SC5T6Z-BN6sNF6l.js","/assets/yield-2CkuDRuU.js","/assets/yorkie-array-remove-ChYSETht.js","/assets/yorkie-board-store-CcgZn0KS.js","/assets/yorkie-doc-store-DtgY2xtE.js","/assets/yorkie-plain-CVuogqIZ.js","/assets/yorkie-slides-store-CUvxV-uS.js","/assets/zoom-controller-Br7fTQzH.js"]};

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
