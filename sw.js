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
const MANIFEST = {"version":"61951f17491ec7a6","base":"/","precache":["/assets/PrivateRoute-CxAeJUM6.js","/assets/analytics-COApfePS.js","/assets/chat-DHFmWanE.js","/assets/chat-cache-BjJW4VQZ.js","/assets/index-Ds-i_Kew.js","/assets/index-QjHh0g9i.css","/assets/page-title-DYApA8zF.js","/assets/use-account-settings-Db-YlSaS.js","/assets/use-chat-badge-BlmcmYSC.js","/assets/use-chat-stream-BxMSLoQJ.js","/assets/use-view-analytics-C_Glh-vB.js","/assets/vendor-app-Dra3AuvI.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-3bkSpd7P.js","/assets/vendor-yorkie-CScUgnkS.js"],"assets":["/assets/AuthorAvatar-BKVQ54kk.js","/assets/CommentSidePanel-NLcIEL10.js","/assets/CommentThreadCard-s8ujzGUu.js","/assets/IconArrowDown-BaI-28p_.js","/assets/IconArrowUp-C371R4a6.js","/assets/IconBorderAll-MbqeQzVv.js","/assets/IconBrush-CqNHQm2W.js","/assets/IconCalendar-BvHpeMda.js","/assets/IconChevronDown-D9AyxLpy.js","/assets/IconChevronRight-DDXg_XgT.js","/assets/IconChevronUp-DgDaUO04.js","/assets/IconCopy-BXri28vL.js","/assets/IconCut-CV8tvQYP.js","/assets/IconDots-CEmlMeo8.js","/assets/IconDotsVertical-mUxtLSL7.js","/assets/IconDownload-D-ui-dg5.js","/assets/IconExternalLink-ASZXj_PN.js","/assets/IconEye-D9zPI4NB.js","/assets/IconEyeOff-Craet-zV.js","/assets/IconHash-Bp1dlsJn.js","/assets/IconLink-By1jRQA7.js","/assets/IconList-DcKSxCgC.js","/assets/IconListCheck-pcpRJBQn.js","/assets/IconLock-BbagtAdi.js","/assets/IconMessagePlus-Cj9BxtiZ.js","/assets/IconPalette-DgToza5N.js","/assets/IconPencil-BwxNoDl0.js","/assets/IconPlayerPlay-B5t5gLE4.js","/assets/IconPlus-7TrmOAIf.js","/assets/IconRowInsertTop-C02OpJx0.js","/assets/IconStrikethrough-BqwdsSkj.js","/assets/IconTable-q5iRu2gM.js","/assets/IconTrash-vt1qq4XL.js","/assets/IconUser-DpxiSf6I.js","/assets/IconUsers-BLqGRS2E.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-Ct8eKPL8.js","/assets/PrivateRoute-CxAeJUM6.js","/assets/abnfDiagram-VCTEODGH-DVtZmZh8.js","/assets/alert-dialog-CV49Sq-7.js","/assets/analytics-COApfePS.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-DTBUl4JK.js","/assets/arc-DAawp8bh.js","/assets/architectureDiagram-5GKGNRK7-DnJ0inll.js","/assets/avatar-L2rU8KNe.js","/assets/avatar-stack-CVHCNb9f.js","/assets/badge-MmPRZ9pG.js","/assets/band-CrecLdUZ.js","/assets/band-numerics-D1-wphzq.js","/assets/bar-chart-renderer-CayX-5cT.js","/assets/blockDiagram-I7D4REHJ-HKCBBONt.js","/assets/board-detail-CceOlQ8V.js","/assets/board-document-mq8iZOxJ.js","/assets/board-export-B7XBosKf.js","/assets/board-follow-bridge-DhlxbHHa.js","/assets/board-view-BnoVztPy.js","/assets/brand-ground-C5mq1vq2.js","/assets/brand-notice-DuJ0CeW7.js","/assets/c4Diagram-7LVT6UL2-CVxyXEV-.js","/assets/channel-BheQXLQ7.js","/assets/chart-D_LYlABC.js","/assets/chart-editor-panel-CHGwl0ua.js","/assets/chart-object-layer-CPTt7sUf.js","/assets/chat-DHFmWanE.js","/assets/chat-anchor-B1EcGtnt.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-BjJW4VQZ.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-BPsgi_U9.js","/assets/chat-panel-BHHqVwML.js","/assets/chat-panel-context-BQqsvT5-.js","/assets/chat-panel-slot-DsiuGcxe.js","/assets/checkbox-DrjPei6r.js","/assets/chunk-2Q5K7J3B-CNjS_jIV.js","/assets/chunk-5VM5RSS4-Bl4AWv-_.js","/assets/chunk-F27PBJKO-DxmIKbKN.js","/assets/chunk-IMKFNOWR-FAsnHv09.js","/assets/chunk-JWPE2WC7-FEHPUGcc.js","/assets/chunk-POPQ4Y6H-DJfifr0i.js","/assets/chunk-SVP7TREG-Biqd0blp.js","/assets/chunk-TICWLB2K-DMFPY7E9.js","/assets/chunk-XXDRQBXY-ZRjcAd6-.js","/assets/classDiagram-ZZMXUADV-CKDcTFMj.js","/assets/classDiagram-v2-VYDZK3BY-B7zK523r.js","/assets/code-language-packs-C7JmgmaN.js","/assets/color-swatch-button-B1fKmM7u.js","/assets/conditional-format-panel-BZkdlYTZ.js","/assets/context-menu-BuvcIjvx.js","/assets/copy-demo-page-evXLRW-P.js","/assets/cose-bilkent-JH36ORCC-Dvpy5AgP.js","/assets/cynefin-OW5HDTMX-DLZXaIj6.js","/assets/cynefinDiagram-5FMLGOSQ-BIDi6K3K.js","/assets/cytoscape.esm-BkiEEj3W.js","/assets/dagre-GXQ25YYZ-Bbn2IGdd.js","/assets/data-validation-panel-B7oWSc04.js","/assets/datasource-dialog-CdrE7fjl.js","/assets/datasource-selector-DTs8B9tI.js","/assets/datasource-view-CslEOFuV.js","/assets/datasources-DhWZ5xO6.js","/assets/date-cell-enb4_Fo_.js","/assets/date-format-preference-XnDQXZGn.js","/assets/default-light-DSavBAML.js","/assets/defaultLocale-B5s4GzU9.js","/assets/diagram-S7CK7UJ4-BCUasOJQ.js","/assets/diagram-UQ7AKVKN-BDoWH1p6.js","/assets/diagram-VSXAHHWV-BWbfG-bB.js","/assets/diagram-VX7I27RA-Z5qQd99l.js","/assets/diagram-Z3DM3KII-KWNU186a.js","/assets/docs-detail-Az4rbjmk.js","/assets/docs-formatting-toolbar-cQGTV1iX.js","/assets/document-analytics-CTmo1zHB.js","/assets/document-detail-BL65UDyF.js","/assets/document-link-CkKEMbA-.js","/assets/document-list-Bcs5-Qvp.js","/assets/document-list-utils-D5g3i9af.js","/assets/document-type-meta-ChX8Xtcd.js","/assets/documents-BsToQbF_.js","/assets/docx-actions-Bu_Wvx8g.js","/assets/download-file-eCtcSJD5.js","/assets/dropdown-menu-C9bkEj9s.js","/assets/ebnfDiagram-PWID7BFC-ZjmZU2pJ.js","/assets/emoji-picker-DC6-VMiU.js","/assets/en_US-BFixbRZa.js","/assets/en_US-Cu_VOD08.js","/assets/erDiagram-RLTQ6QDP-DpiGMO2v.js","/assets/export-utils-B7UJxZ2o.js","/assets/file-detail-ocYGIPYe.js","/assets/file-meta-BagH_ape.js","/assets/fit-to-content-DKvQu2pw.js","/assets/flowDiagram-HODETNUW-BWj25Zps.js","/assets/folders-CMGKjzym.js","/assets/font-catalog.full-B6RIu-W0.js","/assets/font-files.data-DYiLiEwh.js","/assets/font-size-picker-D7358nVZ.js","/assets/footer-Bs-BN1dl.js","/assets/ganttDiagram-EL5Y4UJY-Dc0gE4-_.js","/assets/generic-file-view-WKtEZD9H.js","/assets/gitGraphDiagram-WWUBYQGX-auFisimh.js","/assets/group-channels-CpWrjh68.js","/assets/history-panel-CiAsAY9q.js","/assets/image-cache-D1N9p-Fo.js","/assets/image-object-layer-BXMPge1Z.js","/assets/image-upload-Bccu6LA9.js","/assets/index-B1jns-HE.js","/assets/index-B_Hq9KKI.js","/assets/index-DaX5bhua.js","/assets/index-Ds-i_Kew.js","/assets/index-QjHh0g9i.css","/assets/index-zoik3VcC.js","/assets/infoDiagram-27XIBGKW-Dl1NrFej.js","/assets/init-V93U5Ve0.js","/assets/input-CwXplfgy.js","/assets/invite-accept-BRwmSi14.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-Bb2qlRGL.js","/assets/ishikawaDiagram-5VMMS53U-CODIXr8O.js","/assets/journeyDiagram-3NMN7TZE-CzOCA4u6.js","/assets/kanban-definition-UXKFOSKX-DGabmeK6.js","/assets/katex-42pIM-D0.js","/assets/label-5tm2zox0.js","/assets/lakehouse-feature-DOORO7Rq.js","/assets/last-section-BjJUWWJC.js","/assets/layout-DJFRCPLm.js","/assets/layout-DuTTZUQB.js","/assets/linear-BhgvsDUi.js","/assets/list-empty-state-Dt7shFOh.js","/assets/load-error-state-CQ8XCOH4.js","/assets/marketing-page-DAJVUA5y.js","/assets/master-BIGu4LTP.js","/assets/memory-CjbkgPrJ.js","/assets/mermaid.core-DdSMSGjG.js","/assets/migrate-DirnlIlT.js","/assets/mindmap-definition-YA3MSWOX-CqoQCYDF.js","/assets/mobile-slides-view-BSbuvdTF.js","/assets/moderation-N0n_mPOw.js","/assets/not-found-page-BLLa0cL0.js","/assets/notes-detail-BLVlLQUl.js","/assets/notes-editor-engine-Cjvvtt0q.js","/assets/notes-toolbar-B51PsRgU.js","/assets/notes-view-CZxrc0Id.js","/assets/ordinal-fGxgbFy-.js","/assets/page-BILY_xeL.js","/assets/page-BlKjruzw.js","/assets/page-Cgf3gDGZ.js","/assets/page-CgoIr5d9.js","/assets/page-D9hoq63J.js","/assets/page-DkIl7SXv.js","/assets/page-title-DYApA8zF.js","/assets/pdf-CVg6rHJZ.js","/assets/pdf-actions-BEDpDM1Q.js","/assets/pdf-qdENPV5Z.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-BJbAbZzc.js","/assets/pieDiagram-E7YTZNPT-BOCFjEqy.js","/assets/pivot-editor-panel-Bjk2_KzX.js","/assets/platform-CEW9VAeJ.js","/assets/popover-FtzODRxR.js","/assets/pptx-actions-D1KrYAKA.js","/assets/preview-surface-C8MlqPGh.js","/assets/profile-card-BQJDR4Pu.js","/assets/public-templates-Bl5HXxuD.js","/assets/purify.es-BEok1DAW.js","/assets/quadrantDiagram-AXDQQJYC-CvvEiS4G.js","/assets/radio-group-cHhUqHz9.js","/assets/railroadDiagram-O6MQD6OU-A5IQaJD0.js","/assets/report-queue-BJBM9Q81.js","/assets/requirementDiagram-BXWQKSXE-B0E2Sumv.js","/assets/revision-preview-Bjj-p5o4.js","/assets/ruler-backdrop-wMN485tR.js","/assets/sankeyDiagram-P5KCCOFB-B4tIazN3.js","/assets/scroll-behavior-CfQP4dxo.js","/assets/section-CgI1ij0K.js","/assets/section-head-CSHDKkux.js","/assets/select-DYFa888c.js","/assets/send-to-chat-ClmNl8cd.js","/assets/send-to-chat-items-eemvpbCE.js","/assets/separator-DSDJtsNu.js","/assets/sequenceDiagram-WJ2MYXX4-CqvbqzhH.js","/assets/shape-Bt9t80RK.js","/assets/share-links-DpTzOANP.js","/assets/shared-document-Cc-uJ4Qh.js","/assets/sheet-core-CXK9bldj.js","/assets/sheet-formula-eval-DcTQ2tzl.js","/assets/sheet-formula-parser-Dk8EVV5D.js","/assets/sheet-import-actions-DhS7TO0D.js","/assets/sheet-view-CtlxaG5W.js","/assets/shortcuts-help-dialog-DF74STVU.js","/assets/side-panel-layout-eIUI0_nU.js","/assets/site-header-C9GGhfs8.js","/assets/site-pages-CqWokXkq.js","/assets/sizeCapture-INFHLROL-ME5Pt_Gl.js","/assets/skeleton-C0-TEInd.js","/assets/slider-BaXBbtew.js","/assets/slides-detail-DCZRmAkO.js","/assets/slides-editor-engine-BVakDhcq.js","/assets/slides-image-input-_xtpyUJT.js","/assets/slides-view-D2FQ3mBt.js","/assets/stateDiagram-D77RDMKH-MFO66ZYk.js","/assets/stateDiagram-v2-MP3YSRHH-ALmzc_8i.js","/assets/string-Soed2ezU.js","/assets/swimlanes-42K2YHIH-BeSYgoTC.js","/assets/swimlanesDiagram-VR7AAH4N-EzqCjmgy.js","/assets/switch--P-Ia5lS.js","/assets/table-D15YWaAC.js","/assets/table-grid-picker-Ccsv-JZu.js","/assets/tabs-XHh0FaLX.js","/assets/template-category-items-Bo952oNW.js","/assets/template-gallery-B3PJJ4Wk.js","/assets/template-landing-CHYz7GMW.js","/assets/template-review-queue-C0j2bIu1.js","/assets/templates-DgJCafni.js","/assets/text-edit-section-diVZfPUO.js","/assets/textarea-BBTQKETG.js","/assets/theme-panel-D4B5-WCd.js","/assets/thread-view-CAf4aFqy.js","/assets/time-CXhbQlRe.js","/assets/timeline-definition-24CTP7MA-XYGHwHHk.js","/assets/toggle-CTe99AYe.js","/assets/toolbar-DKleJWpE.js","/assets/trash-page-Boj96KHI.js","/assets/unread-dot-DvtuwiCj.js","/assets/upload-kind-CfK-_SSA.js","/assets/upload-queue--nX8xQqh.js","/assets/use-account-settings-Db-YlSaS.js","/assets/use-chat-DW6pXN4p.js","/assets/use-chat-badge-BlmcmYSC.js","/assets/use-chat-stream-BxMSLoQJ.js","/assets/use-coarse-pointer-tlwHvDRJ.js","/assets/use-discussion-signal-CDFZqeEp.js","/assets/use-mobile-sheet-gestures-DP8HzCM6.js","/assets/use-moderation-B3YSf958.js","/assets/use-object-layer-BmBOBONs.js","/assets/use-presence-updater-ylqOFruf.js","/assets/use-reveal-D6iSB9Em.js","/assets/use-revision-history-BbKl9oOw.js","/assets/use-send-to-chat-MlfMkyFG.js","/assets/use-view-analytics-C_Glh-vB.js","/assets/use-workspace-bots-DDUHiZE9.js","/assets/use-workspace-members-D3goP_9_.js","/assets/use-workspace-nav-items-D01gpIxw.js","/assets/vendor-app-Dra3AuvI.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-3bkSpd7P.js","/assets/vendor-ui-history-ku6b8Gov.js","/assets/vendor-yorkie-CScUgnkS.js","/assets/vennDiagram-4TSXK5OY-aPjJlvdA.js","/assets/views-trend-chart--cZVDttl.js","/assets/wardleyDiagram-VM6X3IG4-DnVHP0Co.js","/assets/wb-button-D3I_w-k-.js","/assets/webhook-copy-EwRO-X7f.js","/assets/webhook-detail-page-Dxz3_JkE.js","/assets/webhooks-section-uRDjZTFJ.js","/assets/workspace-analytics-Cz2Pfk4J.js","/assets/workspace-documents-DlsFhuFB.js","/assets/workspace-home-DqwQ7-Fa.js","/assets/workspace-settings-DCD8sxFJ.js","/assets/workspace-templates-B9WrK6Nm.js","/assets/xychartDiagram-S5SC5T6Z-BpjxySen.js","/assets/yield-Ck8uOiDY.js","/assets/yorkie-array-remove-DAmbDhUA.js","/assets/yorkie-board-store-C1x4tmEh.js","/assets/yorkie-doc-store-D6PrS_8A.js","/assets/yorkie-plain-CcLb0xGe.js","/assets/yorkie-slides-store-DvAVNJmq.js","/assets/zoom-controller-CRq5xU1B.js"]};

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
