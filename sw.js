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
const MANIFEST = {"version":"1b34bfd4b011a6fe","base":"/","precache":["/assets/PrivateRoute-CU_wj-qU.js","/assets/analytics-kik3LZQn.js","/assets/chat-DrFMmrm9.js","/assets/chat-cache-DdTXL2og.js","/assets/index-CLTutRQj.js","/assets/index-CfZ0oTJa.css","/assets/ios-shell-ZRoNV67w.js","/assets/page-title-Czb0ZcEz.js","/assets/use-account-settings-DAumpstt.js","/assets/use-chat-badge-JO9_efyu.js","/assets/use-chat-stream-Dy_l9ZKm.js","/assets/use-view-analytics-jLU9YX9d.js","/assets/vendor-app-vJc1L_Bm.js","/assets/vendor-react-mWsu5q5y.js","/assets/vendor-ui-DrSyOs1Y.js","/assets/vendor-yorkie-CkHtY1vb.js"],"assets":["/assets/AuthorAvatar-ZxHnouEN.js","/assets/CommentSidePanel-BXM8JDAa.js","/assets/CommentThreadCard-Bc9zK_ez.js","/assets/IconArrowDown-CTSwG-hC.js","/assets/IconArrowUp-DPgOAGOS.js","/assets/IconBorderAll-D25ZiIUQ.js","/assets/IconBrush-Cs8G9L17.js","/assets/IconCalendar-EzDoK08A.js","/assets/IconChevronRight-B07S1rMp.js","/assets/IconChevronUp-gU3eLdqC.js","/assets/IconCopy-C0KbJxfB.js","/assets/IconCut-Bf1RAfcg.js","/assets/IconDots-DxPkm4qm.js","/assets/IconDotsVertical-8fKmCuQb.js","/assets/IconDownload-D-xGHJkk.js","/assets/IconExternalLink-B2-6grsr.js","/assets/IconEye-BOWkfViq.js","/assets/IconEyeOff-DlrDYBc6.js","/assets/IconHash-CF2kyWHk.js","/assets/IconLink-DGbL2iON.js","/assets/IconList-BnlihZO3.js","/assets/IconListCheck-Q2s64Qrf.js","/assets/IconLock-DNbIuGTQ.js","/assets/IconMessagePlus-9TE461Hl.js","/assets/IconPalette-D7ODCUR0.js","/assets/IconPencil-bjrxpXOM.js","/assets/IconPlayerPlay-BAtw7EC_.js","/assets/IconPlus-i3ytZggS.js","/assets/IconRowInsertTop--8r4GNy2.js","/assets/IconStrikethrough-DfFslfAo.js","/assets/IconTable-Wxz3jZYM.js","/assets/IconTrash-vYXWpRQx.js","/assets/IconUser-C0bzWl6o.js","/assets/IconUsers-B41o021M.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-6_Vov8y6.js","/assets/PrivateRoute-CU_wj-qU.js","/assets/abnfDiagram-VCTEODGH-CnIWbkWD.js","/assets/alert-dialog-DSRAdK_K.js","/assets/analytics-kik3LZQn.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-C8N4Q5rO.js","/assets/arc-Ctf1bVYC.js","/assets/architectureDiagram-5GKGNRK7-UPN5vDbH.js","/assets/avatar-BdzcsuFd.js","/assets/avatar-stack-BZ-HZ53o.js","/assets/badge-CcLC6qr_.js","/assets/band-B9WXGCFh.js","/assets/band-numerics-C-apZfhV.js","/assets/bar-chart-renderer-DdDpq1Xz.js","/assets/blockDiagram-I7D4REHJ-eaOXivhb.js","/assets/board-detail-DE_PGXy0.js","/assets/board-document-Cw5lXJwz.js","/assets/board-export-Dm1uzm2W.js","/assets/board-follow-bridge-BVdZ-fQb.js","/assets/board-view-CyDgbhpv.js","/assets/brand-ground-BVX8O3dx.js","/assets/brand-notice-BKb-JITe.js","/assets/c4Diagram-7LVT6UL2-bBjikf-T.js","/assets/channel-C4sDR2nQ.js","/assets/chart-DtExwREm.js","/assets/chart-editor-panel-Cxr9h04J.js","/assets/chart-object-layer--n_zztCr.js","/assets/chat-DrFMmrm9.js","/assets/chat-anchor-BNJwMBfs.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-DdTXL2og.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-KGO0tI19.js","/assets/chat-panel-context-DMIBdcUu.js","/assets/chat-panel-slot-CVrQJRBH.js","/assets/chat-panel-w3kv-bmD.js","/assets/checkbox-DRdxR_ye.js","/assets/chunk-2Q5K7J3B-BlmxLwAw.js","/assets/chunk-5VM5RSS4-R75DC1Jq.js","/assets/chunk-F27PBJKO-Ck9Jssnw.js","/assets/chunk-IMKFNOWR-AtRl9-i_.js","/assets/chunk-JWPE2WC7-yRhRjHyA.js","/assets/chunk-POPQ4Y6H-DtUJiFyd.js","/assets/chunk-SVP7TREG-CVKO09mB.js","/assets/chunk-TICWLB2K-CJ7d6AqC.js","/assets/chunk-XXDRQBXY-D3eMFaBp.js","/assets/classDiagram-ZZMXUADV-DA5sof_z.js","/assets/classDiagram-v2-VYDZK3BY-gmwArEax.js","/assets/code-language-packs-DYE5mD4D.js","/assets/color-swatch-button-BNOcrkFU.js","/assets/conditional-format-panel-bI9WdBb7.js","/assets/context-menu-D2ozTN1L.js","/assets/copy-demo-page-BDSRWwD3.js","/assets/cose-bilkent-JH36ORCC-D6ApqWXA.js","/assets/custom-emoji-dialog-N-rlfjk0.js","/assets/cynefin-OW5HDTMX-BcymzSIm.js","/assets/cynefinDiagram-5FMLGOSQ-MQ7Wyl_Q.js","/assets/cytoscape.esm-Dlcq4zQF.js","/assets/dagre-GXQ25YYZ-C7wTX1uF.js","/assets/data-validation-panel-DSHp1dRs.js","/assets/datasource-dialog-B96DPeH2.js","/assets/datasource-selector-BEVUqgo7.js","/assets/datasource-view-Dou687OG.js","/assets/datasources-ClWqA9zW.js","/assets/date-cell-CdMQoFYQ.js","/assets/date-format-preference-NT29FmbR.js","/assets/default-light-nDGYtyoY.js","/assets/defaultLocale-DKNE9p7V.js","/assets/diagram-S7CK7UJ4-dw0blHKs.js","/assets/diagram-UQ7AKVKN-CNY6Fu6C.js","/assets/diagram-VSXAHHWV-Bwg7r0IN.js","/assets/diagram-VX7I27RA-CWwGPoPy.js","/assets/diagram-Z3DM3KII-DNO5ccKW.js","/assets/docs-detail-8odF3UCM.js","/assets/docs-formatting-toolbar-DwI-rA_u.js","/assets/document-analytics-DYQ8kX75.js","/assets/document-detail-DevXROkk.js","/assets/document-link-CLwQpCta.js","/assets/document-list-CiDHgC4b.js","/assets/document-list-utils-Cgeaoi65.js","/assets/document-type-meta-RWWUCsOQ.js","/assets/documents-Bt6sGHaP.js","/assets/docx-actions-BBA_NUx4.js","/assets/dropdown-menu-D-VXxrj3.js","/assets/ebnfDiagram-PWID7BFC-DVbfhvvg.js","/assets/emoji-glyph-BctP9fsY.js","/assets/emoji-picker-BByLc3Jw.js","/assets/en_US-DKCXq1Pk.js","/assets/en_US-DWCOKfHS.js","/assets/erDiagram-RLTQ6QDP-CCd1U9BQ.js","/assets/export-utils-Cxzmb4mR.js","/assets/file-detail-CNVAq62b.js","/assets/file-meta-HV1EXj3i.js","/assets/fit-to-content-B18gm6-V.js","/assets/flowDiagram-HODETNUW-DhQ-8xuv.js","/assets/folders-D1xozACk.js","/assets/font-catalog.full-DKSZ_8dx.js","/assets/font-files.data-BenF0FcL.js","/assets/font-size-picker-BY792ziP.js","/assets/footer-IytqHoAD.js","/assets/ganttDiagram-EL5Y4UJY-CAq_jfLj.js","/assets/generic-file-view-h6wba0LO.js","/assets/gitGraphDiagram-WWUBYQGX-Dfiv7Qb7.js","/assets/group-channels-DZLjU2MN.js","/assets/history-panel-DKs9p2ew.js","/assets/image-cache-z8QPEmIN.js","/assets/image-object-layer-C3r-jgSQ.js","/assets/image-upload-CzmG4xUw.js","/assets/index-B4BqyYnq.js","/assets/index-BTWtKNJS.js","/assets/index-CLTutRQj.js","/assets/index-CWQnDSho.js","/assets/index-CfZ0oTJa.css","/assets/index-bGAVVFjm.js","/assets/infoDiagram-27XIBGKW-Dvt-cIza.js","/assets/init-CVo_KeOj.js","/assets/input-Dg9ya39n.js","/assets/invite-accept-BYPze-eC.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-ZRoNV67w.js","/assets/ishikawaDiagram-5VMMS53U-8dKkn4QW.js","/assets/journeyDiagram-3NMN7TZE-BJgAvwQQ.js","/assets/kanban-definition-UXKFOSKX-BHC3Vwv0.js","/assets/katex-BzAU_YsX.js","/assets/label-DZNOhHX9.js","/assets/lakehouse-feature-CIHYwraD.js","/assets/last-section-CRD9mSUc.js","/assets/layout-CCw9HiXj.js","/assets/layout-DeW4fLIn.js","/assets/linear-CHv-jEbI.js","/assets/list-empty-state-BXR94GPO.js","/assets/load-error-state-D4j_o9Q4.js","/assets/marketing-page-imPiELsm.js","/assets/master-taQImwgs.js","/assets/memory-BfdiKBa9.js","/assets/mermaid.core-BVfL8az6.js","/assets/migrate-BvOkSyaf.js","/assets/mindmap-definition-YA3MSWOX-Dmc9skR3.js","/assets/mobile-slides-view-v2PTwFOc.js","/assets/moderation-q-Pz9Qnp.js","/assets/not-found-page-CAIW75M_.js","/assets/notes-detail-Dgp8Tct-.js","/assets/notes-editor-engine-Bo0CXY27.js","/assets/notes-toolbar-BKjedrRg.js","/assets/notes-zoom-3oi6fpC0.js","/assets/ordinal-D62CFR0A.js","/assets/page-BLlYd0Zg.js","/assets/page-CLvj2w6l.js","/assets/page-CYTdT4rN.js","/assets/page-DnMPFqj3.js","/assets/page-DvGohEHD.js","/assets/page-bZITQeci.js","/assets/page-title-Czb0ZcEz.js","/assets/pdf-BFvRK3jE.js","/assets/pdf-DkAiYupj.js","/assets/pdf-actions-j2k76fSb.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-CCC-i8f2.js","/assets/pieDiagram-E7YTZNPT-B-TBl7X9.js","/assets/pivot-editor-panel-D_5kIr2Z.js","/assets/platform-D8878uLA.js","/assets/popover-BnEBNmuT.js","/assets/pptx-actions-BG_EtRCA.js","/assets/preview-surface-C29kITor.js","/assets/profile-card-C-QAtDxS.js","/assets/public-templates-CJU_ufFg.js","/assets/purify.es-BdSHA2jU.js","/assets/quadrantDiagram-AXDQQJYC-BMTKh_gM.js","/assets/radio-group-B73iWprt.js","/assets/railroadDiagram-O6MQD6OU-n6Wm5k-u.js","/assets/report-CR9wN4l1.js","/assets/report-queue-C3aw0iZK.js","/assets/requirementDiagram-BXWQKSXE-CQeLFCaz.js","/assets/revision-preview-O0F0JIP5.js","/assets/ruler-backdrop-CJepmldF.js","/assets/sankeyDiagram-P5KCCOFB-CXNpEcEj.js","/assets/scroll-behavior-B74yL6CS.js","/assets/section-CvFg3xdy.js","/assets/section-head-BF84-3Gh.js","/assets/select-DbgUDLYk.js","/assets/send-to-chat-C8UTioTa.js","/assets/separator-P7dNrPKz.js","/assets/sequenceDiagram-WJ2MYXX4-DVKWPZBk.js","/assets/shape-CuCIgYeY.js","/assets/shape-object-layer-CnJ2TME8.js","/assets/share-links-CdZA6cpq.js","/assets/shared-document-BxCoc__u.js","/assets/sheet-core-CmFtAqaY.js","/assets/sheet-formula-eval-CFJyC8qR.js","/assets/sheet-formula-parser-DQ7fC89q.js","/assets/sheet-import-actions-DhSEqICr.js","/assets/sheet-view-GKdWbNJU.js","/assets/shortcuts-help-dialog-yEfdagwx.js","/assets/side-panel-layout-C3vEvCdV.js","/assets/site-header-CymHEzRF.js","/assets/site-pages-Cy2Yrras.js","/assets/sizeCapture-INFHLROL-C6MibSOK.js","/assets/skeleton-PMG_j2t8.js","/assets/slider-D-Z4AyYW.js","/assets/slides-detail-CvfDslA-.js","/assets/slides-editor-engine-DCsEuFnc.js","/assets/slides-fit-chip-BH-TP_A6.js","/assets/slides-image-input-M88ovBnH.js","/assets/slides-view-DQBRV5fN.js","/assets/slides-view-memory-C138QDV1.js","/assets/stateDiagram-D77RDMKH-VrBSCFX_.js","/assets/stateDiagram-v2-MP3YSRHH-Bg0tQS4c.js","/assets/string-Ci_R5tLx.js","/assets/swimlanes-42K2YHIH-DzmWLjSE.js","/assets/swimlanesDiagram-VR7AAH4N-Dd5km-qS.js","/assets/switch-fC-Cvtpr.js","/assets/table-DvhG7Yxf.js","/assets/table-grid-picker-BYN5MM29.js","/assets/tabs-Culd5nW_.js","/assets/template-category-items-BdRiAgm-.js","/assets/template-gallery-DEkfo6fo.js","/assets/template-landing-B4CJvfxP.js","/assets/template-review-queue-D_zPq2sJ.js","/assets/templates-xIpeIhsr.js","/assets/text-edit-section-Cdf2pQ44.js","/assets/textarea-VJczxCzK.js","/assets/theme-panel-BPWint21.js","/assets/thread-view-D6S8BrjR.js","/assets/time-AjV8lD6B.js","/assets/timeline-definition-24CTP7MA--9QHH7AP.js","/assets/toggle-b3fGF2E5.js","/assets/toolbar-Bf-ONGLY.js","/assets/trash-page-DmdsnFIm.js","/assets/unread-dot-qHs41sjP.js","/assets/upload-kind-Bp0AlsAs.js","/assets/upload-panel-CMFo9YFN.js","/assets/upload-queue-D2OFnjXW.js","/assets/use-account-settings-DAumpstt.js","/assets/use-case-prompt-BT9SGuGj.js","/assets/use-chat-DaeJY0wR.js","/assets/use-chat-badge-JO9_efyu.js","/assets/use-chat-stream-Dy_l9ZKm.js","/assets/use-coarse-pointer-BKTbLqfE.js","/assets/use-discussion-signal-CqX2ymYk.js","/assets/use-mobile-sheet-gestures-DqYeCvcw.js","/assets/use-moderation-BytYEC9E.js","/assets/use-object-layer-rTnrJLS5.js","/assets/use-presence-updater-BmuhidC3.js","/assets/use-reveal-BDwXiw7N.js","/assets/use-revision-history-CQk2HaJf.js","/assets/use-send-to-chat-DaPKnvVP.js","/assets/use-view-analytics-jLU9YX9d.js","/assets/use-workspace-members-bt7Vn-JP.js","/assets/use-workspace-nav-items-BwxJSCTw.js","/assets/vendor-app-vJc1L_Bm.js","/assets/vendor-jszip-B_SsCOLU.js","/assets/vendor-react-mWsu5q5y.js","/assets/vendor-ui-DrSyOs1Y.js","/assets/vendor-ui-history-C5YYH2Xe.js","/assets/vendor-yorkie-CkHtY1vb.js","/assets/vennDiagram-4TSXK5OY-BF3CM3l9.js","/assets/views-trend-chart-BX4Rmx1s.js","/assets/wardleyDiagram-VM6X3IG4-Dh7nh7yS.js","/assets/wb-button-CkiyhRdP.js","/assets/webhook-copy-Ch0wcBbY.js","/assets/webhook-detail-page-BaINGhGw.js","/assets/webhooks-section-Bu9js886.js","/assets/workspace-analytics-DXoIMJlL.js","/assets/workspace-documents-aM45E7S8.js","/assets/workspace-home-CyNwMWc6.js","/assets/workspace-settings-CLqmNF-v.js","/assets/workspace-templates-Bft9VIvX.js","/assets/xlsx-drawing-parser-Dp0Oxwch.js","/assets/xychartDiagram-S5SC5T6Z-QFQfHXIF.js","/assets/yield-DDb_6rvr.js","/assets/yorkie-array-remove-CdyJac25.js","/assets/yorkie-board-store-mOH1quGz.js","/assets/yorkie-doc-store-C9XA7qcu.js","/assets/yorkie-plain-D4me6jb2.js","/assets/yorkie-slides-store-bYZpucVT.js","/assets/zoom-anchor-B75LNUsp.js","/assets/zoom-control-D2SxdUFL.js","/assets/zoom-labels-yDfBOe8p.js","/assets/zoom-persistence-BHPJpb8u.js","/assets/zoom-toast-DVT0aAfr.js"]};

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
