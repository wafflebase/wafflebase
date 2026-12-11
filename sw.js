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
const MANIFEST = {"version":"3daefca910037ffc","base":"/","precache":["/assets/PrivateRoute-CN5JRXiw.js","/assets/analytics-mvxMg1WO.js","/assets/chat-CBPNhKec.js","/assets/chat-cache-BjJW4VQZ.js","/assets/index-ECqGRcYu.css","/assets/index-KngfoM0j.js","/assets/page-title-DYApA8zF.js","/assets/use-account-settings-DfaiTeiS.js","/assets/use-chat-badge-B_7bGL-d.js","/assets/use-chat-stream-upjeElar.js","/assets/use-view-analytics-BUBY7XQG.js","/assets/vendor-app-Dra3AuvI.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-DJHfQYeS.js","/assets/vendor-yorkie-CTmQ8bwP.js"],"assets":["/assets/AuthorAvatar-D555nPW7.js","/assets/CommentSidePanel-ACSOL_D1.js","/assets/CommentThreadCard-0V-4qtvN.js","/assets/IconArrowDown-VpcliHl_.js","/assets/IconArrowUp-DS_I7ake.js","/assets/IconBorderAll-Ji-MmVCs.js","/assets/IconBrush-iUraIvpA.js","/assets/IconCalendar-CRg_GIc8.js","/assets/IconChevronRight-BZ9fMZgA.js","/assets/IconChevronUp-BsSLduof.js","/assets/IconCopy-uWsG-6pS.js","/assets/IconCut-DIZrjfH2.js","/assets/IconDots-C5vDFAvM.js","/assets/IconDotsVertical-BEUbks5L.js","/assets/IconDownload-Dj1G6EP1.js","/assets/IconExternalLink-BuSlti_L.js","/assets/IconEye-5iEuRAbl.js","/assets/IconEyeOff-BFwuhvc3.js","/assets/IconHash-DkZ-mhGA.js","/assets/IconLink-CpmwJ2L9.js","/assets/IconList-HXE5ZrkP.js","/assets/IconListCheck-NsCrU16H.js","/assets/IconLock-CHaXq1pJ.js","/assets/IconMessagePlus-BvgRRCaL.js","/assets/IconPalette-DMSw9Jrp.js","/assets/IconPencil-54cXLjAY.js","/assets/IconPlayerPlay-zdfsSbUB.js","/assets/IconPlus-DzY6COJ1.js","/assets/IconRowInsertTop-8d08EXX0.js","/assets/IconStrikethrough-DcrDNgfC.js","/assets/IconTable-C3bDLvaP.js","/assets/IconTrash-B6TSZqtS.js","/assets/IconUser-cKRzhBI4.js","/assets/IconUsers-Bqq_KEd6.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-DtlFOzD3.js","/assets/PrivateRoute-CN5JRXiw.js","/assets/abnfDiagram-VCTEODGH-3aFTjcYe.js","/assets/alert-dialog-SM2oN9G-.js","/assets/analytics-mvxMg1WO.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-BdZlwSHc.js","/assets/arc-OC_8VU5N.js","/assets/architectureDiagram-5GKGNRK7-Dbjafn7I.js","/assets/avatar-DxUZv13H.js","/assets/avatar-stack-BnXxwwwO.js","/assets/badge-Ow0TuYQu.js","/assets/band-B1MjdIkq.js","/assets/band-numerics-HbA6pA_y.js","/assets/bar-chart-renderer-NKhbeyVd.js","/assets/blockDiagram-I7D4REHJ-BpnZH43h.js","/assets/board-detail-D0wPv9lk.js","/assets/board-document-mq8iZOxJ.js","/assets/board-export-DrONW0yK.js","/assets/board-follow-bridge-DhlxbHHa.js","/assets/board-view-0GGvegLs.js","/assets/brand-ground-D5LFgLez.js","/assets/brand-notice-DuJ0CeW7.js","/assets/c4Diagram-7LVT6UL2-CybZZXwN.js","/assets/channel-oP6JIaFj.js","/assets/chart-Bfb16k4G.js","/assets/chart-editor-panel-DYtu7CN3.js","/assets/chart-object-layer-qhbyoj1y.js","/assets/chat-CBPNhKec.js","/assets/chat-anchor-zbfZWAlh.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-BjJW4VQZ.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-Cy_fHvz4.js","/assets/chat-panel-CsmC6mtZ.js","/assets/chat-panel-context-BWn0UXdt.js","/assets/chat-panel-slot-pQieL85g.js","/assets/checkbox-DcUr82im.js","/assets/chunk-2Q5K7J3B-D3JWKvyC.js","/assets/chunk-5VM5RSS4-Bgc4C1DI.js","/assets/chunk-F27PBJKO-CLdePJ4m.js","/assets/chunk-IMKFNOWR-BdGZNezS.js","/assets/chunk-JWPE2WC7-CQp9-zp6.js","/assets/chunk-POPQ4Y6H-CabMQUx9.js","/assets/chunk-SVP7TREG-CFhaAJkq.js","/assets/chunk-TICWLB2K-Dn55l554.js","/assets/chunk-XXDRQBXY-C6YzsGkU.js","/assets/classDiagram-ZZMXUADV-DG5XaDJ0.js","/assets/classDiagram-v2-VYDZK3BY-Dh8nOiTu.js","/assets/code-language-packs-CVbhA-fv.js","/assets/color-swatch-button-DIPJe9zG.js","/assets/conditional-format-panel-fE_yD55y.js","/assets/context-menu-CfxCW0i-.js","/assets/copy-demo-page-DhP-tAfW.js","/assets/cose-bilkent-JH36ORCC-Cv26P6Ib.js","/assets/cynefin-OW5HDTMX-DLZXaIj6.js","/assets/cynefinDiagram-5FMLGOSQ-DQB-HEwb.js","/assets/cytoscape.esm-BkiEEj3W.js","/assets/dagre-GXQ25YYZ-kBASM4PO.js","/assets/data-validation-panel-B0PcJTJ8.js","/assets/datasource-dialog-DJkaXGcj.js","/assets/datasource-selector-bjLNrvSA.js","/assets/datasource-view-C07OL9JF.js","/assets/datasources-Bl-535UD.js","/assets/date-cell-enb4_Fo_.js","/assets/date-format-preference-XnDQXZGn.js","/assets/default-light-DSavBAML.js","/assets/defaultLocale-B5s4GzU9.js","/assets/diagram-S7CK7UJ4-BGnAMLXK.js","/assets/diagram-UQ7AKVKN-Cjyuaw-P.js","/assets/diagram-VSXAHHWV-B5BfYwoY.js","/assets/diagram-VX7I27RA-0KJSmjzc.js","/assets/diagram-Z3DM3KII-eTIFdIYs.js","/assets/docs-detail-kVnxPUhj.js","/assets/docs-formatting-toolbar-B0og9lYz.js","/assets/document-analytics-CwypA7kF.js","/assets/document-detail-D0Ug90dN.js","/assets/document-link-CkKEMbA-.js","/assets/document-list-B0eBkW3o.js","/assets/document-list-utils-D5g3i9af.js","/assets/document-type-meta-NvnBppCw.js","/assets/documents-CZd0oPAP.js","/assets/docx-actions-BeSzairs.js","/assets/download-file-Cxq3zIG_.js","/assets/dropdown-menu-V62yPmCl.js","/assets/ebnfDiagram-PWID7BFC-BCQorifg.js","/assets/emoji-picker-DU6ouR6d.js","/assets/en_US-BFixbRZa.js","/assets/en_US-Cu_VOD08.js","/assets/erDiagram-RLTQ6QDP-ChueUS_0.js","/assets/export-utils-Bf8E8r5w.js","/assets/file-detail-CQ0dyXna.js","/assets/file-meta-Dz3f92Vb.js","/assets/fit-to-content-BAPf4rB6.js","/assets/flowDiagram-HODETNUW-CXGVpOEk.js","/assets/folders-DsX5yKmY.js","/assets/font-catalog.full-B6RIu-W0.js","/assets/font-files.data-DYiLiEwh.js","/assets/font-size-picker-B677uSPB.js","/assets/footer-BI2uHbOK.js","/assets/ganttDiagram-EL5Y4UJY-fBpUHTw6.js","/assets/generic-file-view-Bbfncs1P.js","/assets/gitGraphDiagram-WWUBYQGX-Bz4l-euj.js","/assets/group-channels-CpWrjh68.js","/assets/history-panel-R-x3oESl.js","/assets/image-cache-D1N9p-Fo.js","/assets/image-object-layer-BBv0zdus.js","/assets/image-upload-CEx_T4Md.js","/assets/index-BgM5YtVr.js","/assets/index-CG94pI2m.js","/assets/index-Di2DVcnU.js","/assets/index-ECqGRcYu.css","/assets/index-KngfoM0j.js","/assets/index-ufsQXd4j.js","/assets/infoDiagram-27XIBGKW-DmcE9zSY.js","/assets/init-V93U5Ve0.js","/assets/input-qGVMH24q.js","/assets/invite-accept-BH1DMk4g.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-CfwMqHzu.js","/assets/ishikawaDiagram-5VMMS53U-DYA41aY2.js","/assets/journeyDiagram-3NMN7TZE-73qzntBY.js","/assets/kanban-definition-UXKFOSKX-BE_PtK5g.js","/assets/katex-42pIM-D0.js","/assets/label-CzZryf1t.js","/assets/lakehouse-feature-fNi3o9ZR.js","/assets/last-section-BjJUWWJC.js","/assets/layout-DRK-5hEL.js","/assets/layout-DnEXtPjr.js","/assets/linear-tm6qIpHt.js","/assets/list-empty-state-DnGoUVXr.js","/assets/load-error-state-k1tMsI4Q.js","/assets/marketing-page-b3Ml4ZHw.js","/assets/master-BIGu4LTP.js","/assets/memory-CkpGrhp3.js","/assets/mermaid.core-k12v8OA_.js","/assets/migrate-CvepJOa5.js","/assets/mindmap-definition-YA3MSWOX-C83oynXq.js","/assets/mobile-slides-view-PgPGBKSW.js","/assets/moderation-BANf8Uj1.js","/assets/not-found-page-Nsxcbjyx.js","/assets/notes-detail-BOcPwz28.js","/assets/notes-editor-engine-BO4CY35Z.js","/assets/notes-toolbar-BRldFMGo.js","/assets/notes-zoom-mpeVHgyG.js","/assets/ordinal-LFPx-PxF.js","/assets/page-8eZQ4_16.js","/assets/page-B7v6YP6q.js","/assets/page-B9T-ZBfe.js","/assets/page-BFBo9zZT.js","/assets/page-CkSQukE2.js","/assets/page-D8N4Q4g-.js","/assets/page-title-DYApA8zF.js","/assets/pdf-CVg6rHJZ.js","/assets/pdf-CtWY6_vJ.js","/assets/pdf-actions-QhzqocHA.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-DUU_ojTw.js","/assets/pieDiagram-E7YTZNPT-DDmfm08I.js","/assets/pivot-editor-panel-HHzrChuw.js","/assets/platform-CEW9VAeJ.js","/assets/popover-CSyjnosC.js","/assets/pptx-actions-DXiw10qp.js","/assets/preview-surface-BZOsujQX.js","/assets/profile-card-Bt72GUZZ.js","/assets/public-templates-ChXm8sTV.js","/assets/purify.es-BEok1DAW.js","/assets/quadrantDiagram-AXDQQJYC-9imyfEk8.js","/assets/radio-group-BD6RUWYm.js","/assets/railroadDiagram-O6MQD6OU-CY6vERkF.js","/assets/report-Dc259ONp.js","/assets/report-queue-6hpT-RVC.js","/assets/requirementDiagram-BXWQKSXE-CerRisWe.js","/assets/revision-preview-kb1ax1Gb.js","/assets/ruler-backdrop-Cmo3-A1_.js","/assets/sankeyDiagram-P5KCCOFB-BB2re7gN.js","/assets/scroll-behavior-CfQP4dxo.js","/assets/section-CZ8eMOxI.js","/assets/section-head-D1Eqn6bu.js","/assets/select-By7ke1uH.js","/assets/send-to-chat-ClmNl8cd.js","/assets/separator-Dv5_Vj3o.js","/assets/sequenceDiagram-WJ2MYXX4-BlfZjdT6.js","/assets/shape-CdT5xw2D.js","/assets/shape-object-layer-N03Z3WCO.js","/assets/share-links-6iuxPskR.js","/assets/shared-document-Cb7Vo1iQ.js","/assets/sheet-core-4YUEscwE.js","/assets/sheet-formula-eval-DoAYmmpg.js","/assets/sheet-formula-parser-Dk8EVV5D.js","/assets/sheet-import-actions-QZNCrEBL.js","/assets/sheet-view-BHe3xgn_.js","/assets/shortcuts-help-dialog-DYJB4n44.js","/assets/side-panel-layout-KhmwJh4D.js","/assets/site-header-D3IVeHMf.js","/assets/site-pages-CqWokXkq.js","/assets/sizeCapture-INFHLROL-C_xhSDd_.js","/assets/skeleton-CAMsXFtJ.js","/assets/slider-D7ga4Jwt.js","/assets/slides-detail-CMI2I36C.js","/assets/slides-editor-engine-CkxCHRc2.js","/assets/slides-fit-chip-BJAUww_h.js","/assets/slides-image-input-DIJH5Xuh.js","/assets/slides-view-BAKG8R-g.js","/assets/slides-view-memory-BoYGQfvk.js","/assets/stateDiagram-D77RDMKH-Cd3cjFaQ.js","/assets/stateDiagram-v2-MP3YSRHH-DQ7BYSdp.js","/assets/string-Soed2ezU.js","/assets/swimlanes-42K2YHIH-DI6yf6TD.js","/assets/swimlanesDiagram-VR7AAH4N-Crj2gL3U.js","/assets/switch-hMeYmDuI.js","/assets/table-DOHaoDo0.js","/assets/table-grid-picker-Ccsv-JZu.js","/assets/tabs-Bixl4Fcu.js","/assets/template-category-items-D9VjhIjl.js","/assets/template-gallery-BJmCBggU.js","/assets/template-landing-BsuRp-KG.js","/assets/template-review-queue-UDcWU1KQ.js","/assets/templates-CzYQQ8vj.js","/assets/text-edit-section-vvtaHV6V.js","/assets/textarea-OkKL0WDA.js","/assets/theme-panel-DT-ELyfA.js","/assets/thread-view-DHTHGIhI.js","/assets/time-CllWsTX7.js","/assets/timeline-definition-24CTP7MA-DTmv-y1C.js","/assets/toggle-Cen7G3Ka.js","/assets/toolbar-O1JG48Y4.js","/assets/trash-page-kaiXTYHX.js","/assets/unread-dot-6rWsoK40.js","/assets/upload-kind-CfK-_SSA.js","/assets/upload-queue-0c3EZijl.js","/assets/use-account-settings-DfaiTeiS.js","/assets/use-chat-BZ59qiox.js","/assets/use-chat-badge-B_7bGL-d.js","/assets/use-chat-stream-upjeElar.js","/assets/use-coarse-pointer-tlwHvDRJ.js","/assets/use-discussion-signal-BCpEERBk.js","/assets/use-mobile-sheet-gestures-CR1E8m9a.js","/assets/use-moderation-BzaEpbZZ.js","/assets/use-object-layer-BZgFysHa.js","/assets/use-presence-updater-BvIBjVqX.js","/assets/use-reveal-AJ6DF8uP.js","/assets/use-revision-history-yFmALjVf.js","/assets/use-send-to-chat-Kv7CDL24.js","/assets/use-view-analytics-BUBY7XQG.js","/assets/use-workspace-bots-C2EXsop-.js","/assets/use-workspace-members-BFGQA5Gt.js","/assets/use-workspace-nav-items-D6OxNPOR.js","/assets/vendor-app-Dra3AuvI.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-DJHfQYeS.js","/assets/vendor-ui-history-CKpG5IEG.js","/assets/vendor-yorkie-CTmQ8bwP.js","/assets/vennDiagram-4TSXK5OY-Cs64qoZx.js","/assets/views-trend-chart-CEgwjWvE.js","/assets/wardleyDiagram-VM6X3IG4-CAx3JIxP.js","/assets/wb-button-B2FeJJK-.js","/assets/webhook-copy-EwRO-X7f.js","/assets/webhook-detail-page-DGGM1JY4.js","/assets/webhooks-section-bXj-a3DP.js","/assets/workspace-analytics-DZvCSo0c.js","/assets/workspace-documents-CZkyGxMJ.js","/assets/workspace-home-BrL_uips.js","/assets/workspace-settings-Cvqn23n0.js","/assets/workspace-templates-DyMo_kQm.js","/assets/xlsx-drawing-parser-Dbwrt2HY.js","/assets/xychartDiagram-S5SC5T6Z-C0gv23HY.js","/assets/yield-Ck8uOiDY.js","/assets/yorkie-array-remove-C4_xKOjQ.js","/assets/yorkie-board-store-C8sroli1.js","/assets/yorkie-doc-store-Bor9AxqO.js","/assets/yorkie-plain-CcLb0xGe.js","/assets/yorkie-slides-store-B452GB6i.js","/assets/zoom-anchor-DAVAtYmw.js","/assets/zoom-control-BELdJ953.js","/assets/zoom-labels-CRl7v6Tu.js","/assets/zoom-persistence-Cauc7u8X.js","/assets/zoom-toast-CTq9OZOZ.js"]};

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
