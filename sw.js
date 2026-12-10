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
const MANIFEST = {"version":"576aeb46fd2b6e64","base":"/","precache":["/assets/PrivateRoute-xQZMjTrv.js","/assets/chat-cache-BjJW4VQZ.js","/assets/chat-qvrgUYMV.js","/assets/index-QjHh0g9i.css","/assets/index-kruQDAOp.js","/assets/page-title-DYApA8zF.js","/assets/use-account-settings-DrVHamqK.js","/assets/use-chat-badge-Ccf3PnV1.js","/assets/use-chat-stream-CV8emlps.js","/assets/vendor-app-Dra3AuvI.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-3bkSpd7P.js","/assets/vendor-yorkie-CScUgnkS.js"],"assets":["/assets/AuthorAvatar-Cbi-wQy1.js","/assets/CommentSidePanel-PBh95yHl.js","/assets/CommentThreadCard-Dqd2PAgc.js","/assets/IconArrowDown-C4QfJiLo.js","/assets/IconArrowUp-DP9AtgSr.js","/assets/IconBorderAll-Lpd29V24.js","/assets/IconBrush-0buHigV3.js","/assets/IconCalendar-cYhG3IOc.js","/assets/IconChevronDown-CXTgBlTu.js","/assets/IconChevronRight-DLMl_sKc.js","/assets/IconChevronUp-5NdCfcyf.js","/assets/IconCopy-DK2zuMUy.js","/assets/IconCut-D-I0csR5.js","/assets/IconDots-BK5T3lwm.js","/assets/IconDotsVertical-CGFcXg6i.js","/assets/IconDownload-DRFhXkVJ.js","/assets/IconExternalLink-DzLbr2G5.js","/assets/IconEye-UwEf8XAB.js","/assets/IconEyeOff-aGHNi95M.js","/assets/IconHash-D8LyVBmY.js","/assets/IconLink-DHFDOMzQ.js","/assets/IconList-D8IMu7vJ.js","/assets/IconListCheck-D8i9gist.js","/assets/IconLock-DbRYdSIG.js","/assets/IconMessagePlus-DlPJv5Eh.js","/assets/IconPalette-wgdKQ1AD.js","/assets/IconPencil-BReH74Ak.js","/assets/IconPlayerPlay-fpr4hjZA.js","/assets/IconPlus-fQXCnOCd.js","/assets/IconRowInsertTop-zj6eWjZQ.js","/assets/IconStrikethrough-CDF3-QhI.js","/assets/IconTable-BciPrxJA.js","/assets/IconTrash-DjH1M5_r.js","/assets/IconUser-CFKuW3zk.js","/assets/IconUsers-CEC3XHLJ.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-C-57Wm3A.js","/assets/PrivateRoute-xQZMjTrv.js","/assets/abnfDiagram-VCTEODGH-BB8UNQoN.js","/assets/alert-dialog-CvnQM-KK.js","/assets/analytics-BslyGoV2.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-Dh02TmW3.js","/assets/arc-DwrLx5se.js","/assets/architectureDiagram-5GKGNRK7-BKlVsTCh.js","/assets/avatar-_emXnmUK.js","/assets/avatar-stack-D6OnYZud.js","/assets/badge-Da18vX1e.js","/assets/band-fKh28Czc.js","/assets/band-numerics-DtnwMPsN.js","/assets/bar-chart-renderer-IB7oFGkY.js","/assets/blockDiagram-I7D4REHJ-BbNdysww.js","/assets/board-detail-BEHjVxwJ.js","/assets/board-document-mq8iZOxJ.js","/assets/board-export-DiMSHm7p.js","/assets/board-follow-bridge-DhlxbHHa.js","/assets/board-view-6F8r-LH7.js","/assets/brand-ground-BkkpsN-B.js","/assets/brand-notice-DuJ0CeW7.js","/assets/c4Diagram-7LVT6UL2-BiVa64M8.js","/assets/channel-B2q7Bq0w.js","/assets/chart-BRPjohbp.js","/assets/chart-editor-panel-CJSAzquZ.js","/assets/chart-object-layer-CzFBt8s0.js","/assets/chat-anchor-DXQ_ZqLC.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-BjJW4VQZ.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-D9LQBZn1.js","/assets/chat-panel-BGoa6Y6k.js","/assets/chat-panel-context-ChLK9h2h.js","/assets/chat-panel-slot-BtxGPOij.js","/assets/chat-qvrgUYMV.js","/assets/checkbox-oAEPXtgw.js","/assets/chunk-2Q5K7J3B-BMrIzurI.js","/assets/chunk-5VM5RSS4-B24qgwmJ.js","/assets/chunk-F27PBJKO-7TcTnkWM.js","/assets/chunk-IMKFNOWR-BwGeWrSy.js","/assets/chunk-JWPE2WC7-Dq3csvRw.js","/assets/chunk-POPQ4Y6H-BiHmF-i9.js","/assets/chunk-SVP7TREG-hFJLUuZl.js","/assets/chunk-TICWLB2K-BgOylgkL.js","/assets/chunk-XXDRQBXY-DSkVe_bn.js","/assets/classDiagram-ZZMXUADV-D9GlM4TP.js","/assets/classDiagram-v2-VYDZK3BY-DHiSyLRj.js","/assets/code-language-packs-CYGldBlc.js","/assets/color-swatch-button-Cjs7PSzl.js","/assets/conditional-format-panel-jGu7HhaW.js","/assets/context-menu-24rGbyb8.js","/assets/copy-demo-page-Bbygn-bF.js","/assets/cose-bilkent-JH36ORCC-Bq-HhXyq.js","/assets/cynefin-OW5HDTMX-DLZXaIj6.js","/assets/cynefinDiagram-5FMLGOSQ-C2h4MsK7.js","/assets/cytoscape.esm-BkiEEj3W.js","/assets/dagre-GXQ25YYZ-DZzGdCOA.js","/assets/data-validation-panel-BUASimSc.js","/assets/datasource-dialog-C2764tsG.js","/assets/datasource-selector-DWdD335b.js","/assets/datasource-view-KUZvOaDS.js","/assets/datasources-Ci30vQ-x.js","/assets/date-cell-enb4_Fo_.js","/assets/date-format-preference-XnDQXZGn.js","/assets/default-light-DSavBAML.js","/assets/defaultLocale-B5s4GzU9.js","/assets/diagram-S7CK7UJ4-ZgxEWl-3.js","/assets/diagram-UQ7AKVKN-DPqIHUR_.js","/assets/diagram-VSXAHHWV-BDr2AvB9.js","/assets/diagram-VX7I27RA-i7Z03v7k.js","/assets/diagram-Z3DM3KII-C8TECZHU.js","/assets/docs-detail-CvPVDhKt.js","/assets/docs-formatting-toolbar-BA7u1My9.js","/assets/document-analytics-Bzf6FaK5.js","/assets/document-detail-DL_OC3jX.js","/assets/document-link-CkKEMbA-.js","/assets/document-list-CZ6gzMB-.js","/assets/document-list-utils-D5g3i9af.js","/assets/document-type-meta-BC9C6-KK.js","/assets/documents-BnVkAe51.js","/assets/docx-actions-DMVe_8fh.js","/assets/download-file-DKNv1ebS.js","/assets/dropdown-menu-Da8HBLlb.js","/assets/ebnfDiagram-PWID7BFC-D-ResKAy.js","/assets/emoji-picker-BnqRtYD9.js","/assets/en_US-BFixbRZa.js","/assets/en_US-Cu_VOD08.js","/assets/erDiagram-RLTQ6QDP-D602oINr.js","/assets/export-utils-BLko-xOr.js","/assets/file-detail-D2PBSTO3.js","/assets/file-meta-Cry2L27K.js","/assets/fit-to-content-OUxvFC3P.js","/assets/flowDiagram-HODETNUW-cez2dJnM.js","/assets/folders-Ct_2ofxs.js","/assets/font-catalog.full-B6RIu-W0.js","/assets/font-files.data-DYiLiEwh.js","/assets/font-size-picker-Dp7WRgON.js","/assets/footer-OBBizGTW.js","/assets/ganttDiagram-EL5Y4UJY-Cw9RsF3U.js","/assets/generic-file-view-JNbW4OBR.js","/assets/gitGraphDiagram-WWUBYQGX-6cPwks6h.js","/assets/group-channels-CpWrjh68.js","/assets/history-panel-BAAlzgcf.js","/assets/image-cache-D1N9p-Fo.js","/assets/image-object-layer-ClrfrshR.js","/assets/image-upload-2ipaKxxl.js","/assets/index-BmazBv08.js","/assets/index-CwHJ4H-V.js","/assets/index-DIT0q_3N.js","/assets/index-Du2nXHCt.js","/assets/index-QjHh0g9i.css","/assets/index-kruQDAOp.js","/assets/infoDiagram-27XIBGKW-YQP_A5s6.js","/assets/init-V93U5Ve0.js","/assets/input-p_FJPUtp.js","/assets/invite-accept-C4uI031k.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-Cs_tlu0F.js","/assets/ishikawaDiagram-5VMMS53U-CyDgNABE.js","/assets/journeyDiagram-3NMN7TZE-Bf4-OJVB.js","/assets/kanban-definition-UXKFOSKX-D-F-OzJf.js","/assets/katex-42pIM-D0.js","/assets/label-BcIUIX05.js","/assets/lakehouse-feature-C4FR18_k.js","/assets/last-section-BjJUWWJC.js","/assets/layout-BPFu0yug.js","/assets/layout-jLWt7eoD.js","/assets/linear-CDAfDCw8.js","/assets/list-empty-state-4E9HE7Yl.js","/assets/load-error-state-CpvpSdqm.js","/assets/marketing-page-BEKbq9Dl.js","/assets/master-BIGu4LTP.js","/assets/memory-D5AwdiBJ.js","/assets/mermaid.core-CiEIKUR_.js","/assets/migrate-C8Rq5myg.js","/assets/mindmap-definition-YA3MSWOX-CR7qcUvn.js","/assets/mobile-slides-view-utNIvIbm.js","/assets/moderation-BKJTIF6Z.js","/assets/not-found-page-D1uEk36v.js","/assets/notes-detail-CtIUVZ0a.js","/assets/notes-editor-engine-DVM2XwsD.js","/assets/notes-toolbar-Cc8sKq9a.js","/assets/notes-view-VWhLeVfb.js","/assets/ordinal-Co5VFUv_.js","/assets/page-55FRq2lt.js","/assets/page-BJ_VFLzL.js","/assets/page-BQDVUoOG.js","/assets/page-BhLyzfmW.js","/assets/page-C1ZCnLiI.js","/assets/page-DTuqivwJ.js","/assets/page-title-DYApA8zF.js","/assets/pdf-CVg6rHJZ.js","/assets/pdf-D9QnBCT7.js","/assets/pdf-actions-Du-HC4y6.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-DVTm1pdS.js","/assets/pieDiagram-E7YTZNPT-Yi_2m9xM.js","/assets/pivot-editor-panel-BQwaDXwb.js","/assets/platform-CEW9VAeJ.js","/assets/popover-Cl9n1tiy.js","/assets/pptx-actions-C0QUs_Zk.js","/assets/preview-surface-B5dzPvxy.js","/assets/profile-card-C9HSyU5z.js","/assets/public-templates-BuqirsO9.js","/assets/purify.es-BEok1DAW.js","/assets/quadrantDiagram-AXDQQJYC-DtQv7o01.js","/assets/radio-group-DRnVQwHL.js","/assets/railroadDiagram-O6MQD6OU-Cgy1gyNp.js","/assets/report-queue-Ez97C7TN.js","/assets/requirementDiagram-BXWQKSXE-DMdw_d5q.js","/assets/revision-preview-CgTaA-u2.js","/assets/ruler-backdrop-Byt_kbMB.js","/assets/sankeyDiagram-P5KCCOFB-CPGAAPzJ.js","/assets/scroll-behavior-CfQP4dxo.js","/assets/section-CLlO6IHD.js","/assets/section-head-Br07xHJN.js","/assets/select-C0B5nMHj.js","/assets/send-to-chat-ClmNl8cd.js","/assets/send-to-chat-items-eemvpbCE.js","/assets/separator-ConIDIqC.js","/assets/sequenceDiagram-WJ2MYXX4-CEbMqMuI.js","/assets/shape-B80GtEFJ.js","/assets/share-links-CLttXge-.js","/assets/shared-document-CrM-FJv6.js","/assets/sheet-core-CXK9bldj.js","/assets/sheet-formula-eval-DcTQ2tzl.js","/assets/sheet-formula-parser-Dk8EVV5D.js","/assets/sheet-import-actions-HNMp2ko2.js","/assets/sheet-view-D1xCGbuw.js","/assets/shortcuts-help-dialog-DiAcIab2.js","/assets/side-panel-layout-U-15arua.js","/assets/site-header-BYi1VIPJ.js","/assets/site-pages-CqWokXkq.js","/assets/sizeCapture-INFHLROL-BzRs9ksW.js","/assets/skeleton-BxF0ches.js","/assets/slider-DpBZp3Wi.js","/assets/slides-detail-CUaiPEMs.js","/assets/slides-editor-engine-DzZeFuPI.js","/assets/slides-image-input-D-gRUsg8.js","/assets/slides-view-C7UNJt6A.js","/assets/stateDiagram-D77RDMKH-4Kcjxwwj.js","/assets/stateDiagram-v2-MP3YSRHH-CLI9ySce.js","/assets/string-Soed2ezU.js","/assets/swimlanes-42K2YHIH-Bj_eL3tj.js","/assets/swimlanesDiagram-VR7AAH4N-CqdTu5ZW.js","/assets/switch-jKRHQD2N.js","/assets/table-D3sXGpjB.js","/assets/table-grid-picker-Ccsv-JZu.js","/assets/tabs-C28sbA56.js","/assets/template-category-items-DegoNci1.js","/assets/template-gallery-CpHtf0Si.js","/assets/template-landing-CQI_WCzU.js","/assets/template-review-queue-DN7_4SnA.js","/assets/templates-DcAwLdB4.js","/assets/text-edit-section-BVvqmya_.js","/assets/textarea-A8sJFUYG.js","/assets/theme-panel-l407kAGP.js","/assets/thread-view-BgN41dGQ.js","/assets/time-KG7V5VmM.js","/assets/timeline-definition-24CTP7MA-BN9G0Twy.js","/assets/toggle-CG3XuSd8.js","/assets/toolbar-BqXFpasU.js","/assets/trash-page-KWFsOTNN.js","/assets/unread-dot-DhGN7rnQ.js","/assets/upload-kind-CfK-_SSA.js","/assets/upload-queue-B5A-1_zR.js","/assets/use-account-settings-DrVHamqK.js","/assets/use-chat-AxjrY5Zh.js","/assets/use-chat-badge-Ccf3PnV1.js","/assets/use-chat-stream-CV8emlps.js","/assets/use-coarse-pointer-tlwHvDRJ.js","/assets/use-discussion-signal-Y4H4jzI0.js","/assets/use-mobile-sheet-gestures-B5A8aRdX.js","/assets/use-moderation-D2j6Dxz5.js","/assets/use-object-layer-D0kFrTjn.js","/assets/use-presence-updater-EJG927Mi.js","/assets/use-reveal-b-KqGXD5.js","/assets/use-revision-history-B207T4IA.js","/assets/use-send-to-chat-DPBUq-xq.js","/assets/use-workspace-bots-xjFTWOrd.js","/assets/use-workspace-members-EmK91wN0.js","/assets/use-workspace-nav-items-kxOXA8xP.js","/assets/vendor-app-Dra3AuvI.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-3bkSpd7P.js","/assets/vendor-ui-history-ku6b8Gov.js","/assets/vendor-yorkie-CScUgnkS.js","/assets/vennDiagram-4TSXK5OY-Cr7NqBsm.js","/assets/views-trend-chart-BgASHkUL.js","/assets/wardleyDiagram-VM6X3IG4-CKlBrQUZ.js","/assets/wb-button-DToYAZd9.js","/assets/webhook-copy-EwRO-X7f.js","/assets/webhook-detail-page-DXNBsscn.js","/assets/webhooks-section-Basx9DJa.js","/assets/workspace-analytics-Bqo4MlLw.js","/assets/workspace-documents-DlI98poI.js","/assets/workspace-home-B2ZcJ01g.js","/assets/workspace-settings-CPsoK0q4.js","/assets/workspace-templates-A3MTKS0u.js","/assets/xychartDiagram-S5SC5T6Z-BPBqknjx.js","/assets/yield-Ck8uOiDY.js","/assets/yorkie-array-remove-BpW1lYRe.js","/assets/yorkie-board-store-DUrCG0de.js","/assets/yorkie-doc-store-iIa6xjHn.js","/assets/yorkie-plain-CcLb0xGe.js","/assets/yorkie-slides-store-Dx8Iojze.js","/assets/zoom-controller-CRq5xU1B.js"]};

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
