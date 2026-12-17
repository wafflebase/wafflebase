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
const MANIFEST = {"version":"a39c00b77ff5db11","base":"/","precache":["/assets/PrivateRoute-BbRU-4Af.js","/assets/analytics-CajTAby_.js","/assets/chat-BcJIFUUC.js","/assets/chat-live-BK9f720m.js","/assets/index-BBZgWhBf.js","/assets/index-CguPx5EM.css","/assets/ios-shell-CAKJ3QAO.js","/assets/messages-CnLnM3Za.js","/assets/page-title-CFL7oyR-.js","/assets/use-account-settings-CfgTxzBW.js","/assets/use-chat-badge-C-T2-6_P.js","/assets/use-chat-stream-Dw_4GR8j.js","/assets/use-presence-reporter-yEKj01Zx.js","/assets/use-record-views-B_fTTLGI.js","/assets/use-view-analytics-YZf4teiw.js","/assets/vendor-app-BuFFvNC4.js","/assets/vendor-react-BEmA41or.js","/assets/vendor-ui-BriICNZY.js","/assets/vendor-yorkie-CVQcspOv.js"],"assets":["/assets/AuthorAvatar-D7wGVTqP.js","/assets/CommentSidePanel-2fetLsF_.js","/assets/CommentThreadCard-rZUDIy3D.js","/assets/IconAlertTriangle-DTuUo8PE.js","/assets/IconArrowDown-CwgwB41R.js","/assets/IconArrowUp-BOhEtIUD.js","/assets/IconBorderAll-DeUgXZmk.js","/assets/IconBrush-B1xjSBYm.js","/assets/IconCalendar-C22ZMzTJ.js","/assets/IconChevronRight-BXzC0SiM.js","/assets/IconChevronUp-lkx1s6dQ.js","/assets/IconCopy-DYFJT7l0.js","/assets/IconCut-CncgofYo.js","/assets/IconDots-DpVQj4cf.js","/assets/IconDotsVertical-DrVCl2QM.js","/assets/IconDownload-DCLRShsx.js","/assets/IconExternalLink-Cn_J381a.js","/assets/IconEye-DpP0Z24D.js","/assets/IconEyeOff-BXLXo8yw.js","/assets/IconHash-C93XvbUu.js","/assets/IconLink-gI-hFvHQ.js","/assets/IconList-C2sE6kfF.js","/assets/IconListCheck-MCy_Ihj9.js","/assets/IconLock-BhpzIXm5.js","/assets/IconMessagePlus-Da5QvEOw.js","/assets/IconPalette-RUspNTdD.js","/assets/IconPencil-CWjysIu7.js","/assets/IconPlayerPlay-DsVKaRrb.js","/assets/IconPlus-Bn801A58.js","/assets/IconRowInsertTop-U_ZN96OA.js","/assets/IconStrikethrough-BF-3WKq2.js","/assets/IconTable-2BG5sB6x.js","/assets/IconTrash-BIYAgXWu.js","/assets/IconUser-KJ3xCYDy.js","/assets/IconUsers-zwCfbhq5.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-DXLOvtH9.js","/assets/PrivateRoute-BbRU-4Af.js","/assets/abnfDiagram-VCTEODGH-jaxBcChI.js","/assets/alert-dialog-DZ4akab8.js","/assets/analytics-CajTAby_.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-B5jFJx6D.js","/assets/arc-BY6AZHyR.js","/assets/architectureDiagram-5GKGNRK7-Bv-BXTZg.js","/assets/avatar-CyEIkZGQ.js","/assets/avatar-stack-C7E7mNmT.js","/assets/badge-BaVbk2Mh.js","/assets/band-DDcWBF_D.js","/assets/band-numerics-CGIYugJ9.js","/assets/bar-chart-renderer-2_fdVJUc.js","/assets/blockDiagram-I7D4REHJ-BvA7dHh3.js","/assets/board-detail-D3IgYUwv.js","/assets/board-document-o1vbmlrf.js","/assets/board-export-CgRtLSbS.js","/assets/board-follow-bridge-DRsDklkg.js","/assets/board-view-BxLALE9I.js","/assets/brand-ground-CeqOwC_F.js","/assets/brand-notice-rBberdfA.js","/assets/c4Diagram-7LVT6UL2-fNAYutpG.js","/assets/channel-3RHxZPbB.js","/assets/chart-CjDY_xww.js","/assets/chart-editor-panel-CXHTZZJf.js","/assets/chart-object-layer-4qMVoA_K.js","/assets/chat-BcJIFUUC.js","/assets/chat-anchor-Besqf3mV.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-live-BK9f720m.js","/assets/chat-page-BuVJk6KP.js","/assets/chat-panel-B_8GT-cm.js","/assets/chat-panel-context-PchHyHFb.js","/assets/chat-panel-slot-BPM4ZFNm.js","/assets/checkbox-CDw347Ad.js","/assets/chunk-2Q5K7J3B-C6ycD2Bj.js","/assets/chunk-5VM5RSS4-DKUHrsi7.js","/assets/chunk-F27PBJKO-dw-M3e0Z.js","/assets/chunk-IMKFNOWR-BgKBUCte.js","/assets/chunk-JWPE2WC7-Cq2868xM.js","/assets/chunk-POPQ4Y6H-BuXA1s5n.js","/assets/chunk-SVP7TREG-DG6VLdbF.js","/assets/chunk-TICWLB2K-WjLgR9Zk.js","/assets/chunk-XXDRQBXY-CiPAqVGB.js","/assets/classDiagram-ZZMXUADV-uBRQ2Oda.js","/assets/classDiagram-v2-VYDZK3BY-B6BWsL47.js","/assets/code-language-packs-CUY555oW.js","/assets/color-swatch-button-DgDN-Cpn.js","/assets/conditional-format-panel-BpIEGbz7.js","/assets/consent-page-BJPDPdJv.js","/assets/context-menu-BdUTmkTZ.js","/assets/copy-demo-page-BrwGoBPj.js","/assets/cose-bilkent-JH36ORCC-Cfeh4Bm8.js","/assets/custom-emoji-dialog-lAr426cl.js","/assets/cynefin-OW5HDTMX-D6nuL2v8.js","/assets/cynefinDiagram-5FMLGOSQ-BEGHwuKF.js","/assets/cytoscape.esm-D9Mcg2lA.js","/assets/dagre-GXQ25YYZ-C9ojRXpf.js","/assets/data-validation-panel-BW_rtmqY.js","/assets/datasource-dialog-CPVWNY5k.js","/assets/datasource-selector-TTju4gjY.js","/assets/datasource-view-D3pxuKKt.js","/assets/datasource.messages-Cd5vH0U4.js","/assets/datasources-CT2d36og.js","/assets/date-cell-BdMq5mnK.js","/assets/date-format-preference-B_dPS0cp.js","/assets/default-light-DZXY6nGa.js","/assets/defaultLocale-BZIz655y.js","/assets/diagram-S7CK7UJ4-FyZETRMP.js","/assets/diagram-UQ7AKVKN-DcX4x8nV.js","/assets/diagram-VSXAHHWV-BySTqdE3.js","/assets/diagram-VX7I27RA-CfKNIJoe.js","/assets/diagram-Z3DM3KII-DCokD7M5.js","/assets/docs-detail-DNZv_Jfk.js","/assets/docs-formatting-toolbar-Dxiws6ot.js","/assets/document-analytics-zW4miSAA.js","/assets/document-detail-BpOChWtb.js","/assets/document-link-Bi4UdApd.js","/assets/document-list-AhCyqXa4.js","/assets/document-list-utils-CtdbkAb8.js","/assets/document-thumbnail-XMvYtS1a.js","/assets/document-type-meta-BguwjvF5.js","/assets/documents-DjsCCp_t.js","/assets/docx-actions-E7AVsUO6.js","/assets/dropdown-menu-B4s10KTC.js","/assets/ebnfDiagram-PWID7BFC-DHmIO85z.js","/assets/emoji-glyph-C6RmeE_b.js","/assets/emoji-picker-ClB52Odp.js","/assets/emoji.messages-CV358Lk5.js","/assets/en_US-Bx_CZPNn.js","/assets/en_US-PKpKdhgx.js","/assets/erDiagram-RLTQ6QDP-Clf5WZcr.js","/assets/export-utils-DBKlinQo.js","/assets/file-detail-Ckdz7ljI.js","/assets/file-meta-3IVpiMx4.js","/assets/files-DvrkocjJ.js","/assets/fit-to-content-D0I04NEA.js","/assets/flowDiagram-HODETNUW-B_PpUoKn.js","/assets/folders-DTkgyhqZ.js","/assets/font-catalog.full-DzvK5r0l.js","/assets/font-files.data-D2m3O4ya.js","/assets/font-size-picker-De-wELfh.js","/assets/footer-k4SX88U0.js","/assets/format-B5bnKOu5.js","/assets/ganttDiagram-EL5Y4UJY-C1LuAz6x.js","/assets/generic-file-view-B0K5xDPB.js","/assets/gitGraphDiagram-WWUBYQGX-Dhyt6s8b.js","/assets/group-channels-BN3zvtLA.js","/assets/history-panel-BjQ6b5nY.js","/assets/image-cache-qYShG7ej.js","/assets/image-object-layer-B7klZX9j.js","/assets/image-upload-kVp-p17X.js","/assets/index-BBZgWhBf.js","/assets/index-CENshWfp.js","/assets/index-CbkAgfkx.js","/assets/index-CguPx5EM.css","/assets/index-Cj6vmMxv.js","/assets/index-DleaGRAO.js","/assets/infoDiagram-27XIBGKW-C5olVFkk.js","/assets/init-Droxv5qN.js","/assets/input-Dym7bzT6.js","/assets/invite-accept-C9NdqMsi.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-CAKJ3QAO.js","/assets/ishikawaDiagram-5VMMS53U-D9RQHMJp.js","/assets/journeyDiagram-3NMN7TZE-CVTEF9YB.js","/assets/kanban-definition-UXKFOSKX-OzJ-51Nn.js","/assets/katex-BP62LGyG.js","/assets/label-DAkSDlNS.js","/assets/lakehouse-feature-1UjqXlgX.js","/assets/last-section-DGfa_gQc.js","/assets/layout-BFPutozJ.js","/assets/layout-bEjreY4a.js","/assets/linear-UUmV0z6g.js","/assets/list-empty-state-Nr5eusJt.js","/assets/load-error-state-CKrmS26L.js","/assets/marketing-page-BgcyooUY.js","/assets/master-8MBtpEx5.js","/assets/memory-BbLTN_D3.js","/assets/mermaid.core-BD3Oe-8f.js","/assets/messages-B2ygn58O.js","/assets/messages-Bm5oYdsY.js","/assets/messages-CnLnM3Za.js","/assets/messages-DOtC6EDJ.js","/assets/messages-DR4CwQqe.js","/assets/messages-Ds7Fw_fS.js","/assets/migrate-BtpZWl21.js","/assets/mindmap-definition-YA3MSWOX-DXAl8rw0.js","/assets/mobile-slides-view-D1b6yiwi.js","/assets/moderation-BnoM71ss.js","/assets/not-found-page-DK_V6sR-.js","/assets/notes-detail-A00o4oPR.js","/assets/notes-editor-engine-C5aYV2Ug.js","/assets/notes-toolbar-BrRsZPYl.js","/assets/notes-zoom-BmrDB7P_.js","/assets/oauth-BTh3dsA_.js","/assets/ordinal-BDn-8pLH.js","/assets/page-BESkeNJR.js","/assets/page-BKkVfu0_.js","/assets/page-C-uM62yw.js","/assets/page-D0S4H98P.js","/assets/page-DB2ye1yy.js","/assets/page-DEMlHLC7.js","/assets/page-title-CFL7oyR-.js","/assets/pdf-DcXkChee.js","/assets/pdf-actions-CPNGZ66K.js","/assets/pdf-nXyUEJ3F.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-BliNH19i.js","/assets/pickers.messages-CDzvPcmU.js","/assets/pieDiagram-E7YTZNPT-BorRbhJa.js","/assets/pivot-editor-panel-BugAz1nT.js","/assets/platform-CaLypjS1.js","/assets/popover-CPb3o0Vb.js","/assets/pptx-actions-DPk4DHF4.js","/assets/preview-surface-fIDOiK0c.js","/assets/profile-card-DL-OpBXu.js","/assets/public-templates-DIacSeMM.js","/assets/purify.es-Ca01d0Me.js","/assets/quadrantDiagram-AXDQQJYC-W9u4BEOs.js","/assets/radio-group-D16CRMHY.js","/assets/railroadDiagram-O6MQD6OU-D92_dW3N.js","/assets/report-DfXfkfq2.js","/assets/report-queue-Bbk9K4tI.js","/assets/requirementDiagram-BXWQKSXE-B0CQ1njW.js","/assets/revision-preview-CLZZgxiG.js","/assets/ruler-backdrop-BB6VXB7f.js","/assets/sankeyDiagram-P5KCCOFB-MCpUuniW.js","/assets/scroll-behavior-D_AvwhBK.js","/assets/section-CEHHDhrB.js","/assets/section-head-DJCAwFqo.js","/assets/select-CkkQItO-.js","/assets/send-to-chat-CCEF3YBv.js","/assets/separator-BrgRTAr5.js","/assets/sequenceDiagram-WJ2MYXX4-PcY3bTBg.js","/assets/shape-Bz0bd7YL.js","/assets/shape-object-layer-C7YAonaQ.js","/assets/share-card-sync-BMOfBdGA.js","/assets/share-links-IO7on2Zr.js","/assets/shared-document-yxZ9mJoA.js","/assets/sheet-core-Bne0_ayI.js","/assets/sheet-formula-eval-BjaD6Ee5.js","/assets/sheet-formula-parser-CS7I8-kr.js","/assets/sheet-import-actions-C3VEzBp0.js","/assets/sheet-view-Cs2HyeFM.js","/assets/shortcuts-help-dialog-BFQTL7AW.js","/assets/side-panel-layout-DffX_sIy.js","/assets/site-header-DtbyExLc.js","/assets/site-pages-CN2zOZ_5.js","/assets/sizeCapture-INFHLROL-BSUuW4ZH.js","/assets/skeleton-572oFsE0.js","/assets/slider-Dc0Vgxe4.js","/assets/slides-detail-uM_L7r0h.js","/assets/slides-editor-engine-CyhrSTlf.js","/assets/slides-fit-chip-CWpvi5Yd.js","/assets/slides-image-input-BmTekJ3_.js","/assets/slides-view-Nbgq0693.js","/assets/slides-view-memory-Blimrufp.js","/assets/slides.messages-BFO0Pxui.js","/assets/stateDiagram-D77RDMKH-d5k21E14.js","/assets/stateDiagram-v2-MP3YSRHH-Bp3KiW8W.js","/assets/string-BFjDnsmE.js","/assets/swimlanes-42K2YHIH-DNvjKPYz.js","/assets/swimlanesDiagram-VR7AAH4N-BGOQ79dT.js","/assets/switch-BPx1K1Sz.js","/assets/table-grid-picker-DTY6HPFn.js","/assets/table-tb7VcNwW.js","/assets/tabs-DGH8vIBY.js","/assets/template-category-items-BU_7QGjb.js","/assets/template-gallery-C8IQ7WU6.js","/assets/template-landing-Ro-VHr-V.js","/assets/template-review-queue-ZG8QDFQe.js","/assets/text-edit-section-BQd98vdB.js","/assets/textarea-Chk7H49B.js","/assets/theme-panel-DsPdB506.js","/assets/theme-toggle-C3syzw94.js","/assets/thread-view-MefS0mi_.js","/assets/thumbhash-CsVW79TV.js","/assets/thumbnails-aNoo0KlG.js","/assets/time-WA46ixEb.js","/assets/timeline-definition-24CTP7MA-8cY1tAfC.js","/assets/toggle-BJ4M4t2g.js","/assets/toolbar-BH7s9qN0.js","/assets/toolbar.messages-DndSG53I.js","/assets/trash-page-Cf-k7vbi.js","/assets/unread-dot-CPXBKRGy.js","/assets/upload-kind-DoGD96I5.js","/assets/upload-panel-D8gaeeJ7.js","/assets/upload-queue-DW0yBgZP.js","/assets/use-account-settings-CfgTxzBW.js","/assets/use-case-prompt-CoGh7DeG.js","/assets/use-chat-BY0NxNar.js","/assets/use-chat-badge-C-T2-6_P.js","/assets/use-chat-stream-Dw_4GR8j.js","/assets/use-coarse-pointer-DHZPRIzF.js","/assets/use-discussion-signal-C_vAc92r.js","/assets/use-mobile-sheet-gestures-BBDliWuk.js","/assets/use-moderation-ByQZ_q6K.js","/assets/use-object-layer-DFnai2XB.js","/assets/use-presence-reporter-yEKj01Zx.js","/assets/use-presence-updater-Ciq_AefO.js","/assets/use-record-views-B_fTTLGI.js","/assets/use-reveal-DzCuUZ0Y.js","/assets/use-revision-history-DrUtWNFH.js","/assets/use-send-to-chat-BAJBkkQt.js","/assets/use-thumbnail-auto-capture-DDpPq-pj.js","/assets/use-view-analytics-YZf4teiw.js","/assets/use-workspace-members-DGZzZKlw.js","/assets/use-workspace-nav-items-BLGWF4FW.js","/assets/vendor-app-BuFFvNC4.js","/assets/vendor-jszip-CdbQgJ7R.js","/assets/vendor-react-BEmA41or.js","/assets/vendor-ui-BriICNZY.js","/assets/vendor-ui-history-DOlCp1f2.js","/assets/vendor-yorkie-CVQcspOv.js","/assets/vennDiagram-4TSXK5OY-DUksBydK.js","/assets/views-trend-chart-YzyMBOmb.js","/assets/wardleyDiagram-VM6X3IG4-BPIWIFWi.js","/assets/wb-button-B7zrtD4K.js","/assets/webhook-copy-BYxzfjnQ.js","/assets/webhook-detail-page-CcLFQEyN.js","/assets/webhooks-section-Cq8Xh25y.js","/assets/workspace-analytics-BR-ZK7fR.js","/assets/workspace-documents-BxoOBvUX.js","/assets/workspace-home-BM1_YQw8.js","/assets/workspace-settings-D7xwspm5.js","/assets/workspace-templates-BtFajfhN.js","/assets/xlsx-drawing-parser-HcuJa3Tw.js","/assets/xychartDiagram-S5SC5T6Z-vOJofVzG.js","/assets/yield-C9CuY1wa.js","/assets/yorkie-array-remove-BPFv8SwA.js","/assets/yorkie-board-store-KtOARzJO.js","/assets/yorkie-doc-store-DFp6j_cf.js","/assets/yorkie-plain-BfQavlm2.js","/assets/yorkie-slides-store-BaG0wcvt.js","/assets/zoom-anchor-BMNJeIHf.js","/assets/zoom-control-DG8Bod31.js","/assets/zoom-labels-D7w8hJE9.js","/assets/zoom-persistence-UFfNMbW6.js","/assets/zoom-toast-B9Ej0JlT.js"]};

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
