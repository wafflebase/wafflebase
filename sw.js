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
const MANIFEST = {"version":"5faa341376496431","base":"/","precache":["/assets/PrivateRoute-DODbNOMk.js","/assets/analytics-DbwG6nhD.js","/assets/chat-B8RGc45t.js","/assets/chat-cache-B0jAArRW.js","/assets/index-Cw_98OEy.js","/assets/index-D_8jxpUx.css","/assets/ios-shell-EXCwsQZo.js","/assets/page-title-DmvD-BQF.js","/assets/use-account-settings-BCoq8Dra.js","/assets/use-chat-badge-DCBhYrmL.js","/assets/use-chat-stream-CqV7u04D.js","/assets/use-view-analytics-B5DrNY7n.js","/assets/vendor-app-D-FtMPD8.js","/assets/vendor-react-DWL0rhHw.js","/assets/vendor-ui-BSM7Y0sc.js","/assets/vendor-yorkie-DMEbHJC9.js"],"assets":["/assets/AuthorAvatar-Dboew9tA.js","/assets/CommentSidePanel-BpNAOeUL.js","/assets/CommentThreadCard-wpG6x9AK.js","/assets/IconAlertTriangle-bG1KTksz.js","/assets/IconArrowDown-I8aNhx7z.js","/assets/IconArrowUp-BD42vXZl.js","/assets/IconBorderAll-B9s7bnrh.js","/assets/IconBrush-adX9LFm3.js","/assets/IconCalendar-Cm8Dt2Dl.js","/assets/IconChevronRight-DY9hOljD.js","/assets/IconChevronUp-CPQ8ZKX2.js","/assets/IconCopy-DyW4_evr.js","/assets/IconCut-DUdgW2rD.js","/assets/IconDots-C05NmWZU.js","/assets/IconDotsVertical-Dp_N53Mr.js","/assets/IconDownload-BEAuB1uk.js","/assets/IconExternalLink-DonQdi1i.js","/assets/IconEye-Di9k9BWk.js","/assets/IconEyeOff-CGhLAutg.js","/assets/IconHash-C0NKDtVI.js","/assets/IconLink-C5uHLaMP.js","/assets/IconList-BGaPl6Ba.js","/assets/IconListCheck-PMu9MIdU.js","/assets/IconLock-Bg0v4gtl.js","/assets/IconMessagePlus-B5Xzepgc.js","/assets/IconPalette-DR_CY8lh.js","/assets/IconPencil-Dn132sVi.js","/assets/IconPlayerPlay-DqoQ5Qfo.js","/assets/IconPlus-D5lfW8D5.js","/assets/IconRowInsertTop-BTqwMMND.js","/assets/IconStrikethrough-Mx6pss5s.js","/assets/IconTable-D8NZpCYw.js","/assets/IconTrash-BQJCJsUp.js","/assets/IconUser-DVXbMD73.js","/assets/IconUsers-D5r0Cg88.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-BGI66b0h.js","/assets/PrivateRoute-DODbNOMk.js","/assets/abnfDiagram-VCTEODGH-CNSEB832.js","/assets/alert-dialog-gqPBJuI_.js","/assets/analytics-DbwG6nhD.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-pFtbZkaZ.js","/assets/arc-D61Lg-1D.js","/assets/architectureDiagram-5GKGNRK7-DI4dmul4.js","/assets/avatar-BHIsUOZW.js","/assets/avatar-stack-DiBzxfAf.js","/assets/badge-Btdv-5Ll.js","/assets/band-CplE0Pai.js","/assets/band-numerics-PFKDHOkR.js","/assets/bar-chart-renderer-SGw4Tb40.js","/assets/blockDiagram-I7D4REHJ-DyKiosvv.js","/assets/board-detail-DIQsfCnY.js","/assets/board-document-UC05kliX.js","/assets/board-export-BGww7KnB.js","/assets/board-follow-bridge-Dir7zuMy.js","/assets/board-view-JPSRSvhR.js","/assets/brand-ground-BqFVMxBR.js","/assets/brand-notice-C5FMjWE6.js","/assets/c4Diagram-7LVT6UL2-znC6wUAY.js","/assets/channel-CQuIBHS0.js","/assets/chart-Cm3J_Zbn.js","/assets/chart-editor-panel-Dc5VzqWC.js","/assets/chart-object-layer-mlZ4u1n1.js","/assets/chat-B8RGc45t.js","/assets/chat-anchor--W7ThrHb.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-B0jAArRW.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-DXx2yiXG.js","/assets/chat-panel-BuxBMRCq.js","/assets/chat-panel-context-DFa8Hmy7.js","/assets/chat-panel-slot-4rUyyKQL.js","/assets/checkbox-iH8rrySn.js","/assets/chunk-2Q5K7J3B-BVvJzG0H.js","/assets/chunk-5VM5RSS4-C5uesVG1.js","/assets/chunk-F27PBJKO-Crde3TER.js","/assets/chunk-IMKFNOWR-D7or_3fM.js","/assets/chunk-JWPE2WC7-Fmpgg6kk.js","/assets/chunk-POPQ4Y6H-BNeOLETw.js","/assets/chunk-SVP7TREG-0f2fS2Xm.js","/assets/chunk-TICWLB2K-CoLjH3Ql.js","/assets/chunk-XXDRQBXY-BPd987cS.js","/assets/classDiagram-ZZMXUADV-BCk_QnrX.js","/assets/classDiagram-v2-VYDZK3BY-HmgjBfCI.js","/assets/code-language-packs-uKMUemyp.js","/assets/color-swatch-button-CdmEAoVS.js","/assets/conditional-format-panel-6JOd7R8r.js","/assets/consent-page-CRRgLuAf.js","/assets/context-menu-l4XDXc-Q.js","/assets/copy-demo-page-N5kVSUQn.js","/assets/cose-bilkent-JH36ORCC-rgxE8nOn.js","/assets/custom-emoji-dialog-9qNF00As.js","/assets/cynefin-OW5HDTMX-7P9KDnbY.js","/assets/cynefinDiagram-5FMLGOSQ-DpDAvtON.js","/assets/cytoscape.esm-CVixWuSy.js","/assets/dagre-GXQ25YYZ-BoUcghHd.js","/assets/data-validation-panel-BdVExds4.js","/assets/datasource-dialog-Dhk6dbgv.js","/assets/datasource-selector-DfiYxMIA.js","/assets/datasource-view-G7CIBEl_.js","/assets/datasources-BgvlLnno.js","/assets/date-cell-DWxawQ3W.js","/assets/date-format-preference-Duw6QtlF.js","/assets/default-light-CmFfzHID.js","/assets/defaultLocale-DM7orIuH.js","/assets/diagram-S7CK7UJ4-BnzvWEUg.js","/assets/diagram-UQ7AKVKN-DE08GlIt.js","/assets/diagram-VSXAHHWV-CpSmWq13.js","/assets/diagram-VX7I27RA-YhesqKOS.js","/assets/diagram-Z3DM3KII-CZ5ndxZl.js","/assets/docs-detail-ChHjjQmk.js","/assets/docs-formatting-toolbar-BFGSXdS2.js","/assets/document-analytics-aXUO37CA.js","/assets/document-detail-JjBytPPF.js","/assets/document-link-CafmWYtj.js","/assets/document-list-Cwf_pFe5.js","/assets/document-list-utils-DvtviR_R.js","/assets/document-thumbnail-CrsWxDHG.js","/assets/document-type-meta-B4Mp9qJz.js","/assets/documents-Cr_O3jVV.js","/assets/docx-actions-1EnngsPp.js","/assets/dropdown-menu-BvbiJoLz.js","/assets/ebnfDiagram-PWID7BFC-LyEVjGge.js","/assets/emoji-glyph-DFzTAYuh.js","/assets/emoji-picker-BGWJBMZR.js","/assets/en_US-B-qvauGZ.js","/assets/en_US-G7fa0NwX.js","/assets/erDiagram-RLTQ6QDP-B3hrtYNy.js","/assets/export-utils-rz523eny.js","/assets/file-detail-COPciT4U.js","/assets/file-meta-Bmk5rJ_p.js","/assets/files-vzy2XBOG.js","/assets/fit-to-content-DaQvUyKv.js","/assets/flowDiagram-HODETNUW-CZCeezFw.js","/assets/folders-B-rfqrQ_.js","/assets/font-catalog.full-DszIMwAY.js","/assets/font-files.data-Sch3CgH8.js","/assets/font-size-picker-STXdHzxi.js","/assets/footer-CPFYLUlK.js","/assets/ganttDiagram-EL5Y4UJY-C0f9x37Y.js","/assets/generic-file-view-BgyHMsXC.js","/assets/gitGraphDiagram-WWUBYQGX-DvuBjAuo.js","/assets/group-channels-CQwiY24w.js","/assets/history-panel-C8HZYnbc.js","/assets/image-cache-Cz53jadk.js","/assets/image-object-layer-BhKOtVrK.js","/assets/image-upload-D0nNAi79.js","/assets/index-BARrxAl3.js","/assets/index-BKlqQq-d.js","/assets/index-C30dSs4t.js","/assets/index-Cw_98OEy.js","/assets/index-DTEZ2vEU.js","/assets/index-D_8jxpUx.css","/assets/infoDiagram-27XIBGKW-DQX1xsit.js","/assets/init-DQdoQJSc.js","/assets/input-C-yJYT3u.js","/assets/invite-accept-CrPYZZ9n.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-EXCwsQZo.js","/assets/ishikawaDiagram-5VMMS53U-DSAcroIA.js","/assets/journeyDiagram-3NMN7TZE-BeIhVDdr.js","/assets/kanban-definition-UXKFOSKX-nAcHdpYd.js","/assets/katex-WkdEcwu4.js","/assets/label-DwZXXvsL.js","/assets/lakehouse-feature-D7EGugzx.js","/assets/last-section-Cjyq5Vf-.js","/assets/layout-DYEJld9S.js","/assets/layout-DosESiiF.js","/assets/linear-D1pzmMnT.js","/assets/list-empty-state-CS8LJAPZ.js","/assets/load-error-state-Cxu8sJqC.js","/assets/marketing-page-B1nMOJv0.js","/assets/master-Di-WlrvK.js","/assets/memory-DIwVPOW5.js","/assets/mermaid.core-BckHSslJ.js","/assets/migrate-CzRc2YGm.js","/assets/mindmap-definition-YA3MSWOX-Bz4Sq_0S.js","/assets/mobile-slides-view-COCHFO5P.js","/assets/moderation-5neo_vYr.js","/assets/not-found-page-D0tyM-pr.js","/assets/notes-detail-Bhb6Jo3J.js","/assets/notes-editor-engine-ClWA1qYI.js","/assets/notes-toolbar-CyQcNAN9.js","/assets/notes-zoom-Cwbw47JP.js","/assets/oauth-Cu9V35Fg.js","/assets/ordinal-cQ8eyG_H.js","/assets/page-B-cVHuKq.js","/assets/page-CB4Ppr6S.js","/assets/page-Dhzff3gZ.js","/assets/page-DvFjRskm.js","/assets/page-MbpBP4CA.js","/assets/page-pawgt_Qn.js","/assets/page-title-DmvD-BQF.js","/assets/pdf-CHasarfc.js","/assets/pdf-CLpQXM3d.js","/assets/pdf-actions-D1jiIiXg.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-B6MdeYS5.js","/assets/pieDiagram-E7YTZNPT-BqU06CCQ.js","/assets/pivot-editor-panel-byPpRHYP.js","/assets/platform-DH2U7g8g.js","/assets/popover-D9we8_1Q.js","/assets/pptx-actions-BiWFRcYH.js","/assets/preview-surface-BfJek3Cz.js","/assets/profile-card-BQ6TGz52.js","/assets/public-templates-BQbwhjC-.js","/assets/purify.es-BFWeliX6.js","/assets/quadrantDiagram-AXDQQJYC-0hdvA_74.js","/assets/radio-group-CqsghknY.js","/assets/railroadDiagram-O6MQD6OU-DNd7MWW-.js","/assets/report-qFuASwV_.js","/assets/report-queue-BY-iQ8uo.js","/assets/requirementDiagram-BXWQKSXE-Be01aFPJ.js","/assets/revision-preview-DIjJiDR3.js","/assets/ruler-backdrop-CvNvqs8a.js","/assets/sankeyDiagram-P5KCCOFB-C6nQXIp_.js","/assets/scroll-behavior-CmrVe2p7.js","/assets/section-head-BX4RtaQR.js","/assets/section-rZLCTzdZ.js","/assets/select-w_3-seLK.js","/assets/send-to-chat-CXes3Hc3.js","/assets/separator-B5nEbKl3.js","/assets/sequenceDiagram-WJ2MYXX4-C7m09a6m.js","/assets/shape-CTicX3Ur.js","/assets/shape-object-layer-BzAYuI2t.js","/assets/share-card-sync-BqDQBe8W.js","/assets/share-links-D_D5ENYE.js","/assets/shared-document-D_JPn4VE.js","/assets/sheet-core-BYk9mL5C.js","/assets/sheet-formula-eval-DpSdXb_T.js","/assets/sheet-formula-parser-6ArcDzMM.js","/assets/sheet-import-actions-3TCmWtu2.js","/assets/sheet-view-Br9oat6V.js","/assets/shortcuts-help-dialog-Wnqkn_RT.js","/assets/side-panel-layout-B3vYtMB6.js","/assets/site-header-S9VlmCSz.js","/assets/site-pages-2X1047fI.js","/assets/sizeCapture-INFHLROL-P-Rl6YAa.js","/assets/skeleton-BewLWfLI.js","/assets/slider-DWTV9PRQ.js","/assets/slides-detail-BEsCjaeB.js","/assets/slides-editor-engine-DJ-x227x.js","/assets/slides-fit-chip-CFuaBmn0.js","/assets/slides-image-input-DnGfa-44.js","/assets/slides-view-PFFlmihR.js","/assets/slides-view-memory-DiIRjNwK.js","/assets/stateDiagram-D77RDMKH-DnZDJx0F.js","/assets/stateDiagram-v2-MP3YSRHH--l-7qgK3.js","/assets/string-CtjZfPNh.js","/assets/swimlanes-42K2YHIH-DQl6vWqG.js","/assets/swimlanesDiagram-VR7AAH4N-CUf9qwG6.js","/assets/switch-CWAOToys.js","/assets/table-_U-mqWOo.js","/assets/table-grid-picker-BdTIcA-r.js","/assets/tabs-cqqpPSXc.js","/assets/template-category-items-BNByErWL.js","/assets/template-gallery-xNYaOgKo.js","/assets/template-landing-BQzUknFn.js","/assets/template-review-queue-Cg-HXlIM.js","/assets/templates-DGNHClp8.js","/assets/text-edit-section-BX8jpkCT.js","/assets/textarea-B3QHODmS.js","/assets/theme-panel-Hh98IDbr.js","/assets/theme-toggle-DFDndidD.js","/assets/thread-view-kRKplweO.js","/assets/thumbhash-CLFyuk_3.js","/assets/thumbnails-B9l-3yTJ.js","/assets/time-CgQizsUi.js","/assets/timeline-definition-24CTP7MA-BPCp2Tif.js","/assets/toggle-B8ClVP3j.js","/assets/toolbar-BjBDR5TF.js","/assets/trash-page-ty6UDorj.js","/assets/unread-dot-Cbiple2E.js","/assets/upload-kind-BUVadDG0.js","/assets/upload-panel-D8c5Ht9S.js","/assets/upload-queue-DdHWMfhf.js","/assets/use-account-settings-BCoq8Dra.js","/assets/use-case-prompt-yysNJcj6.js","/assets/use-chat-DvqwxMw7.js","/assets/use-chat-badge-DCBhYrmL.js","/assets/use-chat-stream-CqV7u04D.js","/assets/use-coarse-pointer-mYYhMxne.js","/assets/use-discussion-signal-CI1DdFVa.js","/assets/use-mobile-sheet-gestures-CYecOAWp.js","/assets/use-moderation-D0wFTiAL.js","/assets/use-object-layer-CydMj1WZ.js","/assets/use-presence-updater-V4cE9MP8.js","/assets/use-reveal-CvafcC2o.js","/assets/use-revision-history-C3yBdqz_.js","/assets/use-send-to-chat-Dbm63wu-.js","/assets/use-thumbnail-auto-capture-UrIe8-77.js","/assets/use-view-analytics-B5DrNY7n.js","/assets/use-workspace-members-DztjzKa9.js","/assets/use-workspace-nav-items-EbbKkIr6.js","/assets/vendor-app-D-FtMPD8.js","/assets/vendor-jszip-BEAW_zP5.js","/assets/vendor-react-DWL0rhHw.js","/assets/vendor-ui-BSM7Y0sc.js","/assets/vendor-ui-history-DvopX8Np.js","/assets/vendor-yorkie-DMEbHJC9.js","/assets/vennDiagram-4TSXK5OY-Bjv1bEpc.js","/assets/views-trend-chart-BVz0tLe2.js","/assets/wardleyDiagram-VM6X3IG4-BGT7EgOT.js","/assets/wb-button-CBAOFLdt.js","/assets/webhook-copy-DqlXQvnq.js","/assets/webhook-detail-page-DdalcRPB.js","/assets/webhooks-section-QRRsBtYG.js","/assets/workspace-analytics-Dq70WI8x.js","/assets/workspace-documents-CNxD7-x6.js","/assets/workspace-home-CuBql6xZ.js","/assets/workspace-settings-D8Mv43QV.js","/assets/workspace-templates-jhTGxbGs.js","/assets/xlsx-drawing-parser-BhVnuN-y.js","/assets/xychartDiagram-S5SC5T6Z-Ahq3tXVl.js","/assets/yield-M4FeEm49.js","/assets/yorkie-array-remove-BH2_0Ca1.js","/assets/yorkie-board-store-DtpN3c7u.js","/assets/yorkie-doc-store-BrTBDAAq.js","/assets/yorkie-plain-Uxl8pyoj.js","/assets/yorkie-slides-store-goaE_cGw.js","/assets/zoom-anchor-4B5xNr8X.js","/assets/zoom-control-DkI3FgkS.js","/assets/zoom-labels-C5pofvd7.js","/assets/zoom-persistence-VlNbT4sy.js","/assets/zoom-toast-Bbm8ypbt.js"]};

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
