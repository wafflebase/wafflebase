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
const MANIFEST = {"version":"b39272a58e0558b5","base":"/","precache":["/assets/PrivateRoute-DRIgoqGz.js","/assets/analytics-BxwMEsuQ.js","/assets/chat-cache-B0jAArRW.js","/assets/chat-gV0PmipQ.js","/assets/index-D_8jxpUx.css","/assets/index-_zFZYjAY.js","/assets/ios-shell-EXCwsQZo.js","/assets/page-title-DmvD-BQF.js","/assets/use-account-settings-BML9mbK0.js","/assets/use-chat-badge-0-P1xdXG.js","/assets/use-chat-stream-gDO_Xmc_.js","/assets/use-view-analytics-jlTsph63.js","/assets/vendor-app-D-FtMPD8.js","/assets/vendor-react-DWL0rhHw.js","/assets/vendor-ui-BSM7Y0sc.js","/assets/vendor-yorkie-DMEbHJC9.js"],"assets":["/assets/AuthorAvatar-DiHbXlYH.js","/assets/CommentSidePanel-D5tIeTvH.js","/assets/CommentThreadCard-Dlg94wWq.js","/assets/IconAlertTriangle-BMJESdX7.js","/assets/IconArrowDown-CSuV82P1.js","/assets/IconArrowUp-CxhugfV7.js","/assets/IconBorderAll-DK5SOlqf.js","/assets/IconBrush-BZP3oODn.js","/assets/IconCalendar-CJn1SiSg.js","/assets/IconChevronRight-ChtQvVGh.js","/assets/IconChevronUp-p6pphKMR.js","/assets/IconCopy-BOTr44p7.js","/assets/IconCut-CNZS2E3D.js","/assets/IconDots-CxzwWrq5.js","/assets/IconDotsVertical-CyLKJhXG.js","/assets/IconDownload-HIMKJDfr.js","/assets/IconExternalLink-KnDcjOeS.js","/assets/IconEye-DiJu9ecV.js","/assets/IconEyeOff-CV-lZD9C.js","/assets/IconHash-DPYdcoV9.js","/assets/IconLink-DxKorcxk.js","/assets/IconList-fVk0x37g.js","/assets/IconListCheck-_R6WVrBO.js","/assets/IconLock-D2R4rOm9.js","/assets/IconMessagePlus-BkF5gJgD.js","/assets/IconPalette-GSUCisus.js","/assets/IconPencil-_tRKAeQ6.js","/assets/IconPlayerPlay-CLJmHQmQ.js","/assets/IconPlus-CqgTrLhu.js","/assets/IconRowInsertTop-Dw1QlF4p.js","/assets/IconStrikethrough-BFv85109.js","/assets/IconTable-D0YMDH41.js","/assets/IconTrash-CoeAq-hQ.js","/assets/IconUser-BmxVPPNT.js","/assets/IconUsers-BoQSr83G.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-B9ZSUg_c.js","/assets/PrivateRoute-DRIgoqGz.js","/assets/abnfDiagram-VCTEODGH-D13PFhep.js","/assets/alert-dialog-CKVXVqVq.js","/assets/analytics-BxwMEsuQ.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-BkE9sHhv.js","/assets/arc-TYVocC5c.js","/assets/architectureDiagram-5GKGNRK7-DfMESZ8V.js","/assets/avatar-BnZoDKUT.js","/assets/avatar-stack-D4fpC769.js","/assets/badge-Dtj8jyMV.js","/assets/band-ZynggbW3.js","/assets/band-numerics-D2P2nDKL.js","/assets/bar-chart-renderer-BvdAt7Zi.js","/assets/blockDiagram-I7D4REHJ-Dz1EvXiK.js","/assets/board-detail-CTAyIcjY.js","/assets/board-document-UC05kliX.js","/assets/board-export-BBdqCuff.js","/assets/board-follow-bridge-Dir7zuMy.js","/assets/board-view-DyevqZs4.js","/assets/brand-ground-BqFVMxBR.js","/assets/brand-notice-C5FMjWE6.js","/assets/c4Diagram-7LVT6UL2-BJwWwIer.js","/assets/channel-exC4_ahD.js","/assets/chart-TK1D3fxD.js","/assets/chart-editor-panel-CBkSwNyc.js","/assets/chart-object-layer-DpuLfXQD.js","/assets/chat-anchor-Ph4RQ0FZ.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-B0jAArRW.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-gV0PmipQ.js","/assets/chat-page-Da3r-gZ7.js","/assets/chat-panel-DQsj9NAb.js","/assets/chat-panel-context-B3eYBMOd.js","/assets/chat-panel-slot-BUVRFXmV.js","/assets/checkbox-DgeRHZ7b.js","/assets/chunk-2Q5K7J3B-mvHPOklr.js","/assets/chunk-5VM5RSS4-ChvvayVK.js","/assets/chunk-F27PBJKO-C2Ctikvh.js","/assets/chunk-IMKFNOWR-DFue5yKx.js","/assets/chunk-JWPE2WC7-HutU2kqe.js","/assets/chunk-POPQ4Y6H-DUv0UjCh.js","/assets/chunk-SVP7TREG-wH-wKVLo.js","/assets/chunk-TICWLB2K-CBbkYCqS.js","/assets/chunk-XXDRQBXY-BiqQM7RS.js","/assets/classDiagram-ZZMXUADV-C9Wb4Jyn.js","/assets/classDiagram-v2-VYDZK3BY-CjsBvSHR.js","/assets/code-language-packs-YFuVDLa8.js","/assets/color-swatch-button-D3cDUozR.js","/assets/conditional-format-panel-CzNcxSBv.js","/assets/consent-page-CbkcMUBn.js","/assets/context-menu-Bswan2No.js","/assets/copy-demo-page-B46UchGR.js","/assets/cose-bilkent-JH36ORCC-CX1VdPF4.js","/assets/custom-emoji-dialog-BBC3zAb9.js","/assets/cynefin-OW5HDTMX-7P9KDnbY.js","/assets/cynefinDiagram-5FMLGOSQ-D0dx_O0C.js","/assets/cytoscape.esm-CVixWuSy.js","/assets/dagre-GXQ25YYZ-wuKAhGpE.js","/assets/data-validation-panel-g-5c3xUc.js","/assets/datasource-dialog-D_xOp1lD.js","/assets/datasource-selector-BSxn_Meu.js","/assets/datasource-view-CHSkpcth.js","/assets/datasources-B9uht5ro.js","/assets/date-cell-DWxawQ3W.js","/assets/date-format-preference-Duw6QtlF.js","/assets/default-light-CmFfzHID.js","/assets/defaultLocale-DM7orIuH.js","/assets/diagram-S7CK7UJ4-CWlXN08r.js","/assets/diagram-UQ7AKVKN-v45pJ67F.js","/assets/diagram-VSXAHHWV-DXcoz0yG.js","/assets/diagram-VX7I27RA-QQTTnU0A.js","/assets/diagram-Z3DM3KII-C8m3ZpfT.js","/assets/docs-detail-CJc84S5l.js","/assets/docs-formatting-toolbar-vgG5dXdC.js","/assets/document-analytics-CkAXeejO.js","/assets/document-detail-BlHxt5SB.js","/assets/document-link-CafmWYtj.js","/assets/document-list-BaURxoZ-.js","/assets/document-list-utils-DvtviR_R.js","/assets/document-thumbnail-BFpVn3jc.js","/assets/document-type-meta-BNcdeI-y.js","/assets/documents-CNoQmrm1.js","/assets/docx-actions-RqI5F0aW.js","/assets/dropdown-menu-0EI465To.js","/assets/ebnfDiagram-PWID7BFC-Vx2A_GzP.js","/assets/emoji-glyph-Cs5tvyd8.js","/assets/emoji-picker-DGdjNiEJ.js","/assets/en_US-B-qvauGZ.js","/assets/en_US-G7fa0NwX.js","/assets/erDiagram-RLTQ6QDP-HaYZMpYU.js","/assets/export-utils-C69prQDF.js","/assets/file-detail-Bo-gRoNy.js","/assets/file-meta-Bmk5rJ_p.js","/assets/files-B4k0BRgm.js","/assets/fit-to-content-CqcH6Vba.js","/assets/flowDiagram-HODETNUW-Buwf3rAL.js","/assets/folders-ShjF4tmF.js","/assets/font-catalog.full-DszIMwAY.js","/assets/font-files.data-Sch3CgH8.js","/assets/font-size-picker-hDDIaBSh.js","/assets/footer-8mu-34ok.js","/assets/ganttDiagram-EL5Y4UJY-BQvzdJmm.js","/assets/generic-file-view-DlqBtS4F.js","/assets/gitGraphDiagram-WWUBYQGX-BVhdPPi0.js","/assets/group-channels-CQwiY24w.js","/assets/history-panel-BmSdV4Ib.js","/assets/image-cache-Cz53jadk.js","/assets/image-object-layer-8PQGe2Sc.js","/assets/image-upload-B0fikK1B.js","/assets/index-C3gAps_V.js","/assets/index-D89_oucy.js","/assets/index-D_8jxpUx.css","/assets/index-Df31WKC3.js","/assets/index-DuHhuUsr.js","/assets/index-_zFZYjAY.js","/assets/infoDiagram-27XIBGKW-CgHJPo-6.js","/assets/init-DQdoQJSc.js","/assets/input-Bf0aIYXY.js","/assets/invite-accept-BXjagR7a.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-EXCwsQZo.js","/assets/ishikawaDiagram-5VMMS53U-CtgvoLJe.js","/assets/journeyDiagram-3NMN7TZE-6_29BEat.js","/assets/kanban-definition-UXKFOSKX-BlA8-g02.js","/assets/katex-WkdEcwu4.js","/assets/label-D9Ht6GDL.js","/assets/lakehouse-feature-BYNxWvk6.js","/assets/last-section-Cjyq5Vf-.js","/assets/layout-BtuKbILp.js","/assets/layout-CNJfcPR0.js","/assets/linear-DrJfM4gs.js","/assets/list-empty-state-C8J1MOVz.js","/assets/load-error-state-CcW4AM4n.js","/assets/marketing-page-DX8Mcutm.js","/assets/master-Di-WlrvK.js","/assets/memory-D905a3l3.js","/assets/mermaid.core-C5jKYl2B.js","/assets/migrate-Bf8ExMAI.js","/assets/mindmap-definition-YA3MSWOX-Bm1-1DYI.js","/assets/mobile-slides-view-B7TGmFMB.js","/assets/moderation-Dn07Xl19.js","/assets/not-found-page-B2A8BwN-.js","/assets/notes-detail-B8pBir7k.js","/assets/notes-editor-engine-NsQorE_F.js","/assets/notes-toolbar-COjJ1k_T.js","/assets/notes-zoom-Br3MNgTn.js","/assets/oauth-DKHARYhH.js","/assets/ordinal-CTWsD2zD.js","/assets/page-B-cVHuKq.js","/assets/page-C-jCsqfT.js","/assets/page-CF2GNsZP.js","/assets/page-Ceue2EqP.js","/assets/page-DNhaLU0a.js","/assets/page-UZIJhLrX.js","/assets/page-title-DmvD-BQF.js","/assets/pdf-BgMgo3yU.js","/assets/pdf-CHasarfc.js","/assets/pdf-actions-B4NuIQtb.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-CXt0B-Nr.js","/assets/pieDiagram-E7YTZNPT-BIXVXa_R.js","/assets/pivot-editor-panel-DZg0me-r.js","/assets/platform-DH2U7g8g.js","/assets/popover-BLg-3fLP.js","/assets/pptx-actions-bl4ONq08.js","/assets/preview-surface-X1HU60Rr.js","/assets/profile-card-CcIDzFIK.js","/assets/public-templates-koGOEq3s.js","/assets/purify.es-BFWeliX6.js","/assets/quadrantDiagram-AXDQQJYC-D-4YSU6r.js","/assets/radio-group-YsUWJZXV.js","/assets/railroadDiagram-O6MQD6OU-CbpadG5h.js","/assets/report-DqJUvAES.js","/assets/report-queue-DUCCNP9X.js","/assets/requirementDiagram-BXWQKSXE-nZA3iirX.js","/assets/revision-preview-B8qLX3ex.js","/assets/ruler-backdrop-CYqDUgxz.js","/assets/sankeyDiagram-P5KCCOFB-BeGSPAm4.js","/assets/scroll-behavior-CmrVe2p7.js","/assets/section-BjdhA3hU.js","/assets/section-head-BWDyCWDm.js","/assets/select-C8ckrkIn.js","/assets/send-to-chat-CXes3Hc3.js","/assets/separator-Cnj8pQTV.js","/assets/sequenceDiagram-WJ2MYXX4-DZcQ80ya.js","/assets/shape-CTicX3Ur.js","/assets/shape-object-layer-BqTQ2vTr.js","/assets/share-links-Dx29HzJ7.js","/assets/shared-document-BUzpYXjU.js","/assets/sheet-core-BYk9mL5C.js","/assets/sheet-formula-eval-DpSdXb_T.js","/assets/sheet-formula-parser-6ArcDzMM.js","/assets/sheet-import-actions-0uukT-j6.js","/assets/sheet-view-DxmKn1bK.js","/assets/shortcuts-help-dialog-7Vh3Jrzn.js","/assets/side-panel-layout-JtM6eOWa.js","/assets/site-header-CZSNIeKs.js","/assets/site-pages-2X1047fI.js","/assets/sizeCapture-INFHLROL-GnTGX6-e.js","/assets/skeleton--8xKJtT-.js","/assets/slider-Co-t33f2.js","/assets/slides-detail-CCPrxnrC.js","/assets/slides-editor-engine-DJ-x227x.js","/assets/slides-fit-chip-BzNx_EAu.js","/assets/slides-image-input-BYS5uwrn.js","/assets/slides-view-BM95Tcrs.js","/assets/slides-view-memory-BDFn1Y-G.js","/assets/stateDiagram-D77RDMKH-R_wZ3YrZ.js","/assets/stateDiagram-v2-MP3YSRHH-DjnukQHP.js","/assets/string-CtjZfPNh.js","/assets/swimlanes-42K2YHIH-HiR5RRD1.js","/assets/swimlanesDiagram-VR7AAH4N-Bia3MVez.js","/assets/switch-D6n7dfXp.js","/assets/table-grid-picker-BdTIcA-r.js","/assets/table-wx368KKS.js","/assets/tabs-DjknvTOk.js","/assets/template-category-items-CsUkyJZe.js","/assets/template-gallery-XtuegGyv.js","/assets/template-landing-D9BBOAQt.js","/assets/template-review-queue-CdgejxOY.js","/assets/templates-BrbPg_BR.js","/assets/text-edit-section-DLR5KZ4w.js","/assets/textarea-CMPm4Hs_.js","/assets/theme-panel-gmxbWjrt.js","/assets/theme-toggle-BwuFKHe_.js","/assets/thread-view-DnHnXHyk.js","/assets/thumbnails-BZFKjDTU.js","/assets/time-hBwuCwix.js","/assets/timeline-definition-24CTP7MA-BFIhFb6R.js","/assets/toggle-BLALqCLN.js","/assets/toolbar-Cu9ecFv5.js","/assets/trash-page-CMh-eRW6.js","/assets/unread-dot-Cev_gmlg.js","/assets/upload-kind-BUVadDG0.js","/assets/upload-panel-DfOXeTfJ.js","/assets/upload-queue-DPr-zLYm.js","/assets/use-account-settings-BML9mbK0.js","/assets/use-case-prompt-Bbu3FTB4.js","/assets/use-chat-badge-0-P1xdXG.js","/assets/use-chat-fBgjTUzV.js","/assets/use-chat-stream-gDO_Xmc_.js","/assets/use-coarse-pointer-mYYhMxne.js","/assets/use-discussion-signal-28JLnGs8.js","/assets/use-mobile-sheet-gestures-DSa_h7JR.js","/assets/use-moderation-Dw3y8mNF.js","/assets/use-object-layer-CydMj1WZ.js","/assets/use-presence-updater-BXFLPbIv.js","/assets/use-reveal-ugBC-QTU.js","/assets/use-revision-history-BmPVeidv.js","/assets/use-send-to-chat-D1QENRxz.js","/assets/use-thumbnail-auto-capture-BFlG_2jy.js","/assets/use-view-analytics-jlTsph63.js","/assets/use-workspace-members-CXIa0jtK.js","/assets/use-workspace-nav-items-BbtwOmAT.js","/assets/vendor-app-D-FtMPD8.js","/assets/vendor-jszip-BEAW_zP5.js","/assets/vendor-react-DWL0rhHw.js","/assets/vendor-ui-BSM7Y0sc.js","/assets/vendor-ui-history-DvopX8Np.js","/assets/vendor-yorkie-DMEbHJC9.js","/assets/vennDiagram-4TSXK5OY-s9hDZpMT.js","/assets/views-trend-chart-B5O6Lwo9.js","/assets/wardleyDiagram-VM6X3IG4-IQj_vwqH.js","/assets/wb-button-CVmRXHpy.js","/assets/webhook-copy-DqlXQvnq.js","/assets/webhook-detail-page-BCTWv81w.js","/assets/webhooks-section-CQ8RuzYE.js","/assets/workspace-analytics-CUApisjd.js","/assets/workspace-documents-D0jM-KQ8.js","/assets/workspace-home-C8qAF9Lf.js","/assets/workspace-settings-BLUOn36T.js","/assets/workspace-templates-BvGNHc83.js","/assets/xlsx-drawing-parser-UPOIdHUg.js","/assets/xychartDiagram-S5SC5T6Z-BnmLtGBR.js","/assets/yield-M4FeEm49.js","/assets/yorkie-array-remove-BH2_0Ca1.js","/assets/yorkie-board-store-BRri-fGX.js","/assets/yorkie-doc-store-BrTBDAAq.js","/assets/yorkie-plain-Uxl8pyoj.js","/assets/yorkie-slides-store-CEFwq5Mb.js","/assets/zoom-anchor-4B5xNr8X.js","/assets/zoom-control-BbDeHqnz.js","/assets/zoom-labels-Cq-F31Y0.js","/assets/zoom-persistence-B1gPQkR1.js","/assets/zoom-toast-wJrAbBtT.js"]};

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
