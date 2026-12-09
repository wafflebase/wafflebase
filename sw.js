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
const MANIFEST = {"version":"09fd5e42a48dbef5","base":"/","precache":["/assets/PrivateRoute-CgIf_QNr.js","/assets/chat-Cl7u0NAO.js","/assets/chat-cache-BjJW4VQZ.js","/assets/index-OPFBuAo3.js","/assets/index-iIXIBKW1.css","/assets/page-title-DYApA8zF.js","/assets/use-account-settings-DrVHamqK.js","/assets/use-chat-badge-B5Sf-ZKA.js","/assets/use-chat-stream-B9s4p3Is.js","/assets/vendor-app-Dra3AuvI.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-Dc5B7mkb.js","/assets/vendor-yorkie-CScUgnkS.js"],"assets":["/assets/AuthorAvatar-Bipo5Yku.js","/assets/CommentSidePanel-RbC8ynzp.js","/assets/CommentThreadCard-W3RsDHCk.js","/assets/IconArrowDown-CSrXMLPa.js","/assets/IconArrowUp-Ii4-fNcw.js","/assets/IconBorderAll-CnSjYBFc.js","/assets/IconBrush-BG0auYC0.js","/assets/IconCalendar-ZlG5LpBl.js","/assets/IconChevronDown-DIejnz46.js","/assets/IconChevronRight-BFpzhlTl.js","/assets/IconChevronUp-Bvh_sjT4.js","/assets/IconCopy-Cb4eqEWd.js","/assets/IconCut-BVMAGzQt.js","/assets/IconDots-BiKornKa.js","/assets/IconDotsVertical-DAyn9fhZ.js","/assets/IconDownload-CveiUKJU.js","/assets/IconExternalLink-urVaom7p.js","/assets/IconEye-fBRBIU9l.js","/assets/IconEyeOff-C0ccm5wI.js","/assets/IconHash-pnPpvlxD.js","/assets/IconLink-0HtVKwkH.js","/assets/IconList-DS_TW0gi.js","/assets/IconListCheck-C1edyAZP.js","/assets/IconLock-CVnZMFvX.js","/assets/IconMessagePlus-CQCmhy3N.js","/assets/IconPalette-DI9Mds0H.js","/assets/IconPencil-CT2ITG02.js","/assets/IconPlayerPlay-NUHTDPlv.js","/assets/IconPlus-DbKeBBLD.js","/assets/IconRowInsertTop-B7BxJiW3.js","/assets/IconStrikethrough-CzHzlZTq.js","/assets/IconTable-DbdmNwyQ.js","/assets/IconTrash-DslfpNEt.js","/assets/IconUser-C27ORZmU.js","/assets/IconUsers-QC8oH8iQ.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-Cz_zk1Yz.js","/assets/PrivateRoute-CgIf_QNr.js","/assets/abnfDiagram-VCTEODGH-BRPmmQfQ.js","/assets/alert-dialog-CoZeioEF.js","/assets/analytics-BMjTVqXD.js","/assets/apply-imported-content-CCQQpbKL.js","/assets/arc-DwrLx5se.js","/assets/architectureDiagram-5GKGNRK7-Dtc3d2Hq.js","/assets/avatar--B8Y9Ylb.js","/assets/avatar-stack-DivFyBpl.js","/assets/badge-CGQro3SU.js","/assets/band-fKh28Czc.js","/assets/band-numerics-DtnwMPsN.js","/assets/bar-chart-renderer-D-oUrmjf.js","/assets/blockDiagram-I7D4REHJ-CDrvgPzA.js","/assets/board-detail-Bw583YHv.js","/assets/board-document-mq8iZOxJ.js","/assets/board-export-6ihCh1PE.js","/assets/board-follow-bridge-DhlxbHHa.js","/assets/board-view-Dhk66b-j.js","/assets/brand-ground-D36RjbU6.js","/assets/brand-notice-DuJ0CeW7.js","/assets/c4Diagram-7LVT6UL2-yYTZ8uXT.js","/assets/channel-pOKewMn8.js","/assets/chart-D3kS8v5K.js","/assets/chart-editor-panel-CETx1ltj.js","/assets/chart-object-layer-uTI-hilo.js","/assets/chat-Cl7u0NAO.js","/assets/chat-anchor-C34tEVlL.js","/assets/chat-cache-BjJW4VQZ.js","/assets/chat-page-DUE7oHbP.js","/assets/chat-panel-YRAa-B5M.js","/assets/chat-panel-context-xPSJbGgJ.js","/assets/chat-panel-slot-C5okg3Go.js","/assets/checkbox-DzCpB9aQ.js","/assets/chunk-2Q5K7J3B-Duk9to9Z.js","/assets/chunk-5VM5RSS4-BkH0ScN_.js","/assets/chunk-F27PBJKO-7zW1VbTV.js","/assets/chunk-IMKFNOWR-DLx4W_ut.js","/assets/chunk-JWPE2WC7-DB7z-Tls.js","/assets/chunk-POPQ4Y6H-PKR4e_Rj.js","/assets/chunk-SVP7TREG-9OOQmn0l.js","/assets/chunk-TICWLB2K-2iQ4U3Oy.js","/assets/chunk-XXDRQBXY-vbdeBfuT.js","/assets/classDiagram-ZZMXUADV-DwscwKmn.js","/assets/classDiagram-v2-VYDZK3BY-DNqEQSoY.js","/assets/code-language-packs-Bb-Rdud1.js","/assets/color-swatch-button-DOgPYBRQ.js","/assets/conditional-format-panel-3PuYBzG7.js","/assets/context-menu-Bj3NwhEC.js","/assets/copy-demo-page-CBwIZk-2.js","/assets/cose-bilkent-JH36ORCC-BiYEvouL.js","/assets/cynefin-OW5HDTMX-DLZXaIj6.js","/assets/cynefinDiagram-5FMLGOSQ-BA8EJKw1.js","/assets/cytoscape.esm-BkiEEj3W.js","/assets/dagre-GXQ25YYZ-BV2-6PeK.js","/assets/data-validation-panel-CbH8JlHh.js","/assets/datasource-dialog-BQRfWHhM.js","/assets/datasource-selector-q-UZ3Sk2.js","/assets/datasource-view-BMISzldY.js","/assets/datasources-hKa_PQkU.js","/assets/date-cell-enb4_Fo_.js","/assets/date-format-preference-XnDQXZGn.js","/assets/default-light-DSavBAML.js","/assets/defaultLocale-B5s4GzU9.js","/assets/diagram-S7CK7UJ4-cxg9ZZ60.js","/assets/diagram-UQ7AKVKN-7-V2RT0e.js","/assets/diagram-VSXAHHWV-WkYvUwmX.js","/assets/diagram-VX7I27RA-C6Bcx_NU.js","/assets/diagram-Z3DM3KII-CxFZOsdh.js","/assets/docs-detail-QEWgrH1o.js","/assets/docs-formatting-toolbar-jPvOzbTK.js","/assets/document-analytics-EPJY_GFK.js","/assets/document-detail-DBk78AnM.js","/assets/document-link-CkKEMbA-.js","/assets/document-list-eslgc9ip.js","/assets/document-list-utils-D5g3i9af.js","/assets/document-type-meta-BRkdsQ2k.js","/assets/documents-Cx02sf9R.js","/assets/docx-actions-B4e0Cf7S.js","/assets/download-file-So1uRs-I.js","/assets/dropdown-menu-DZkYTa7h.js","/assets/ebnfDiagram-PWID7BFC-CEE4rubv.js","/assets/emoji-picker-Cp287o4k.js","/assets/en_US-BFixbRZa.js","/assets/en_US-Cu_VOD08.js","/assets/erDiagram-RLTQ6QDP-C22VIjtw.js","/assets/export-utils-D0jM7HZW.js","/assets/file-detail-Dw37YA93.js","/assets/file-meta-D9OjBd5Y.js","/assets/fit-to-content-OUxvFC3P.js","/assets/flowDiagram-HODETNUW-CG-UISrf.js","/assets/folders-8jubcEPs.js","/assets/font-catalog.full-B6RIu-W0.js","/assets/font-files.data-DYiLiEwh.js","/assets/font-size-picker-osRsRkGj.js","/assets/footer-NTTrcNA2.js","/assets/ganttDiagram-EL5Y4UJY-DBf26UeR.js","/assets/generic-file-view-Cxpb_1vE.js","/assets/gitGraphDiagram-WWUBYQGX-CzV1mxiI.js","/assets/group-channels-CpWrjh68.js","/assets/history-panel-BJ4c-XIY.js","/assets/image-cache-D1N9p-Fo.js","/assets/image-object-layer-ClrfrshR.js","/assets/image-upload-CEt9qRVN.js","/assets/index-6i12a9f6.js","/assets/index-DjDQRA0D.js","/assets/index-Du2nXHCt.js","/assets/index-OPFBuAo3.js","/assets/index-iIXIBKW1.css","/assets/index-jcKzExAD.js","/assets/infoDiagram-27XIBGKW-BcCIGPT_.js","/assets/init-V93U5Ve0.js","/assets/input-DHkn6yEz.js","/assets/invite-accept-CUHvUo16.js","/assets/ios-shell-DNVQJzuw.js","/assets/ishikawaDiagram-5VMMS53U-DCpP00j4.js","/assets/journeyDiagram-3NMN7TZE-2Q0XrIFT.js","/assets/kanban-definition-UXKFOSKX-CaDvLrkP.js","/assets/katex-42pIM-D0.js","/assets/label-D6LtYPgv.js","/assets/lakehouse-feature-DV_weYg6.js","/assets/last-section-BjJUWWJC.js","/assets/layout-Dh5Vc2jC.js","/assets/layout-jLWt7eoD.js","/assets/linear-CDAfDCw8.js","/assets/list-empty-state-_wmbxIkv.js","/assets/load-error-state-BDUSELPq.js","/assets/marketing-page-tPg6OICX.js","/assets/master-BIGu4LTP.js","/assets/memory-D5AwdiBJ.js","/assets/mermaid.core-BwSoZyKU.js","/assets/migrate-C8Rq5myg.js","/assets/mindmap-definition-YA3MSWOX-BdWdYtj8.js","/assets/mobile-slides-view-B2RM23fd.js","/assets/moderation-CVuRaZnn.js","/assets/not-found-page-ChVX8J13.js","/assets/notes-detail-B_3efdUV.js","/assets/notes-editor-engine-CqcfKesw.js","/assets/notes-toolbar-B-EbRk5v.js","/assets/notes-view-CylLNWVo.js","/assets/ordinal-Co5VFUv_.js","/assets/page-B8ZqvQmt.js","/assets/page-BQDVUoOG.js","/assets/page-BiXwNtw7.js","/assets/page-S_Oq-SCz.js","/assets/page-lGIDqiar.js","/assets/page-title-DYApA8zF.js","/assets/page-zHnIV3cC.js","/assets/pdf-CVg6rHJZ.js","/assets/pdf-D9QnBCT7.js","/assets/pdf-actions-CLXOamfT.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-TL2GZrHl.js","/assets/pieDiagram-E7YTZNPT-C2Zz5sWK.js","/assets/pivot-editor-panel-BRjWHdmd.js","/assets/platform-CEW9VAeJ.js","/assets/popover-DN2OJcKi.js","/assets/pptx-actions-BCcfpkjA.js","/assets/preview-surface-DB9nVvWW.js","/assets/profile-card-Bp3vizyI.js","/assets/public-templates-D6S7OmlT.js","/assets/purify.es-BEok1DAW.js","/assets/quadrantDiagram-AXDQQJYC-DzVVNVyl.js","/assets/radio-group-3KesxTlV.js","/assets/railroadDiagram-O6MQD6OU-_bQlsJ6I.js","/assets/report-queue-0ldWF4dE.js","/assets/requirementDiagram-BXWQKSXE-XsUTwSs6.js","/assets/revision-preview-BgfYQ_SE.js","/assets/ruler-backdrop-h1EAL8xW.js","/assets/sankeyDiagram-P5KCCOFB-CS_Me3HS.js","/assets/scroll-behavior-CfQP4dxo.js","/assets/section-CLlO6IHD.js","/assets/section-head-CypR-sew.js","/assets/select-CQ2gqztg.js","/assets/send-to-chat-ClmNl8cd.js","/assets/send-to-chat-items-eemvpbCE.js","/assets/separator-C3xmhdEK.js","/assets/sequenceDiagram-WJ2MYXX4-DfBIqNSW.js","/assets/shape-B80GtEFJ.js","/assets/share-links-D_8wvnj3.js","/assets/shared-document-v_YcBz_3.js","/assets/sheet-core-CXK9bldj.js","/assets/sheet-formula-eval-DcTQ2tzl.js","/assets/sheet-formula-parser-Dk8EVV5D.js","/assets/sheet-import-actions-Jo4vSoBf.js","/assets/sheet-view-uPdw6x-r.js","/assets/shortcuts-help-dialog-6Prd9xeC.js","/assets/side-panel-layout-T9JOklVn.js","/assets/site-header-Y5wefchL.js","/assets/site-pages-CqWokXkq.js","/assets/sizeCapture-INFHLROL-CuYneVdD.js","/assets/skeleton-vVG-O-Ix.js","/assets/slider-ChIcXhHf.js","/assets/slides-detail-16OaEQKp.js","/assets/slides-editor-engine-DzZeFuPI.js","/assets/slides-image-input-BUMkyLbl.js","/assets/slides-view-BPGdM8lg.js","/assets/stateDiagram-D77RDMKH-BlH854pR.js","/assets/stateDiagram-v2-MP3YSRHH--p8ELtBT.js","/assets/string-Soed2ezU.js","/assets/swimlanes-42K2YHIH-CX2JSjEv.js","/assets/swimlanesDiagram-VR7AAH4N-CS_QqRvY.js","/assets/switch-Bbc3Lk2j.js","/assets/table-B3FmOtBS.js","/assets/table-grid-picker-Ccsv-JZu.js","/assets/tabs-BtpwPQGP.js","/assets/template-category-items-BmT5RGoF.js","/assets/template-gallery-_ItEEavm.js","/assets/template-landing-0-EtfadV.js","/assets/template-review-queue-DT4cKc-v.js","/assets/templates-Nc2f1SuM.js","/assets/text-edit-section-Dao-NFeO.js","/assets/textarea-c5xaKztK.js","/assets/theme-panel-DBmp0Jg5.js","/assets/thread-view-BFDpm_dm.js","/assets/time-KG7V5VmM.js","/assets/timeline-definition-24CTP7MA-BjIMYn3z.js","/assets/toggle-BhVqgE0I.js","/assets/toolbar-Bm86C__p.js","/assets/trash-page-BRPDgX9Q.js","/assets/unread-dot-BZn5fy-l.js","/assets/upload-kind-CfK-_SSA.js","/assets/upload-queue-DKrcbDlm.js","/assets/use-account-settings-DrVHamqK.js","/assets/use-chat-1cjrQ-SE.js","/assets/use-chat-badge-B5Sf-ZKA.js","/assets/use-chat-stream-B9s4p3Is.js","/assets/use-coarse-pointer-tlwHvDRJ.js","/assets/use-discussion-signal-CzHl31Kj.js","/assets/use-mobile-sheet-gestures-C0SbpeBO.js","/assets/use-moderation-D7jTVbcL.js","/assets/use-object-layer-D0kFrTjn.js","/assets/use-presence-updater-Byoa3-UB.js","/assets/use-reveal-ChPatAyt.js","/assets/use-revision-history-WhwBksKh.js","/assets/use-send-to-chat-B1_u_emH.js","/assets/use-workspace-bots-RXPyt7ym.js","/assets/use-workspace-members-CjIAi5-L.js","/assets/use-workspace-nav-items-GoHSbocw.js","/assets/vendor-app-Dra3AuvI.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-Dc5B7mkb.js","/assets/vendor-ui-history-n2Xtf8Vy.js","/assets/vendor-yorkie-CScUgnkS.js","/assets/vennDiagram-4TSXK5OY-HW8MEMBL.js","/assets/views-trend-chart-CAggBEVO.js","/assets/wardleyDiagram-VM6X3IG4-BZbVR_lj.js","/assets/wb-button-DAr42swz.js","/assets/webhook-copy-EwRO-X7f.js","/assets/webhook-detail-page-TctiUAND.js","/assets/webhooks-section-KM0X8yl5.js","/assets/workspace-analytics-Dr40ZRqZ.js","/assets/workspace-documents-ClSr9LmB.js","/assets/workspace-home-Bx21KOUv.js","/assets/workspace-settings-DT1Ta8Qi.js","/assets/workspace-templates-PjG9RUsM.js","/assets/xychartDiagram-S5SC5T6Z-CxDKScj_.js","/assets/yield-Ck8uOiDY.js","/assets/yorkie-array-remove-BpW1lYRe.js","/assets/yorkie-board-store-DUrCG0de.js","/assets/yorkie-doc-store-iIa6xjHn.js","/assets/yorkie-plain-CcLb0xGe.js","/assets/yorkie-slides-store-Dx8Iojze.js","/assets/zoom-controller-CRq5xU1B.js"]};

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
