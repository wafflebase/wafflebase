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
const MANIFEST = {"version":"ef4dc6912ea16c1e","base":"/","precache":["/assets/PrivateRoute-C-Mxd3IL.js","/assets/analytics-Glrqb9yg.js","/assets/chat-DNHKtt_1.js","/assets/chat-cache-BjJW4VQZ.js","/assets/index-CmGDNC0_.js","/assets/index-ECqGRcYu.css","/assets/page-title-DYApA8zF.js","/assets/use-account-settings-Dhk0BB2e.js","/assets/use-chat-badge-DHPjLVJS.js","/assets/use-chat-stream-CKfL_xw8.js","/assets/use-view-analytics-e35v89vQ.js","/assets/vendor-app-Dra3AuvI.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-DJHfQYeS.js","/assets/vendor-yorkie-CScUgnkS.js"],"assets":["/assets/AuthorAvatar-2ZWY40zY.js","/assets/CommentSidePanel-B0B2o8wl.js","/assets/CommentThreadCard-vNY7YnzU.js","/assets/IconArrowDown-0I_kwJD3.js","/assets/IconArrowUp-CkUXXmWP.js","/assets/IconBorderAll-LZUwk9Mj.js","/assets/IconBrush-C3rDyFoc.js","/assets/IconCalendar-U16XJYEv.js","/assets/IconChevronRight-KlgojZJ2.js","/assets/IconChevronUp-C3LmhtVT.js","/assets/IconCopy-CEEHlCXV.js","/assets/IconCut-kmsLHbCs.js","/assets/IconDots-CESFe33E.js","/assets/IconDotsVertical-CFwnJVsx.js","/assets/IconDownload-TUkx-Tjo.js","/assets/IconExternalLink-BlVMwl5p.js","/assets/IconEye-J2WzyKer.js","/assets/IconEyeOff-dfM9Phxq.js","/assets/IconHash-B-pw8vK4.js","/assets/IconLink-C7Y6XZR3.js","/assets/IconList-BHXoDHlK.js","/assets/IconListCheck-Ip8b9rts.js","/assets/IconLock-_uBkPtxE.js","/assets/IconMessagePlus-DvhFa5iL.js","/assets/IconPalette-BS_jpNQK.js","/assets/IconPencil-DCXZ8Red.js","/assets/IconPlayerPlay-D3CSiliI.js","/assets/IconPlus-CVffONaL.js","/assets/IconRowInsertTop-BJyEOSyX.js","/assets/IconStrikethrough-CzmKEuyZ.js","/assets/IconTable-C_Wqi6ge.js","/assets/IconTrash-B8PGPGIh.js","/assets/IconUser-DfelBbwo.js","/assets/IconUsers-C-Jz0W_Y.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-H3IsaByk.js","/assets/PrivateRoute-C-Mxd3IL.js","/assets/abnfDiagram-VCTEODGH-CR7E5eqL.js","/assets/alert-dialog-CHUnedL3.js","/assets/analytics-Glrqb9yg.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-kFcdL4B4.js","/assets/arc-OC_8VU5N.js","/assets/architectureDiagram-5GKGNRK7-RMuxzmsR.js","/assets/avatar-B69VHah7.js","/assets/avatar-stack-QjISl_rp.js","/assets/badge-n0joDfQU.js","/assets/band-B1MjdIkq.js","/assets/band-numerics-HnRsZRou.js","/assets/bar-chart-renderer-nwOmQzPH.js","/assets/blockDiagram-I7D4REHJ-C3PUluKd.js","/assets/board-detail-DVrxZiPa.js","/assets/board-document-mq8iZOxJ.js","/assets/board-export-BKTxdY0Y.js","/assets/board-follow-bridge-DhlxbHHa.js","/assets/board-view-fJRnDNCK.js","/assets/brand-ground-Bqv9K5py.js","/assets/brand-notice-DuJ0CeW7.js","/assets/c4Diagram-7LVT6UL2-C2-5JAWg.js","/assets/channel-D01j6u5m.js","/assets/chart-editor-panel-Cw5rxi0K.js","/assets/chart-exHp6yuX.js","/assets/chart-object-layer-DuOL-Ysm.js","/assets/chat-DNHKtt_1.js","/assets/chat-anchor-CBCWmRiG.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-BjJW4VQZ.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-C-JN1yxg.js","/assets/chat-panel-Dr91OrEW.js","/assets/chat-panel-context-DEi3ubOR.js","/assets/chat-panel-slot-BiRbqkw7.js","/assets/checkbox-ogtuOvIF.js","/assets/chunk-2Q5K7J3B-fWsqlbl6.js","/assets/chunk-5VM5RSS4-OUUEhYY4.js","/assets/chunk-F27PBJKO-CxkrSGbP.js","/assets/chunk-IMKFNOWR-Bmsb1LBx.js","/assets/chunk-JWPE2WC7-C8VtyPOw.js","/assets/chunk-POPQ4Y6H-Dr6uqBmI.js","/assets/chunk-SVP7TREG-DCF1IU5r.js","/assets/chunk-TICWLB2K-BDkOOxR8.js","/assets/chunk-XXDRQBXY-bcTFNXwM.js","/assets/classDiagram-ZZMXUADV-ovrjTHNW.js","/assets/classDiagram-v2-VYDZK3BY-DgtZvsbd.js","/assets/code-language-packs-B4Cv_brS.js","/assets/color-swatch-button-ahFTFYmD.js","/assets/conditional-format-panel-Bbt40WG4.js","/assets/context-menu-BFRTyMxV.js","/assets/copy-demo-page-BF9hbo4k.js","/assets/cose-bilkent-JH36ORCC-R2MtBPkK.js","/assets/cynefin-OW5HDTMX-DLZXaIj6.js","/assets/cynefinDiagram-5FMLGOSQ-Bc-0yiFg.js","/assets/cytoscape.esm-BkiEEj3W.js","/assets/dagre-GXQ25YYZ-BzJTl2Qj.js","/assets/data-validation-panel-BKNlOtB7.js","/assets/datasource-dialog-CLRxKAUv.js","/assets/datasource-selector-96ShUXLX.js","/assets/datasource-view-C1fOyPq7.js","/assets/datasources-Bpi9r8P6.js","/assets/date-cell-enb4_Fo_.js","/assets/date-format-preference-XnDQXZGn.js","/assets/default-light-DSavBAML.js","/assets/defaultLocale-B5s4GzU9.js","/assets/diagram-S7CK7UJ4-DKw90aZn.js","/assets/diagram-UQ7AKVKN-CREOvM_S.js","/assets/diagram-VSXAHHWV-Cr9nOg3y.js","/assets/diagram-VX7I27RA-DSWwxdEX.js","/assets/diagram-Z3DM3KII-4nL1A9ob.js","/assets/docs-detail-CMd9X5Td.js","/assets/docs-formatting-toolbar-BBUZtX8C.js","/assets/document-analytics-CVwMuq1y.js","/assets/document-detail-ClCXjkzg.js","/assets/document-link-CkKEMbA-.js","/assets/document-list-BfBhbrNT.js","/assets/document-list-utils-D5g3i9af.js","/assets/document-type-meta-bBvZUUpr.js","/assets/documents-BhquYvpE.js","/assets/docx-actions-iT5f6I3G.js","/assets/download-file-NxFKvTcT.js","/assets/dropdown-menu-BgdAqi38.js","/assets/ebnfDiagram-PWID7BFC-EL8i5o1n.js","/assets/emoji-picker-DNazel4r.js","/assets/en_US-BFixbRZa.js","/assets/en_US-Cu_VOD08.js","/assets/erDiagram-RLTQ6QDP-LdWOVH8W.js","/assets/export-utils-buGYYzI9.js","/assets/file-detail-BBeu0f3W.js","/assets/file-meta-CVlp61jF.js","/assets/fit-to-content-Dv8R2KhV.js","/assets/flowDiagram-HODETNUW-BgDBZmo5.js","/assets/folders-BGEhxMwE.js","/assets/font-catalog.full-B6RIu-W0.js","/assets/font-files.data-DYiLiEwh.js","/assets/font-size-picker-CrrHnd8f.js","/assets/footer-CLU-uki1.js","/assets/ganttDiagram-EL5Y4UJY-BTrGIYws.js","/assets/generic-file-view-APQxUPeD.js","/assets/gitGraphDiagram-WWUBYQGX-C_2jtWb_.js","/assets/group-channels-CpWrjh68.js","/assets/history-panel-Cu4zZsX1.js","/assets/image-cache-D1N9p-Fo.js","/assets/image-object-layer-9KCDBiEy.js","/assets/image-upload-B0H-qUku.js","/assets/index-CVY3kXeX.js","/assets/index-CmGDNC0_.js","/assets/index-D1cGiy8P.js","/assets/index-DIjgNzQD.js","/assets/index-ECqGRcYu.css","/assets/index-YbOjoPG7.js","/assets/infoDiagram-27XIBGKW-CKhKan31.js","/assets/init-V93U5Ve0.js","/assets/input-kTAsg6ak.js","/assets/invite-accept-CTQbqZNY.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-DWtJOpCI.js","/assets/ishikawaDiagram-5VMMS53U-Qu0LIQlO.js","/assets/journeyDiagram-3NMN7TZE-B9afCv5j.js","/assets/kanban-definition-UXKFOSKX-BqxxMMHP.js","/assets/katex-42pIM-D0.js","/assets/label-DSU7V_aq.js","/assets/lakehouse-feature-EW-2w1th.js","/assets/last-section-BjJUWWJC.js","/assets/layout-CeRCNcJo.js","/assets/layout-Dxveapup.js","/assets/linear-tm6qIpHt.js","/assets/list-empty-state-Czx1NLNB.js","/assets/load-error-state-CosKlgEk.js","/assets/marketing-page-CrgymWcV.js","/assets/master-BIGu4LTP.js","/assets/memory-B7OpgSCh.js","/assets/mermaid.core-DmmBPSH2.js","/assets/migrate-CwLBYGD8.js","/assets/mindmap-definition-YA3MSWOX-BGAUjqcD.js","/assets/mobile-slides-view-CieogltS.js","/assets/moderation-B6GYMZYt.js","/assets/not-found-page-Dzn81Mux.js","/assets/notes-detail-CukN42ay.js","/assets/notes-editor-engine-B_8ef_i1.js","/assets/notes-toolbar-RaBfYDJw.js","/assets/notes-zoom-BGqeQVbG.js","/assets/ordinal-LFPx-PxF.js","/assets/page-BCy9EgcC.js","/assets/page-BL7hs8rR.js","/assets/page-Bwsi0gp3.js","/assets/page-CQK54xJK.js","/assets/page-CdV_FTKl.js","/assets/page-bRvUFurx.js","/assets/page-title-DYApA8zF.js","/assets/pdf-CVg6rHJZ.js","/assets/pdf-Cgia0SEi.js","/assets/pdf-actions-Cv6nDvt8.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-BTMQ7kHW.js","/assets/pieDiagram-E7YTZNPT-BEn57Glw.js","/assets/pivot-editor-panel-CJMp4KUv.js","/assets/platform-CEW9VAeJ.js","/assets/popover-CiTzhJB_.js","/assets/pptx-actions-YNe7jjqP.js","/assets/preview-surface-Oq6qxDuY.js","/assets/profile-card-BP5tMd0u.js","/assets/public-templates-CW63ZTdU.js","/assets/purify.es-BEok1DAW.js","/assets/quadrantDiagram-AXDQQJYC-lPBl--Po.js","/assets/radio-group-BW6G50zL.js","/assets/railroadDiagram-O6MQD6OU-2pMl7Esm.js","/assets/report-queue-DL5tuDKU.js","/assets/requirementDiagram-BXWQKSXE-1hs1lXdc.js","/assets/revision-preview-zzIFfmeZ.js","/assets/ruler-backdrop-DaFykeW4.js","/assets/sankeyDiagram-P5KCCOFB-BJtiGdJM.js","/assets/scroll-behavior-CfQP4dxo.js","/assets/section-CVQoCq0I.js","/assets/section-head-Dy46dVAL.js","/assets/select-GKRsu-Z2.js","/assets/send-to-chat-ClmNl8cd.js","/assets/separator-BpEIjx6D.js","/assets/sequenceDiagram-WJ2MYXX4-DhGhEle5.js","/assets/shape-C_hc408k.js","/assets/share-links-BORDu8GD.js","/assets/shared-document-CQ23SA0J.js","/assets/sheet-core-C-Ebov0x.js","/assets/sheet-formula-eval-Ct8rdW3b.js","/assets/sheet-formula-parser-Dk8EVV5D.js","/assets/sheet-import-actions-Bx-lR02v.js","/assets/sheet-view-BNA7RyL2.js","/assets/shortcuts-help-dialog-D0WzaEUo.js","/assets/side-panel-layout-DJCg-bPr.js","/assets/site-header-C4A3WROg.js","/assets/site-pages-CqWokXkq.js","/assets/sizeCapture-INFHLROL-CQghwXoL.js","/assets/skeleton-B-rOmsq6.js","/assets/slider-B-Zc3S3E.js","/assets/slides-detail-ClGnykVR.js","/assets/slides-editor-engine-CLfEEp7h.js","/assets/slides-fit-chip-DU4QudvI.js","/assets/slides-image-input-erwKhW78.js","/assets/slides-view-CoCQlwR3.js","/assets/slides-view-memory-D3R_XrDJ.js","/assets/stateDiagram-D77RDMKH-DqXFyEMC.js","/assets/stateDiagram-v2-MP3YSRHH-sYXD0JVu.js","/assets/string-Soed2ezU.js","/assets/swimlanes-42K2YHIH-DsOmeJ-l.js","/assets/swimlanesDiagram-VR7AAH4N-C27dENaP.js","/assets/switch-D9L9E-i_.js","/assets/table-Bvsii_ul.js","/assets/table-grid-picker-Ccsv-JZu.js","/assets/tabs-DV1zqam3.js","/assets/template-category-items-Bt0RYp0G.js","/assets/template-gallery-C8yA9HsV.js","/assets/template-landing-j84PuKAh.js","/assets/template-review-queue-DEY8sNky.js","/assets/templates-CGbjIY84.js","/assets/text-edit-section-Dm4FDlGX.js","/assets/textarea-C3aW42Nm.js","/assets/theme-panel-C5mA_LWK.js","/assets/thread-view-B-f0VY2r.js","/assets/time-CllWsTX7.js","/assets/timeline-definition-24CTP7MA-AozTI2Qr.js","/assets/toggle-BLDemNlq.js","/assets/toolbar-CRMEYJ6c.js","/assets/trash-page-VHPVHzuW.js","/assets/unread-dot-3XYtLjXj.js","/assets/upload-kind-CfK-_SSA.js","/assets/upload-queue-1YlBIB7j.js","/assets/use-account-settings-Dhk0BB2e.js","/assets/use-chat-BHANQMiw.js","/assets/use-chat-badge-DHPjLVJS.js","/assets/use-chat-stream-CKfL_xw8.js","/assets/use-coarse-pointer-tlwHvDRJ.js","/assets/use-discussion-signal-CcEWP8Gs.js","/assets/use-mobile-sheet-gestures-Bv40ECbJ.js","/assets/use-moderation-DfVPZomZ.js","/assets/use-object-layer-C8DLm3Uv.js","/assets/use-presence-updater-CPkCro1c.js","/assets/use-reveal-DofrClfB.js","/assets/use-revision-history-CC0WwU0O.js","/assets/use-send-to-chat-CPMXwBIV.js","/assets/use-view-analytics-e35v89vQ.js","/assets/use-workspace-bots-J-UAJ8Ez.js","/assets/use-workspace-members-Dvz5KiL4.js","/assets/use-workspace-nav-items-BUSknsnV.js","/assets/vendor-app-Dra3AuvI.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-DJHfQYeS.js","/assets/vendor-ui-history-CKpG5IEG.js","/assets/vendor-yorkie-CScUgnkS.js","/assets/vennDiagram-4TSXK5OY-BpXBCbd5.js","/assets/views-trend-chart--yvaxEnk.js","/assets/wardleyDiagram-VM6X3IG4-DYR252iV.js","/assets/wb-button-EvMRSDei.js","/assets/webhook-copy-EwRO-X7f.js","/assets/webhook-detail-page-67vLdtay.js","/assets/webhooks-section-BCzftjWy.js","/assets/workspace-analytics-Byii32zh.js","/assets/workspace-documents-Dl9E6KGe.js","/assets/workspace-home-D7I17ysI.js","/assets/workspace-settings-eGRG0teA.js","/assets/workspace-templates-CkguBiAy.js","/assets/xychartDiagram-S5SC5T6Z-BhzvTGas.js","/assets/yield-Ck8uOiDY.js","/assets/yorkie-array-remove-Br1QbcFe.js","/assets/yorkie-board-store-DCA-lNky.js","/assets/yorkie-doc-store-C7tLw5Ee.js","/assets/yorkie-plain-CcLb0xGe.js","/assets/yorkie-slides-store-1uk8P3Iz.js","/assets/zoom-anchor-DAVAtYmw.js","/assets/zoom-control-kmDYStrj.js","/assets/zoom-labels-CRl7v6Tu.js","/assets/zoom-persistence-BUymb6iS.js","/assets/zoom-toast-C614Qfk4.js"]};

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
