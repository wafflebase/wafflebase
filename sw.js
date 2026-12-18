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
const MANIFEST = {"version":"73b936ca6c84df59","base":"/","precache":["/assets/PrivateRoute-Cjk2cuiU.js","/assets/analytics-C12M6cv8.js","/assets/chat-D65jV2eF.js","/assets/chat-live-CFk3tgoq.js","/assets/index-CeNUFBT9.css","/assets/index-Ctx8BcyY.js","/assets/ios-shell-CAKJ3QAO.js","/assets/messages-CnLnM3Za.js","/assets/page-title-CFL7oyR-.js","/assets/use-account-settings-CfgTxzBW.js","/assets/use-chat-badge-CqlFdcw0.js","/assets/use-chat-stream-CzATswqw.js","/assets/use-presence-reporter-0kL8HojM.js","/assets/use-record-views-CNCMqkEm.js","/assets/use-view-analytics-DocBiJcM.js","/assets/vendor-app-BuFFvNC4.js","/assets/vendor-react-BEmA41or.js","/assets/vendor-ui-BriICNZY.js","/assets/vendor-yorkie-CVQcspOv.js"],"assets":["/assets/AuthorAvatar-BpJnqzWz.js","/assets/CommentSidePanel-Bnakq6RR.js","/assets/CommentThreadCard-QgzvqeIp.js","/assets/IconAlertTriangle-B8AYV2Ro.js","/assets/IconArrowDown-BTnMKxCn.js","/assets/IconArrowUp-CRWgLOIf.js","/assets/IconBorderAll-CIuiVdxU.js","/assets/IconBrush-YzZ2lNOB.js","/assets/IconCalendar-pRzBfxQS.js","/assets/IconChevronRight-8XDpetRn.js","/assets/IconChevronUp-D8o5XJ-C.js","/assets/IconCopy-A6qpHq4G.js","/assets/IconCut-D-sK-4_i.js","/assets/IconDots-BpPzwBtg.js","/assets/IconDotsVertical-Brfoe5EH.js","/assets/IconDownload-Rppw3AT8.js","/assets/IconExternalLink-BRHQmTbN.js","/assets/IconEye-g_62h1iQ.js","/assets/IconEyeOff-BOCyUcM-.js","/assets/IconHash-mYhj469z.js","/assets/IconLink-BXIDnZt5.js","/assets/IconList-BtLIgG-0.js","/assets/IconListCheck-CUfBlJee.js","/assets/IconLock-ChinxmfZ.js","/assets/IconMessagePlus-RPfWbhTN.js","/assets/IconPalette-BbVj8N1D.js","/assets/IconPencil-DsbJZFVT.js","/assets/IconPlayerPlay-D0Fhr686.js","/assets/IconPlus-D7bYtxuj.js","/assets/IconRowInsertTop-BxVjBaKD.js","/assets/IconStrikethrough-BJskJQd6.js","/assets/IconTable-Dm47Pm0p.js","/assets/IconTrash-BoxUgO-q.js","/assets/IconUser-CiLNQNjM.js","/assets/IconUsers-DAWUtEaI.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-BTZO2i42.js","/assets/PrivateRoute-Cjk2cuiU.js","/assets/abnfDiagram-VCTEODGH-jaxBcChI.js","/assets/alert-dialog-Bk5vRE-3.js","/assets/analytics-C12M6cv8.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-D6POVVl0.js","/assets/arc-BY6AZHyR.js","/assets/architectureDiagram-5GKGNRK7-Bv-BXTZg.js","/assets/avatar-VmaDcUGF.js","/assets/avatar-stack-V8-l4RgW.js","/assets/badge-CaSKNM1E.js","/assets/band-DDcWBF_D.js","/assets/band-numerics-CGIYugJ9.js","/assets/bar-chart-renderer-DvNvy8Ir.js","/assets/blockDiagram-I7D4REHJ-BvA7dHh3.js","/assets/board-detail-BisTuyHl.js","/assets/board-document-o1vbmlrf.js","/assets/board-export-DCPr0wl8.js","/assets/board-follow-bridge-DRsDklkg.js","/assets/board-view-qG0A2y9t.js","/assets/brand-ground-CeqOwC_F.js","/assets/brand-notice-rBberdfA.js","/assets/c4Diagram-7LVT6UL2-fNAYutpG.js","/assets/channel-3RHxZPbB.js","/assets/chart-CQOiCEno.js","/assets/chart-editor-panel-C-phxe6B.js","/assets/chart-object-layer-DSuU1QoF.js","/assets/chat-D65jV2eF.js","/assets/chat-anchor-t4M13lGm.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-live-CFk3tgoq.js","/assets/chat-page-D56w3sLN.js","/assets/chat-panel-Bh2xWBDj.js","/assets/chat-panel-context-H8oE7gPY.js","/assets/chat-panel-slot-DANKARfU.js","/assets/checkbox-B3_Ximy9.js","/assets/chunk-2Q5K7J3B-C6ycD2Bj.js","/assets/chunk-5VM5RSS4-DKUHrsi7.js","/assets/chunk-F27PBJKO-dw-M3e0Z.js","/assets/chunk-IMKFNOWR-BgKBUCte.js","/assets/chunk-JWPE2WC7-Cq2868xM.js","/assets/chunk-POPQ4Y6H-BuXA1s5n.js","/assets/chunk-SVP7TREG-DG6VLdbF.js","/assets/chunk-TICWLB2K-WjLgR9Zk.js","/assets/chunk-XXDRQBXY-CiPAqVGB.js","/assets/classDiagram-ZZMXUADV-uBRQ2Oda.js","/assets/classDiagram-v2-VYDZK3BY-B6BWsL47.js","/assets/code-language-packs-CUY555oW.js","/assets/color-swatch-button-DaoXYkrP.js","/assets/conditional-format-panel-JOT9FuIL.js","/assets/consent-page-COP8whbd.js","/assets/context-menu-Du74vMms.js","/assets/copy-demo-page-CcnCXKUr.js","/assets/cose-bilkent-JH36ORCC-Cfeh4Bm8.js","/assets/custom-emoji-dialog-Brd60BaN.js","/assets/cynefin-OW5HDTMX-D6nuL2v8.js","/assets/cynefinDiagram-5FMLGOSQ-BEGHwuKF.js","/assets/cytoscape.esm-D9Mcg2lA.js","/assets/dagre-GXQ25YYZ-C9ojRXpf.js","/assets/data-validation-panel-Bpwrsm91.js","/assets/datasource-dialog-cRVZK5Lo.js","/assets/datasource-selector-B-A94BBU.js","/assets/datasource-view-C7XFGufZ.js","/assets/datasource.messages-Cd5vH0U4.js","/assets/datasources-DPb58BWW.js","/assets/date-cell-wEsNoq8K.js","/assets/date-format-preference-B_dPS0cp.js","/assets/default-light-DZXY6nGa.js","/assets/defaultLocale-BZIz655y.js","/assets/diagram-S7CK7UJ4-FyZETRMP.js","/assets/diagram-UQ7AKVKN-DcX4x8nV.js","/assets/diagram-VSXAHHWV-BySTqdE3.js","/assets/diagram-VX7I27RA-CfKNIJoe.js","/assets/diagram-Z3DM3KII-DCokD7M5.js","/assets/docs-detail-DFMrLKDu.js","/assets/docs-formatting-toolbar-v9WKrBEC.js","/assets/document-analytics-B6EcYS0T.js","/assets/document-detail-BxXKm3q9.js","/assets/document-link-BIaopqh8.js","/assets/document-list-sEYGOEpB.js","/assets/document-list-utils-BWL0AZdN.js","/assets/document-thumbnail-CmZrARdP.js","/assets/document-type-meta-CDJsTH-H.js","/assets/documents-DfdUx4Wk.js","/assets/docx-actions-Pi28u0ni.js","/assets/dropdown-menu-DfzmCaW6.js","/assets/ebnfDiagram-PWID7BFC-DHmIO85z.js","/assets/emoji-glyph-BHfiHZFC.js","/assets/emoji-picker-HKteZoDc.js","/assets/emoji.messages-CV358Lk5.js","/assets/en_US-Bx_CZPNn.js","/assets/en_US-PKpKdhgx.js","/assets/erDiagram-RLTQ6QDP-Clf5WZcr.js","/assets/export-utils-YQlmRAu9.js","/assets/file-detail-ByZI1Vmd.js","/assets/file-meta-3IVpiMx4.js","/assets/files-B-rum-d7.js","/assets/fit-to-content-D0I04NEA.js","/assets/flowDiagram-HODETNUW-B_PpUoKn.js","/assets/folders-DNsONy4s.js","/assets/font-catalog.full-DzvK5r0l.js","/assets/font-files.data-D2m3O4ya.js","/assets/font-size-picker-BnpE_ik-.js","/assets/footer-DcukJMcY.js","/assets/format-jRAvyQ2B.js","/assets/ganttDiagram-EL5Y4UJY-C1LuAz6x.js","/assets/generic-file-view-Bm1ICG5O.js","/assets/gitGraphDiagram-WWUBYQGX-Dhyt6s8b.js","/assets/group-channels-BN3zvtLA.js","/assets/history-panel-By8dlopU.js","/assets/image-cache-qYShG7ej.js","/assets/image-object-layer-B7klZX9j.js","/assets/image-upload-Dp9rwRlN.js","/assets/index-B3V25GyA.js","/assets/index-BAhlH7TE.js","/assets/index-CENshWfp.js","/assets/index-CeNUFBT9.css","/assets/index-Ctx8BcyY.js","/assets/index-DQSUdePo.js","/assets/infoDiagram-27XIBGKW-C5olVFkk.js","/assets/init-Droxv5qN.js","/assets/input-GdLKxqrE.js","/assets/invite-accept-4A2jubxv.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-CAKJ3QAO.js","/assets/ishikawaDiagram-5VMMS53U-D9RQHMJp.js","/assets/journeyDiagram-3NMN7TZE-CVTEF9YB.js","/assets/kanban-definition-UXKFOSKX-OzJ-51Nn.js","/assets/katex-BP62LGyG.js","/assets/label-DJbm-hlf.js","/assets/lakehouse-feature-Cbg2pktM.js","/assets/last-section-DGfa_gQc.js","/assets/layout-BFPutozJ.js","/assets/layout-bEjreY4a.js","/assets/linear-UUmV0z6g.js","/assets/list-empty-state-BUbcjwZI.js","/assets/load-error-state-DXa5ngjr.js","/assets/marketing-page-32yajMGw.js","/assets/master-8MBtpEx5.js","/assets/memory-BbLTN_D3.js","/assets/mermaid.core-BD3Oe-8f.js","/assets/messages-B2ygn58O.js","/assets/messages-BUqFXTZX.js","/assets/messages-Bm5oYdsY.js","/assets/messages-CnLnM3Za.js","/assets/messages-DOtC6EDJ.js","/assets/messages-Ds7Fw_fS.js","/assets/migrate-BtpZWl21.js","/assets/mindmap-definition-YA3MSWOX-DXAl8rw0.js","/assets/mobile-slides-view-DM_ouxJY.js","/assets/moderation-DxalloDI.js","/assets/not-found-page-CyfIzUT6.js","/assets/notes-detail-DSlyAuLD.js","/assets/notes-editor-engine-C5aYV2Ug.js","/assets/notes-toolbar-4tZf45qS.js","/assets/notes-zoom-BdmYpSNK.js","/assets/oauth-DGH3wE3K.js","/assets/ordinal-BDn-8pLH.js","/assets/page-0gLQWbh9.js","/assets/page-BKkVfu0_.js","/assets/page-CR4WJGOU.js","/assets/page-CkHWsFyw.js","/assets/page-DgciO9bh.js","/assets/page-H6VzAAg3.js","/assets/page-title-CFL7oyR-.js","/assets/pdf-DcXkChee.js","/assets/pdf-actions-lGzn8W9z.js","/assets/pdf-nXyUEJ3F.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-BliNH19i.js","/assets/pickers.messages-CDzvPcmU.js","/assets/pieDiagram-E7YTZNPT-BorRbhJa.js","/assets/pivot-editor-panel-iNQXQGQb.js","/assets/platform-CaLypjS1.js","/assets/popover-D3AolK3R.js","/assets/pptx-actions-CTEb3iGn.js","/assets/preview-surface-5VB61fjQ.js","/assets/profile-card-xvNzCZtv.js","/assets/public-templates-AqKthYni.js","/assets/purify.es-Ca01d0Me.js","/assets/quadrantDiagram-AXDQQJYC-W9u4BEOs.js","/assets/radio-group--J88yr7P.js","/assets/railroadDiagram-O6MQD6OU-D92_dW3N.js","/assets/report-DfXfkfq2.js","/assets/report-queue-beMbXr5d.js","/assets/requirementDiagram-BXWQKSXE-B0CQ1njW.js","/assets/revision-preview-P3n93CqZ.js","/assets/ruler-backdrop-CsjUkpsX.js","/assets/sankeyDiagram-P5KCCOFB-MCpUuniW.js","/assets/scroll-behavior-D_AvwhBK.js","/assets/section-CEHHDhrB.js","/assets/section-head-Bbv4HPCW.js","/assets/select-D46Us55C.js","/assets/send-to-chat-CCEF3YBv.js","/assets/separator-DFVDJRKq.js","/assets/sequenceDiagram-WJ2MYXX4-PcY3bTBg.js","/assets/shape-Bz0bd7YL.js","/assets/shape-object-layer-Cav2bi-t.js","/assets/share-card-sync-C-reG4eA.js","/assets/share-links-CUnj1iPq.js","/assets/shared-document-BOFEKirf.js","/assets/sheet-core-Bne0_ayI.js","/assets/sheet-formula-eval-BjaD6Ee5.js","/assets/sheet-formula-parser-CS7I8-kr.js","/assets/sheet-import-actions-Dd4hjglI.js","/assets/sheet-view-C2DC_dcY.js","/assets/shortcuts-help-dialog-BEySyTpo.js","/assets/side-panel-layout-CQoDzxJl.js","/assets/site-header-BZ_VelGf.js","/assets/site-pages-CN2zOZ_5.js","/assets/sizeCapture-INFHLROL-BSUuW4ZH.js","/assets/skeleton-QTelBtR0.js","/assets/slider-DWUA6klR.js","/assets/slides-detail-te8bBDEW.js","/assets/slides-editor-engine-CyhrSTlf.js","/assets/slides-fit-chip-DFmFdV_Y.js","/assets/slides-image-input-DlxdAjwo.js","/assets/slides-view-memory-DCRapkqg.js","/assets/slides-view-r8T9qGnT.js","/assets/slides.messages-BFO0Pxui.js","/assets/stateDiagram-D77RDMKH-d5k21E14.js","/assets/stateDiagram-v2-MP3YSRHH-Bp3KiW8W.js","/assets/string-BFjDnsmE.js","/assets/swimlanes-42K2YHIH-DNvjKPYz.js","/assets/swimlanesDiagram-VR7AAH4N-BGOQ79dT.js","/assets/switch-CScNMZfs.js","/assets/table-B8u3-ALo.js","/assets/table-grid-picker-DTY6HPFn.js","/assets/tabs-1xLxaYY0.js","/assets/template-category-items-DwG-1753.js","/assets/template-gallery-BvIaLxF8.js","/assets/template-landing-DyICdUvi.js","/assets/template-review-queue-B8B-iVk9.js","/assets/text-edit-section-COAb_XjH.js","/assets/textarea-8gqdmRco.js","/assets/theme-panel-D_Q4uY6j.js","/assets/theme-toggle-PVdn2yqH.js","/assets/thread-view-Bn1x1DFt.js","/assets/thumbhash-CsVW79TV.js","/assets/thumbnails-ClVyWq1N.js","/assets/time-WA46ixEb.js","/assets/timeline-definition-24CTP7MA-8cY1tAfC.js","/assets/toggle-Bn5_Mi7N.js","/assets/toolbar-DnSaNCG1.js","/assets/toolbar.messages-DndSG53I.js","/assets/trash-page-BRym_xvZ.js","/assets/unread-dot-BNqCsDe2.js","/assets/upload-kind-DoGD96I5.js","/assets/upload-panel-B3y5F_eJ.js","/assets/upload-queue-B6ZYdjr2.js","/assets/use-account-settings-CfgTxzBW.js","/assets/use-case-prompt-BQjrts0W.js","/assets/use-chat-DVgd32Id.js","/assets/use-chat-badge-CqlFdcw0.js","/assets/use-chat-stream-CzATswqw.js","/assets/use-coarse-pointer-DHZPRIzF.js","/assets/use-discussion-signal-CjUQRu8t.js","/assets/use-mobile-sheet-gestures-DCpXwsBl.js","/assets/use-moderation-BJVhU2_l.js","/assets/use-object-layer-DFnai2XB.js","/assets/use-presence-reporter-0kL8HojM.js","/assets/use-presence-updater-DPduK52e.js","/assets/use-record-views-CNCMqkEm.js","/assets/use-reveal-DUV1w53i.js","/assets/use-revision-history-Cpt-z1Nx.js","/assets/use-send-to-chat-Cy6Glyvj.js","/assets/use-thumbnail-auto-capture-BCaspDRL.js","/assets/use-view-analytics-DocBiJcM.js","/assets/use-workspace-members-AxiT92NF.js","/assets/use-workspace-nav-items-DPGO_02Q.js","/assets/vendor-app-BuFFvNC4.js","/assets/vendor-jszip-CdbQgJ7R.js","/assets/vendor-react-BEmA41or.js","/assets/vendor-ui-BriICNZY.js","/assets/vendor-ui-history-DOlCp1f2.js","/assets/vendor-yorkie-CVQcspOv.js","/assets/vennDiagram-4TSXK5OY-DUksBydK.js","/assets/views-trend-chart-LrcOuB0q.js","/assets/wardleyDiagram-VM6X3IG4-BPIWIFWi.js","/assets/wb-button-COKdb7FW.js","/assets/webhook-copy-BbSqpzXZ.js","/assets/webhook-detail-page-DB4nzW3k.js","/assets/webhooks-section-CPMv-buh.js","/assets/workspace-analytics-BwtvGHXn.js","/assets/workspace-documents-DtCLh8JN.js","/assets/workspace-home-DDSj8HMH.js","/assets/workspace-settings-Dz56Odpo.js","/assets/workspace-templates-CcXs9p_5.js","/assets/xlsx-drawing-parser-HcuJa3Tw.js","/assets/xychartDiagram-S5SC5T6Z-vOJofVzG.js","/assets/yield-C9CuY1wa.js","/assets/yorkie-array-remove-BPFv8SwA.js","/assets/yorkie-board-store-KtOARzJO.js","/assets/yorkie-doc-store-DFp6j_cf.js","/assets/yorkie-plain-BfQavlm2.js","/assets/yorkie-slides-store-BaG0wcvt.js","/assets/zoom-anchor-BMNJeIHf.js","/assets/zoom-control-D23IHzd1.js","/assets/zoom-labels-D7w8hJE9.js","/assets/zoom-persistence-BeuBnC9B.js","/assets/zoom-toast-H9WC_2nw.js"]};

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
