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
const MANIFEST = {"version":"8d6b32d712966a3e","base":"/","precache":["/assets/PrivateRoute-pNPcCzNi.js","/assets/analytics-bmz6xsEN.js","/assets/chat-DdGv8z46.js","/assets/chat-cache-BjJW4VQZ.js","/assets/index-C3PSR7dm.css","/assets/index-CchS4ygl.js","/assets/page-title-DYApA8zF.js","/assets/use-account-settings-DHSjym5Y.js","/assets/use-chat-badge-g_44CfJv.js","/assets/use-chat-stream-C44cU2k1.js","/assets/use-view-analytics-H-qUEir5.js","/assets/vendor-app-Dra3AuvI.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-D6If_8Sd.js","/assets/vendor-yorkie-CTmQ8bwP.js"],"assets":["/assets/AuthorAvatar-ChH0xLRa.js","/assets/CommentSidePanel-CaRqc863.js","/assets/CommentThreadCard-Y2M5L1ah.js","/assets/IconArrowDown-BA3IO8t8.js","/assets/IconArrowUp-CJAc5Ant.js","/assets/IconBorderAll-CSoFNEbA.js","/assets/IconBrush-dOUsYyHA.js","/assets/IconCalendar-S9JsN15J.js","/assets/IconChevronRight-Luc7fU_L.js","/assets/IconChevronUp-DzH9R0FT.js","/assets/IconCopy-ZYyI32GN.js","/assets/IconCut-CqanK2o2.js","/assets/IconDots-BiZTyKzH.js","/assets/IconDotsVertical-Cx7pogLo.js","/assets/IconDownload-Bka76h6B.js","/assets/IconExternalLink-BB4qt0oy.js","/assets/IconEye-Szl_h1yI.js","/assets/IconEyeOff-DjrEyTJ5.js","/assets/IconHash-CMEG6hTj.js","/assets/IconLink-Dp0VmsHg.js","/assets/IconList-wSlIyQpI.js","/assets/IconListCheck-C1UUvmAp.js","/assets/IconLock-Cr20lKwL.js","/assets/IconMessagePlus-cpah8lXK.js","/assets/IconPalette-BbB-jC9C.js","/assets/IconPencil-DJ3YACjZ.js","/assets/IconPlayerPlay-C6u8zAsx.js","/assets/IconPlus-Cv4amf9q.js","/assets/IconRowInsertTop-B6Wb4nob.js","/assets/IconStrikethrough-BCmpS79h.js","/assets/IconTable-DLVfDeQE.js","/assets/IconTrash-Dsk0qGUs.js","/assets/IconUser-U1vp1XPK.js","/assets/IconUsers-CeRplN5U.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-BgZfOsTM.js","/assets/PrivateRoute-pNPcCzNi.js","/assets/abnfDiagram-VCTEODGH-BTCPHkL9.js","/assets/alert-dialog-Bk3V1yJV.js","/assets/analytics-bmz6xsEN.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-bnBBkx7f.js","/assets/arc-OC_8VU5N.js","/assets/architectureDiagram-5GKGNRK7-ChfgCR1V.js","/assets/avatar-DvQMMXSR.js","/assets/avatar-stack-BicjPhqj.js","/assets/badge-DWdjqsTZ.js","/assets/band-B1MjdIkq.js","/assets/band-numerics-TV1ZZ_wX.js","/assets/bar-chart-renderer-D_GShvVC.js","/assets/blockDiagram-I7D4REHJ-DfUHs0tk.js","/assets/board-detail-BP7uZDm4.js","/assets/board-document-mq8iZOxJ.js","/assets/board-export-BeAEHWFc.js","/assets/board-follow-bridge-DhlxbHHa.js","/assets/board-view-CBYkmqzw.js","/assets/brand-ground-DGCveYOF.js","/assets/brand-notice-DuJ0CeW7.js","/assets/c4Diagram-7LVT6UL2-MPYEz-1p.js","/assets/channel-hJklVnKL.js","/assets/chart-CEv94ds9.js","/assets/chart-editor-panel-BksmOOyA.js","/assets/chart-object-layer-9lWj1SDk.js","/assets/chat-DdGv8z46.js","/assets/chat-anchor-CBV0fhVv.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-BjJW4VQZ.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-8q9wZabe.js","/assets/chat-panel-context-Cl7VgWeV.js","/assets/chat-panel-oHfqyePd.js","/assets/chat-panel-slot-B4THYutz.js","/assets/checkbox-cxsnvmKR.js","/assets/chunk-2Q5K7J3B-BTEKpaEb.js","/assets/chunk-5VM5RSS4-CkaDATo0.js","/assets/chunk-F27PBJKO-BJ0Mry2V.js","/assets/chunk-IMKFNOWR-CpGgiaii.js","/assets/chunk-JWPE2WC7-DM2zZ9A8.js","/assets/chunk-POPQ4Y6H-MBzxGNRJ.js","/assets/chunk-SVP7TREG-Ct23R8gB.js","/assets/chunk-TICWLB2K-DIWLTMS_.js","/assets/chunk-XXDRQBXY-7gwSI4mt.js","/assets/classDiagram-ZZMXUADV-C7L3zwUS.js","/assets/classDiagram-v2-VYDZK3BY-Y-p8TLJU.js","/assets/code-language-packs-C5xnOvGd.js","/assets/color-swatch-button--WrR23ds.js","/assets/conditional-format-panel-DtCErVma.js","/assets/context-menu-Dg4TaT_U.js","/assets/copy-demo-page-DBWj-_Nk.js","/assets/cose-bilkent-JH36ORCC-PUuaWbKF.js","/assets/cynefin-OW5HDTMX-DLZXaIj6.js","/assets/cynefinDiagram-5FMLGOSQ-CZnXZyPB.js","/assets/cytoscape.esm-BkiEEj3W.js","/assets/dagre-GXQ25YYZ-yBJhXH2K.js","/assets/data-validation-panel-lHQeYAgS.js","/assets/datasource-dialog-B0E39tAp.js","/assets/datasource-selector-BAXUHQs3.js","/assets/datasource-view-Dj5WPsiF.js","/assets/datasources-Cg3pGZaY.js","/assets/date-cell-Dpx9hN7v.js","/assets/date-format-preference-XnDQXZGn.js","/assets/default-light-DSavBAML.js","/assets/defaultLocale-B5s4GzU9.js","/assets/diagram-S7CK7UJ4-TDtGiySB.js","/assets/diagram-UQ7AKVKN-DhM1w3h_.js","/assets/diagram-VSXAHHWV-o0kk9b4n.js","/assets/diagram-VX7I27RA-DV2v6r_b.js","/assets/diagram-Z3DM3KII-BQdckjev.js","/assets/docs-detail-BKfr083w.js","/assets/docs-formatting-toolbar-Dsag1xwg.js","/assets/document-analytics-CUV4U7lJ.js","/assets/document-detail-CqnSSexk.js","/assets/document-link-DofnIk-t.js","/assets/document-list-DmTcNANJ.js","/assets/document-list-utils-D5g3i9af.js","/assets/document-type-meta-CDR-WvZa.js","/assets/documents-DXXmMSf8.js","/assets/docx-actions-CeQ8ZdQs.js","/assets/dropdown-menu-D-vSE1pJ.js","/assets/ebnfDiagram-PWID7BFC-BQWq7zc9.js","/assets/emoji-picker-Ctu7kaK8.js","/assets/en_US-BFixbRZa.js","/assets/en_US-Cu_VOD08.js","/assets/erDiagram-RLTQ6QDP-FE1hQIsl.js","/assets/export-utils-DxpsHYpy.js","/assets/file-detail-qulLk49I.js","/assets/file-meta-CGzzqrPx.js","/assets/fit-to-content-mI0egGtT.js","/assets/flowDiagram-HODETNUW-BgnSd4rP.js","/assets/folders-C9YUK0PS.js","/assets/font-catalog.full-B6RIu-W0.js","/assets/font-files.data-DYiLiEwh.js","/assets/font-size-picker-COSwEwqy.js","/assets/footer-DziCGon8.js","/assets/ganttDiagram-EL5Y4UJY-DFU4KnA8.js","/assets/generic-file-view-BkRqa3Nm.js","/assets/gitGraphDiagram-WWUBYQGX-DAVIdPfh.js","/assets/group-channels-CpWrjh68.js","/assets/history-panel-gKxUuqcC.js","/assets/image-cache-D1N9p-Fo.js","/assets/image-object-layer-Dp2dJA4U.js","/assets/image-upload-BqC36XBL.js","/assets/index-C3PSR7dm.css","/assets/index-CMwsPfZ7.js","/assets/index-CRY_WKpS.js","/assets/index-CchS4ygl.js","/assets/index-ClkL9RV3.js","/assets/index-gq3Vd6Z1.js","/assets/infoDiagram-27XIBGKW-DDxO4Bi3.js","/assets/init-V93U5Ve0.js","/assets/input-Bqtb1tD6.js","/assets/invite-accept-C_b5vhjM.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-DPi8Co73.js","/assets/ishikawaDiagram-5VMMS53U-C7pUPMo6.js","/assets/journeyDiagram-3NMN7TZE-HAjcunKZ.js","/assets/kanban-definition-UXKFOSKX-C9w9NjJY.js","/assets/katex-42pIM-D0.js","/assets/label-OGDML2zg.js","/assets/lakehouse-feature-DRM7piN0.js","/assets/last-section-BjJUWWJC.js","/assets/layout-CQbCPBCt.js","/assets/layout-D1HkkoPU.js","/assets/linear-tm6qIpHt.js","/assets/list-empty-state-DUXSwtUF.js","/assets/load-error-state-4cTy-DSe.js","/assets/marketing-page-DZ2LdEwq.js","/assets/master-BIGu4LTP.js","/assets/memory-C0_wPr-5.js","/assets/mermaid.core-Bhb9C0ur.js","/assets/migrate-B7khGrYS.js","/assets/mindmap-definition-YA3MSWOX-B-mjdyvg.js","/assets/mobile-slides-view-Bxt5Mi-r.js","/assets/moderation-Ds5vmKPY.js","/assets/not-found-page-Bbr8tANq.js","/assets/notes-detail-e0F57a4C.js","/assets/notes-editor-engine-H_WvZ4lf.js","/assets/notes-toolbar-C_uRHtEK.js","/assets/notes-zoom-DzkzYEOt.js","/assets/ordinal-LFPx-PxF.js","/assets/page-BbmKyjgs.js","/assets/page-CeC6B6nA.js","/assets/page-D738HVov.js","/assets/page-DfOQOzTD.js","/assets/page-Dnt5URxW.js","/assets/page-VK9ahBAR.js","/assets/page-title-DYApA8zF.js","/assets/pdf-CVg6rHJZ.js","/assets/pdf-D9CmA9Je.js","/assets/pdf-actions-DOPhnBbQ.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-B-qiyPQY.js","/assets/pieDiagram-E7YTZNPT-rBdCVGYD.js","/assets/pivot-editor-panel-ePEbADsG.js","/assets/platform-CEW9VAeJ.js","/assets/popover-WKrJ5IUP.js","/assets/pptx-actions-DCD9a8-T.js","/assets/preview-surface-CZuvjBam.js","/assets/profile-card--UvM9nji.js","/assets/public-templates-jdnt9eDs.js","/assets/purify.es-BEok1DAW.js","/assets/quadrantDiagram-AXDQQJYC-KHDJiz9Y.js","/assets/radio-group-BnnjVkCg.js","/assets/railroadDiagram-O6MQD6OU-CRRgWMBC.js","/assets/report-CaHL0jBD.js","/assets/report-queue-BymP9RtV.js","/assets/requirementDiagram-BXWQKSXE-14UXb7Jk.js","/assets/revision-preview-C5khSDGg.js","/assets/ruler-backdrop-BX1Xj7bG.js","/assets/sankeyDiagram-P5KCCOFB-Bw5V0gmE.js","/assets/scroll-behavior-CfQP4dxo.js","/assets/section-D7dp8FXe.js","/assets/section-head-CGFkoBsW.js","/assets/select-BNxJv2sQ.js","/assets/send-to-chat-ClmNl8cd.js","/assets/separator-xGldZAm7.js","/assets/sequenceDiagram-WJ2MYXX4-CGRkOW0z.js","/assets/shape-B8U6HHIF.js","/assets/shape-object-layer-Bjxzb_Vh.js","/assets/share-links-BYByoz51.js","/assets/shared-document-C-87ZRrP.js","/assets/sheet-core-5SorNaJ_.js","/assets/sheet-formula-eval-BweHcYjv.js","/assets/sheet-formula-parser-Dk8EVV5D.js","/assets/sheet-import-actions-Dv7IFqcq.js","/assets/sheet-view-C4ZbeN9e.js","/assets/shortcuts-help-dialog-Bxfm7t0L.js","/assets/side-panel-layout-BmU8I4QT.js","/assets/site-header-BO--Gjqx.js","/assets/site-pages-CqWokXkq.js","/assets/sizeCapture-INFHLROL-CWq0clw5.js","/assets/skeleton-D8PBNO6B.js","/assets/slider-BrfNFie9.js","/assets/slides-detail-B4ANbJib.js","/assets/slides-editor-engine-0tW5kbmV.js","/assets/slides-fit-chip-DvbWpEdE.js","/assets/slides-image-input-BUp60N-z.js","/assets/slides-view-D3MjFvX5.js","/assets/slides-view-memory-JQkKK-HB.js","/assets/stateDiagram-D77RDMKH-CURi6e9v.js","/assets/stateDiagram-v2-MP3YSRHH-CKuc8UjY.js","/assets/string-Soed2ezU.js","/assets/swimlanes-42K2YHIH-BI0tjEXd.js","/assets/swimlanesDiagram-VR7AAH4N-DOGfiyIn.js","/assets/switch-BhKk7pCz.js","/assets/table-C2DnWg5u.js","/assets/table-grid-picker-Ccsv-JZu.js","/assets/tabs-DXpKhHZ_.js","/assets/template-category-items-uY1_OV3z.js","/assets/template-gallery-DKC1S9iG.js","/assets/template-landing-Cpb2aHLQ.js","/assets/template-review-queue-DF0gTzyP.js","/assets/templates-DYKSQxDg.js","/assets/text-edit-section-HgXP-ZWF.js","/assets/textarea-Cv91EdJ5.js","/assets/theme-panel-DWISiVmm.js","/assets/thread-view-dGFTICqn.js","/assets/time-CllWsTX7.js","/assets/timeline-definition-24CTP7MA-vcqUyTNE.js","/assets/toggle-D91-Pluy.js","/assets/toolbar-D8Kmt_qv.js","/assets/trash-page-D8gA6gnr.js","/assets/unread-dot-4StXhpJm.js","/assets/upload-kind-CfK-_SSA.js","/assets/upload-panel-OwoMQ3c7.js","/assets/upload-queue-IPQS8cJe.js","/assets/use-account-settings-DHSjym5Y.js","/assets/use-chat-CEgXoCwm.js","/assets/use-chat-badge-g_44CfJv.js","/assets/use-chat-stream-C44cU2k1.js","/assets/use-coarse-pointer-tlwHvDRJ.js","/assets/use-discussion-signal-Bf-gdwyQ.js","/assets/use-mobile-sheet-gestures-CMA4yO-N.js","/assets/use-moderation-CBQQf0Zj.js","/assets/use-object-layer-BrBdEy98.js","/assets/use-presence-updater-B9Q5Bzhj.js","/assets/use-reveal-B3Vnxqdc.js","/assets/use-revision-history-DfHRccu-.js","/assets/use-send-to-chat-lHulHJOV.js","/assets/use-view-analytics-H-qUEir5.js","/assets/use-workspace-bots-DCXqP7B0.js","/assets/use-workspace-members-BJy1jn7-.js","/assets/use-workspace-nav-items-BSJj5tr8.js","/assets/vendor-app-Dra3AuvI.js","/assets/vendor-jszip-CshtdWuA.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-D6If_8Sd.js","/assets/vendor-ui-history-D5W09Ls1.js","/assets/vendor-yorkie-CTmQ8bwP.js","/assets/vennDiagram-4TSXK5OY-CoAUVqbl.js","/assets/views-trend-chart-CS0ZSiRX.js","/assets/wardleyDiagram-VM6X3IG4-B8cq0EIB.js","/assets/wb-button-6uq0JeP5.js","/assets/webhook-copy-EwRO-X7f.js","/assets/webhook-detail-page-CLFFe-in.js","/assets/webhooks-section-BDXJcRhT.js","/assets/workspace-analytics-Rq-Z0o_W.js","/assets/workspace-documents-AOPgUxGS.js","/assets/workspace-home-DlorJkEd.js","/assets/workspace-settings-VCRUIS7W.js","/assets/workspace-templates-BGLbxsAJ.js","/assets/xlsx-drawing-parser-B8CeNf62.js","/assets/xychartDiagram-S5SC5T6Z-BTqttF2q.js","/assets/yield-Ck8uOiDY.js","/assets/yorkie-array-remove-CIJZ2BpH.js","/assets/yorkie-board-store-Dcd85hF5.js","/assets/yorkie-doc-store-ePVubSNs.js","/assets/yorkie-plain-CcLb0xGe.js","/assets/yorkie-slides-store-CZjHYL4F.js","/assets/zoom-anchor-DAVAtYmw.js","/assets/zoom-control-DVl3dlQT.js","/assets/zoom-labels-CRl7v6Tu.js","/assets/zoom-persistence-BW5R-vnH.js","/assets/zoom-toast-C6oaJdCe.js"]};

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
