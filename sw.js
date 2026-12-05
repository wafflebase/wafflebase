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
const MANIFEST = {"version":"4fe8101813f3471e","base":"/","precache":["/assets/PrivateRoute-CX2BKXhX.js","/assets/chat-BOqT_mQJ.js","/assets/chat-cache-M2kz6HZp.js","/assets/index-CT_rK6pc.js","/assets/index-FWKOt8Nf.css","/assets/page-title-bnAFZUaK.js","/assets/use-account-settings-BR6eLJR3.js","/assets/use-chat-badge-YwAQb6y7.js","/assets/use-chat-stream-Dl4HtYa1.js","/assets/vendor-app-hM5uIuzZ.js","/assets/vendor-react-mBXy0zzs.js","/assets/vendor-ui-BSywU_zj.js","/assets/vendor-yorkie-DpFuDPDx.js"],"assets":["/assets/AuthorAvatar-C2KfczCf.js","/assets/CommentSidePanel-CdEO8fZn.js","/assets/CommentThreadCard-FduzmPFn.js","/assets/IconArrowDown-CeQoG4rh.js","/assets/IconArrowUp-2FugyL27.js","/assets/IconBorderAll-DbyljSt_.js","/assets/IconBrush-DaNlhC1t.js","/assets/IconCalendar-DE2MWLwA.js","/assets/IconChevronDown-DclN0PD4.js","/assets/IconChevronRight-DZeCv2He.js","/assets/IconChevronUp-GbZi_ZHU.js","/assets/IconCut-BFNcgqoU.js","/assets/IconDots-DZC8YiCQ.js","/assets/IconDotsVertical-GMXnlRnl.js","/assets/IconDownload-DHrfV_f5.js","/assets/IconExternalLink-BhXn7gTH.js","/assets/IconEye-3ISL_v-v.js","/assets/IconEyeOff-CGiF5yQm.js","/assets/IconFileTypePdf-CxsMUS67.js","/assets/IconHash-DpLO1F5Z.js","/assets/IconLink-MQCjU_tF.js","/assets/IconList-BZczdmsq.js","/assets/IconListCheck-Cl-0uBDz.js","/assets/IconLock-CtpWaHZV.js","/assets/IconMessagePlus-BDUfiSLh.js","/assets/IconPalette-ldF__n0M.js","/assets/IconPencil-BxvonP3n.js","/assets/IconPlayerPlay-BTpyPycv.js","/assets/IconPlus-CcTVt8Bu.js","/assets/IconRowInsertTop-DbzpImWu.js","/assets/IconStrikethrough-DNkvKzPe.js","/assets/IconTable-BPmRnwlz.js","/assets/IconTrash-DV7vbfvL.js","/assets/IconUser-jTqo2EUa.js","/assets/IconX-CUIdfdlG.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-B1AlBGxk.js","/assets/PrivateRoute-CX2BKXhX.js","/assets/abnfDiagram-VCTEODGH-BVcCeLBu.js","/assets/alert-dialog-BKHf3dVL.js","/assets/analytics-CyNL8f4y.js","/assets/apply-imported-content-CGoLpFtg.js","/assets/arc-Du_btXQA.js","/assets/architectureDiagram-5GKGNRK7-D_Kl7bf-.js","/assets/avatar-Zay_cAKO.js","/assets/avatar-stack-jgtiW23W.js","/assets/badge-B4jSyLgZ.js","/assets/band-HKkCKSx4.js","/assets/band-numerics-CTZrKHU0.js","/assets/bar-chart-renderer-CrHbN5VM.js","/assets/blockDiagram-I7D4REHJ-Hw6Z5HeT.js","/assets/board-detail-yu3g8jxI.js","/assets/board-document-BPnCpk1q.js","/assets/board-export-B7mOqC6O.js","/assets/board-follow-bridge-BfaiQ1W2.js","/assets/board-view-WuruPH-O.js","/assets/brand-ground-cDh-2s0a.js","/assets/brand-notice-CWvAgLha.js","/assets/c4Diagram-7LVT6UL2-D5PXGLdv.js","/assets/channel-BrmBQ8jh.js","/assets/chart-C9UphmDS.js","/assets/chart-editor-panel-BLD1dmgC.js","/assets/chart-object-layer-ClPXnOu1.js","/assets/chat-BOqT_mQJ.js","/assets/chat-anchor-GKOSwpMm.js","/assets/chat-cache-M2kz6HZp.js","/assets/chat-page-BTKDvYoV.js","/assets/chat-panel-Bp972EIq.js","/assets/chat-panel-context-Nd9YvGEp.js","/assets/chat-panel-slot-J6ej-36x.js","/assets/checkbox-BXR0nrnp.js","/assets/chunk-2Q5K7J3B-DWRl1DXw.js","/assets/chunk-5VM5RSS4-Cy9asTP2.js","/assets/chunk-F27PBJKO-CPmfliMy.js","/assets/chunk-IMKFNOWR-BWKei_e9.js","/assets/chunk-JWPE2WC7-DU43tBPd.js","/assets/chunk-POPQ4Y6H-UE2b0cjW.js","/assets/chunk-SVP7TREG-ySb5F0Vb.js","/assets/chunk-TICWLB2K-C_DR1E5Q.js","/assets/chunk-XXDRQBXY-hJ78md4y.js","/assets/classDiagram-ZZMXUADV-BXe0e-rX.js","/assets/classDiagram-v2-VYDZK3BY-DUA8C8j0.js","/assets/code-language-packs-Dn-PD49y.js","/assets/color-swatch-button-CKI9UJcN.js","/assets/conditional-format-panel-DfsYruK9.js","/assets/context-menu-BZYk2Le_.js","/assets/cose-bilkent-JH36ORCC-JMl6Qf76.js","/assets/createReactComponent-HhCFkLiy.js","/assets/cynefin-OW5HDTMX-D9rdrULO.js","/assets/cynefinDiagram-5FMLGOSQ-CLWtLS8q.js","/assets/cytoscape.esm-DNWELjsA.js","/assets/dagre-GXQ25YYZ-DKrQozcy.js","/assets/data-validation-panel-B06quBkA.js","/assets/datasource-dialog-nsyirDq6.js","/assets/datasource-selector-BR6_zuUP.js","/assets/datasource-view-tfHBzvW3.js","/assets/datasources-CaxJG8KO.js","/assets/date-cell-I0ZsjNmB.js","/assets/date-format-preference-BBjxa0c-.js","/assets/default-light-BiYq_3uJ.js","/assets/defaultLocale-VYL60O5A.js","/assets/diagram-S7CK7UJ4-CgMxEdRv.js","/assets/diagram-UQ7AKVKN-DwM2Cq-5.js","/assets/diagram-VSXAHHWV-rEI1AMGh.js","/assets/diagram-VX7I27RA-CqQxbPfk.js","/assets/diagram-Z3DM3KII-DLHQUjy-.js","/assets/docs-detail-BIgkK2ks.js","/assets/docs-formatting-toolbar-BuFC0z8-.js","/assets/document-analytics-B7H9wqjg.js","/assets/document-detail-BOV90YqR.js","/assets/document-link-C127X1Eg.js","/assets/document-list-BShbChTR.js","/assets/document-list-utils-Bm4-SfNf.js","/assets/document-type-meta-DsJojc5P.js","/assets/documents-DakV5Tb2.js","/assets/docx-actions-C_svafVO.js","/assets/download-file-Bay1jHvT.js","/assets/dropdown-menu-9cDmghJJ.js","/assets/ebnfDiagram-PWID7BFC-B7_QVeTZ.js","/assets/emoji-picker-DWPHfZMg.js","/assets/en_US-Dzw7FEKu.js","/assets/en_US-ukuX07W0.js","/assets/erDiagram-RLTQ6QDP-9NyPYmRc.js","/assets/export-utils-rDaFr4lg.js","/assets/file-detail-C4f2xTpW.js","/assets/file-meta-CpzPhQz8.js","/assets/fit-to-content-DHYM8Si8.js","/assets/flowDiagram-HODETNUW-EIqhLqvX.js","/assets/folders-Cdg2KHcR.js","/assets/font-catalog.full-CdPAPyY9.js","/assets/font-files.data-B65Linad.js","/assets/font-size-picker-zB_lm8u7.js","/assets/footer-DmUPZsiW.js","/assets/ganttDiagram-EL5Y4UJY-z-khtliv.js","/assets/generic-file-view-BSQJ7Gk0.js","/assets/gitGraphDiagram-WWUBYQGX-B6V9s2NW.js","/assets/group-channels-DLVQjB_l.js","/assets/history-panel-BkIwVUW2.js","/assets/image-cache-CCup41Oj.js","/assets/image-object-layer-x9LRnSDd.js","/assets/image-upload-DSEMQCAW.js","/assets/index-1jH-fo-V.js","/assets/index-BAm4pOTJ.js","/assets/index-CT_rK6pc.js","/assets/index-DbwcwzE4.js","/assets/index-Dtkpox-H.js","/assets/index-FWKOt8Nf.css","/assets/infoDiagram-27XIBGKW-C5yB5Y5j.js","/assets/init-Ci81MKL9.js","/assets/input-DRhvZYS2.js","/assets/invite-accept-CrG7DjNS.js","/assets/ishikawaDiagram-5VMMS53U-hf7evsbl.js","/assets/journeyDiagram-3NMN7TZE-wiA45uj7.js","/assets/kanban-definition-UXKFOSKX-DMQfmcQs.js","/assets/katex-wiD0lAuA.js","/assets/label--ApUFkXb.js","/assets/lakehouse-feature-DppnHNWx.js","/assets/last-section-Du-MLOSM.js","/assets/layout-BFOYSLFf.js","/assets/layout-DvDwrTLO.js","/assets/linear-DIGKr51f.js","/assets/list-empty-state-CyZBs76Z.js","/assets/load-error-state-V1dYZyfr.js","/assets/marketing-page-D9A8fG82.js","/assets/master-CjHbornm.js","/assets/memory-wUG-4e6V.js","/assets/mermaid.core-FJcdZ2fz.js","/assets/migrate-oaF8ySS1.js","/assets/mindmap-definition-YA3MSWOX-QjUXr40B.js","/assets/mobile-slides-view-DFpZzfeR.js","/assets/moderation-DtLdGa0Z.js","/assets/not-found-page-CMdoom_B.js","/assets/notes-detail-DjYhOFzs.js","/assets/notes-editor-engine-VWHbrDMU.js","/assets/notes-toolbar-CVWmN4oh.js","/assets/notes-view-SBdcAsVz.js","/assets/ordinal-zLh8X1Yk.js","/assets/page-B848xq2e.js","/assets/page-Bp0AQ25D.js","/assets/page-ByDhSjte.js","/assets/page-ColdVWVR.js","/assets/page-DaBZFj3L.js","/assets/page-DfSqjVVs.js","/assets/page-title-bnAFZUaK.js","/assets/pdf-CUo_neIc.js","/assets/pdf-YWB_mFoy.js","/assets/pdf-actions-D_Vt--1W.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-hoLVEne-.js","/assets/pieDiagram-E7YTZNPT-B0SHNg8z.js","/assets/pivot-editor-panel-BIEE9VEI.js","/assets/platform-CC3B5cCx.js","/assets/popover-CT7ze7W4.js","/assets/pptx-actions-Bhk5N4KE.js","/assets/preview-surface-DaHTo-Qu.js","/assets/profile-card-poQ8e8pY.js","/assets/public-templates-C5_xnqL_.js","/assets/purify.es-DuqCneSW.js","/assets/quadrantDiagram-AXDQQJYC-Dzez2YR5.js","/assets/radio-group-DRA_PgUY.js","/assets/railroadDiagram-O6MQD6OU-C9a9_86z.js","/assets/report-queue-D_XSDC3z.js","/assets/requirementDiagram-BXWQKSXE-BQP99JDI.js","/assets/revision-preview-Drdhrs0-.js","/assets/ruler-backdrop-849LzDzF.js","/assets/sankeyDiagram-P5KCCOFB-8GDihg1s.js","/assets/scroll-behavior-BbYD3NfU.js","/assets/section-head-Dl1oDx2_.js","/assets/section-yQTkcNsZ.js","/assets/select-ChdNi_y3.js","/assets/send-to-chat-Dllhpnw2.js","/assets/send-to-chat-items-D5DoaiSK.js","/assets/separator-ClyytwAh.js","/assets/sequenceDiagram-WJ2MYXX4-D8n3WnZ7.js","/assets/shape-CFhb2orH.js","/assets/share-links-BDFEphNN.js","/assets/shared-document-Bw8S36H0.js","/assets/sheet-core-BuBFOQz1.js","/assets/sheet-formula-eval-D6zGMr3U.js","/assets/sheet-formula-parser-BQ6eocok.js","/assets/sheet-import-actions-CVsDFdiJ.js","/assets/sheet-view-Drdd_L41.js","/assets/shortcuts-help-dialog-BTtjf5pe.js","/assets/side-panel-layout-DoWT7G4c.js","/assets/site-header-Cqd-C8So.js","/assets/site-pages-CJkYFLSz.js","/assets/sizeCapture-INFHLROL-tV1ZZ5kz.js","/assets/skeleton-BEGI2E7v.js","/assets/slider-ATknDzBJ.js","/assets/slides-detail-iksxfEnC.js","/assets/slides-editor-engine-0nHMdMg-.js","/assets/slides-image-input-FigPCrv9.js","/assets/slides-view-DGjV_t54.js","/assets/stateDiagram-D77RDMKH-D4T8p2Hw.js","/assets/stateDiagram-v2-MP3YSRHH-DYmcvMx2.js","/assets/string-8sYi7Riw.js","/assets/swimlanes-42K2YHIH-C8ug1dKO.js","/assets/swimlanesDiagram-VR7AAH4N-nUW_-ZNB.js","/assets/switch-DbKEnIym.js","/assets/table-DP7Th2iV.js","/assets/table-grid-picker-Bl32hylx.js","/assets/tabs-jRE5gJ_V.js","/assets/template-category-items-X5UHRts5.js","/assets/template-gallery-B6lWHIWu.js","/assets/template-landing-CQ_0hLbu.js","/assets/template-review-queue-DXIaocO6.js","/assets/templates-DOUmbOA1.js","/assets/text-edit-section-JdQkbv0l.js","/assets/textarea-2ImJXOWb.js","/assets/theme-panel-TuIoN4up.js","/assets/thread-view-CxsBf8BJ.js","/assets/time-DyvC4q1u.js","/assets/timeline-definition-24CTP7MA-Ggpkk2a-.js","/assets/toggle-B-KnC2_r.js","/assets/toolbar-CwXo3tze.js","/assets/trash-page-lkbHUFv9.js","/assets/unread-dot-D3BAxsrP.js","/assets/upload-kind-DmzwMp1o.js","/assets/upload-queue-CuZgsaZu.js","/assets/use-account-settings-BR6eLJR3.js","/assets/use-chat-CL4bll90.js","/assets/use-chat-badge-YwAQb6y7.js","/assets/use-chat-stream-Dl4HtYa1.js","/assets/use-coarse-pointer-2jrNA8Ot.js","/assets/use-discussion-signal-D_TH_9Yn.js","/assets/use-mobile-sheet-gestures-Bb3azcyh.js","/assets/use-moderation-9vaGMl7r.js","/assets/use-object-layer-CvI6CLf0.js","/assets/use-presence-updater-BfmPswWy.js","/assets/use-reveal-DqG3ckIM.js","/assets/use-revision-history-CoTC-m_a.js","/assets/use-send-to-chat-DrYg5NCx.js","/assets/use-workspace-bots-Clhhlyy_.js","/assets/use-workspace-members-Di9fj5rn.js","/assets/use-workspace-nav-items-BhE0iVR7.js","/assets/vendor-app-hM5uIuzZ.js","/assets/vendor-react-mBXy0zzs.js","/assets/vendor-ui-BSywU_zj.js","/assets/vendor-ui-history-Cox37BYL.js","/assets/vendor-yorkie-DpFuDPDx.js","/assets/vennDiagram-4TSXK5OY-CGkD4vSR.js","/assets/views-trend-chart-BF9C9Ila.js","/assets/wardleyDiagram-VM6X3IG4-DCvcY3SK.js","/assets/wb-button-Bv8dGZAR.js","/assets/webhook-copy-Da9RgG6f.js","/assets/webhook-detail-page-BMwKWRmb.js","/assets/webhooks-section-CGuohXI0.js","/assets/workspace-analytics-BHvuyjp-.js","/assets/workspace-documents-CiPbNOnP.js","/assets/workspace-home-CvbEF1xO.js","/assets/workspace-settings-BcwNaTAe.js","/assets/workspace-templates-CgtVBjqB.js","/assets/xychartDiagram-S5SC5T6Z-UMwBkHeB.js","/assets/yield-2CkuDRuU.js","/assets/yorkie-array-remove-BifMeySt.js","/assets/yorkie-board-store-BMld6l3t.js","/assets/yorkie-doc-store-D8SIaamQ.js","/assets/yorkie-plain-CVuogqIZ.js","/assets/yorkie-slides-store-C3CtwR5E.js","/assets/zoom-controller-Br7fTQzH.js"]};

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
