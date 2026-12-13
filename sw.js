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
const MANIFEST = {"version":"b34e38e4a9d587ea","base":"/","precache":["/assets/PrivateRoute-QdNEIrQO.js","/assets/analytics-DQWfveBQ.js","/assets/chat-C8nxR2BO.js","/assets/chat-cache-CZHpL2ml.js","/assets/index-BNLSGlcx.js","/assets/index-CchYb4L9.css","/assets/ios-shell-U-c7mexa.js","/assets/page-title-BSubl-Na.js","/assets/use-account-settings-D9YaHOk-.js","/assets/use-chat-badge-CwRYfic6.js","/assets/use-chat-stream-UZSF1Ywa.js","/assets/use-view-analytics-C-WgOrR1.js","/assets/vendor-app-BcBGZPNR.js","/assets/vendor-react-CnsNaNKy.js","/assets/vendor-ui-BVt32Lip.js","/assets/vendor-yorkie-BsZ7ONsl.js"],"assets":["/assets/AuthorAvatar--vKZCv1l.js","/assets/CommentSidePanel-C_yKHoLW.js","/assets/CommentThreadCard-D-mSIsHe.js","/assets/IconArrowDown-BMxTcrdl.js","/assets/IconArrowUp-gjzFrG_Y.js","/assets/IconBorderAll-CsFSIlAu.js","/assets/IconBrush-B6OOJn3k.js","/assets/IconCalendar-CloP8STl.js","/assets/IconChevronRight-CR35yNk9.js","/assets/IconChevronUp-DvwY-KlX.js","/assets/IconCopy-iaTH90fo.js","/assets/IconCut-BbWfDlh3.js","/assets/IconDots-BKN6gt4z.js","/assets/IconDotsVertical-BPYTka2T.js","/assets/IconDownload-B-GZjvqM.js","/assets/IconExternalLink-DcANbYh-.js","/assets/IconEye-BAvwXk0A.js","/assets/IconEyeOff-D3yeLC64.js","/assets/IconHash-DuV7VJC8.js","/assets/IconLink-Dnf94QF0.js","/assets/IconList-CynczU9Q.js","/assets/IconListCheck-CvFKv9rh.js","/assets/IconLock-D8tfFIOv.js","/assets/IconMessagePlus-CUJX-XQR.js","/assets/IconPalette-DM8Z2GTy.js","/assets/IconPencil-AeIFv8LF.js","/assets/IconPlayerPlay-BgcfrlhH.js","/assets/IconPlus-k6kyx6WH.js","/assets/IconRowInsertTop-BQGx3MvW.js","/assets/IconStrikethrough-Dzp0Akgi.js","/assets/IconTable-D6cUZAoQ.js","/assets/IconTrash-CIrR291b.js","/assets/IconUser-QzX2Kwwv.js","/assets/IconUsers-CUcJovGo.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-VfMSpwWr.js","/assets/PrivateRoute-QdNEIrQO.js","/assets/abnfDiagram-VCTEODGH-D2RehrIj.js","/assets/alert-dialog-CCGTN8VC.js","/assets/analytics-DQWfveBQ.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-CoHwfwue.js","/assets/arc-CC4ED3uL.js","/assets/architectureDiagram-5GKGNRK7-BApCYCNC.js","/assets/avatar-Dgtqjdcy.js","/assets/avatar-stack-B8DOxFGU.js","/assets/badge-CmFYUhzd.js","/assets/band-glbZSiho.js","/assets/band-numerics-Bk5Cptxh.js","/assets/bar-chart-renderer-BNeGReh5.js","/assets/blockDiagram-I7D4REHJ-DdNM8_q_.js","/assets/board-detail-B-eqX3jZ.js","/assets/board-document-Dw3Qy6lH.js","/assets/board-export-Bl-fpbMU.js","/assets/board-follow-bridge-DNsoAIxM.js","/assets/board-view-C8ww-hHK.js","/assets/brand-ground-CowngXF2.js","/assets/brand-notice-BlD1ihYX.js","/assets/c4Diagram-7LVT6UL2-WMTls2OI.js","/assets/channel-C92xrV7B.js","/assets/chart-D5s6nU7R.js","/assets/chart-editor-panel-q85xikFy.js","/assets/chart-object-layer-BXhzNCGA.js","/assets/chat-C8nxR2BO.js","/assets/chat-anchor-Dvmmw7dN.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-CZHpL2ml.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-Ce9y5Uw_.js","/assets/chat-panel-C8zFd63K.js","/assets/chat-panel-context-CRiuEJlJ.js","/assets/chat-panel-slot-C6ShgSiz.js","/assets/checkbox-DS-ocMkN.js","/assets/chunk-2Q5K7J3B-Cee2NsLC.js","/assets/chunk-5VM5RSS4-CSu9nFzC.js","/assets/chunk-F27PBJKO-DzarZskl.js","/assets/chunk-IMKFNOWR-C3ktgP5Z.js","/assets/chunk-JWPE2WC7-DFqMg7sk.js","/assets/chunk-POPQ4Y6H-DvhfQNMq.js","/assets/chunk-SVP7TREG-CKevWzmU.js","/assets/chunk-TICWLB2K-CO8iWe6a.js","/assets/chunk-XXDRQBXY-LR5Ii3Ks.js","/assets/classDiagram-ZZMXUADV-Bh7as9p_.js","/assets/classDiagram-v2-VYDZK3BY-CWFvQ7at.js","/assets/code-language-packs-CeI-eFQ-.js","/assets/color-swatch-button-WkASywer.js","/assets/conditional-format-panel-B_T04K7J.js","/assets/context-menu-D5xqqBZo.js","/assets/copy-demo-page-CHSi3hI6.js","/assets/cose-bilkent-JH36ORCC-DQtskFB-.js","/assets/custom-emoji-dialog-Dt3-JsPi.js","/assets/cynefin-OW5HDTMX-YPbEhJ0Q.js","/assets/cynefinDiagram-5FMLGOSQ-s8WhFFRV.js","/assets/cytoscape.esm-BcdHoidG.js","/assets/dagre-GXQ25YYZ-DOkyX4r4.js","/assets/data-validation-panel-DJ2k9-Gv.js","/assets/datasource-dialog-Doz44Svy.js","/assets/datasource-selector-B-0BZd_I.js","/assets/datasource-view-CawkWpnu.js","/assets/datasources-DBxZmo83.js","/assets/date-cell-CruQp8yv.js","/assets/date-format-preference-C4eh7UdW.js","/assets/default-light-Cf3XIYYF.js","/assets/defaultLocale-b9mqgmQW.js","/assets/diagram-S7CK7UJ4-DCuqsw0g.js","/assets/diagram-UQ7AKVKN-C4vGvnIN.js","/assets/diagram-VSXAHHWV-CBnQS_3-.js","/assets/diagram-VX7I27RA-CjUSWkqy.js","/assets/diagram-Z3DM3KII-CECDYp0o.js","/assets/docs-detail-B1pfqMWx.js","/assets/docs-formatting-toolbar-C0jTuQkh.js","/assets/document-analytics-BUURlUJp.js","/assets/document-detail-7CqIzzxo.js","/assets/document-link-DEFvnu8J.js","/assets/document-list-BXXpoUfl.js","/assets/document-list-utils-BEcKkhw6.js","/assets/document-thumbnail-BXLsxVmb.js","/assets/document-type-meta-CCKxWM5H.js","/assets/documents-DulL-aww.js","/assets/docx-actions-BA8Lp_ry.js","/assets/dropdown-menu-pjuSnHwO.js","/assets/ebnfDiagram-PWID7BFC-BED0WSFX.js","/assets/emoji-glyph-BJgyDR_8.js","/assets/emoji-picker-1xLSO85J.js","/assets/en_US-Xy8_JU3U.js","/assets/en_US-bgE-3Dag.js","/assets/erDiagram-RLTQ6QDP-0J20FYrC.js","/assets/export-utils-ds3vmHN9.js","/assets/file-detail-r0c5MzeB.js","/assets/file-meta-DoUmZ0or.js","/assets/files-CmSeVkvu.js","/assets/fit-to-content-DoicDYml.js","/assets/flowDiagram-HODETNUW-epFLbbFN.js","/assets/folders-vkhO42Bp.js","/assets/font-catalog.full-CiEWZ49D.js","/assets/font-files.data-2qXhbylo.js","/assets/font-size-picker-HqjOUPGS.js","/assets/footer-VJJq_5DS.js","/assets/ganttDiagram-EL5Y4UJY-9MiAtDDi.js","/assets/generic-file-view-CXH8X8lq.js","/assets/gitGraphDiagram-WWUBYQGX-Df90XOaL.js","/assets/group-channels-Bw596WQ4.js","/assets/history-panel-B61pmahT.js","/assets/image-cache-D68RfpZY.js","/assets/image-object-layer-DL5dd-_Y.js","/assets/image-upload-DOzWTvsy.js","/assets/index-BNLSGlcx.js","/assets/index-BwmWsf_u.js","/assets/index-CchYb4L9.css","/assets/index-CxvqOymH.js","/assets/index-Dn6eAFVT.js","/assets/index-SLwcriVQ.js","/assets/infoDiagram-27XIBGKW-C6CAl1y1.js","/assets/init-BJiRBYd-.js","/assets/input-DYNnx5Rv.js","/assets/invite-accept-DScDkfzP.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-U-c7mexa.js","/assets/ishikawaDiagram-5VMMS53U-D7LkDDnr.js","/assets/journeyDiagram-3NMN7TZE-78CtXz6V.js","/assets/kanban-definition-UXKFOSKX-D13zOu8W.js","/assets/katex-BSxtyrtS.js","/assets/label-CHbnzqER.js","/assets/lakehouse-feature-B9Wjca5t.js","/assets/last-section-BUQYrSah.js","/assets/layout-BIB-4R5p.js","/assets/layout-ChkMZb1s.js","/assets/linear-psWRteIh.js","/assets/list-empty-state-CIeuQfVe.js","/assets/load-error-state-DfoIuAyq.js","/assets/marketing-page-C0akoguk.js","/assets/master-CoZOBhbJ.js","/assets/memory-CM04hj53.js","/assets/mermaid.core-CImt-BgI.js","/assets/migrate-C1y-yZYI.js","/assets/mindmap-definition-YA3MSWOX-0h0oRJtT.js","/assets/mobile-slides-view-BqCcoyT0.js","/assets/moderation-DFxVCQIR.js","/assets/not-found-page-CR2OOOWh.js","/assets/notes-detail-CoMLgBa0.js","/assets/notes-editor-engine-Bq-PjF0V.js","/assets/notes-toolbar-BumgtISu.js","/assets/notes-zoom-C9BwP6bb.js","/assets/ordinal-DRQGlHiH.js","/assets/page-7IQ1lckX.js","/assets/page-9k2o0o6d.js","/assets/page-CFgJM-NM.js","/assets/page-CgnWL1Sw.js","/assets/page-DVdCy2cb.js","/assets/page-DtvMVn_3.js","/assets/page-title-BSubl-Na.js","/assets/pdf-B0YcOe6d.js","/assets/pdf-EkMhSDVQ.js","/assets/pdf-actions-DR-ys0UZ.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-ZAGlWIGU.js","/assets/pieDiagram-E7YTZNPT-Bs7XT2fS.js","/assets/pivot-editor-panel-CS0j21y1.js","/assets/platform-CvPdbbVk.js","/assets/popover-B8fS52P8.js","/assets/pptx-actions-DNieR9x-.js","/assets/preview-surface-fh3GopIS.js","/assets/profile-card-DmceHI5a.js","/assets/public-templates-By8w3LWn.js","/assets/purify.es-Cp9h1GuQ.js","/assets/quadrantDiagram-AXDQQJYC-DEifzYi3.js","/assets/radio-group-9PkvNxBV.js","/assets/railroadDiagram-O6MQD6OU-BiyFzx0b.js","/assets/report-ljernpXw.js","/assets/report-queue-CJO0EWiI.js","/assets/requirementDiagram-BXWQKSXE-ClnRF-zq.js","/assets/revision-preview-raLoWhJ3.js","/assets/ruler-backdrop-ac6Pyzdq.js","/assets/sankeyDiagram-P5KCCOFB-DZ6tmVDw.js","/assets/scroll-behavior-vjr9JA4J.js","/assets/section-DKlAQTEr.js","/assets/section-head-C7OuZS5I.js","/assets/select-DlVutC35.js","/assets/send-to-chat-F4xb7LYZ.js","/assets/separator-NzbVa0NU.js","/assets/sequenceDiagram-WJ2MYXX4-CVuKCAiY.js","/assets/shape-3WHynADM.js","/assets/shape-object-layer-BBWceyEu.js","/assets/share-links-CWsmW0j9.js","/assets/shared-document-Dy_4O6IC.js","/assets/sheet-core-DnUwh9jq.js","/assets/sheet-formula-eval-DEIS8jkf.js","/assets/sheet-formula-parser-DiOozdyE.js","/assets/sheet-import-actions-BLcfvDKs.js","/assets/sheet-view-NFDeRqgH.js","/assets/shortcuts-help-dialog-CjYkHe7v.js","/assets/side-panel-layout-qolVGXOe.js","/assets/site-header-C4VHYiUj.js","/assets/site-pages-D_L-rFxo.js","/assets/sizeCapture-INFHLROL-CYkORLic.js","/assets/skeleton-BnuQnTtl.js","/assets/slider-4LBAlJHi.js","/assets/slides-detail-3AFcSLtG.js","/assets/slides-editor-engine-Dzqn-P3O.js","/assets/slides-fit-chip-D6wfKqRn.js","/assets/slides-image-input-DAo5i1wN.js","/assets/slides-view-BHlXSOsi.js","/assets/slides-view-memory-B5YPks8l.js","/assets/stateDiagram-D77RDMKH-UecWgpnH.js","/assets/stateDiagram-v2-MP3YSRHH-uRcHINg9.js","/assets/string-C5xQjJsJ.js","/assets/swimlanes-42K2YHIH-8q-NlsoM.js","/assets/swimlanesDiagram-VR7AAH4N-BpNCNQva.js","/assets/switch-DAuVmhuA.js","/assets/table-DXdKJVm_.js","/assets/table-grid-picker-CAKpMoHl.js","/assets/tabs-Bbdnu_X4.js","/assets/template-category-items-BWTOxLDI.js","/assets/template-gallery-Ba5aqDhy.js","/assets/template-landing-xVSjeTNn.js","/assets/template-review-queue-Dtnby-b7.js","/assets/templates-BopKuY4t.js","/assets/text-edit-section-Cff_JlBS.js","/assets/textarea-Bl_fu1wW.js","/assets/theme-panel-gKzlkN0L.js","/assets/thread-view-pV6BCrn-.js","/assets/thumbnails-Ddn8aW7H.js","/assets/time-DEGop3EP.js","/assets/timeline-definition-24CTP7MA-BHUaSFF0.js","/assets/toggle-COxw7YEd.js","/assets/toolbar-Bi4GVs4L.js","/assets/trash-page-C3lAoLR6.js","/assets/unread-dot-BS3OcZrr.js","/assets/upload-kind-BtzrLKEX.js","/assets/upload-panel-B8EcmOiu.js","/assets/upload-queue-CSurnsLw.js","/assets/use-account-settings-D9YaHOk-.js","/assets/use-case-prompt-DXl3jUU2.js","/assets/use-chat-BCSV-OVy.js","/assets/use-chat-badge-CwRYfic6.js","/assets/use-chat-stream-UZSF1Ywa.js","/assets/use-coarse-pointer-B8i4XZp8.js","/assets/use-discussion-signal-Bw41dJgG.js","/assets/use-mobile-sheet-gestures-6UAx8TKF.js","/assets/use-moderation-Csgy9IhW.js","/assets/use-object-layer-Bh8Kh7CF.js","/assets/use-presence-updater-dqA8IRgp.js","/assets/use-reveal-CQcMp59l.js","/assets/use-revision-history-kotnmXLn.js","/assets/use-send-to-chat-ZhxG3OzZ.js","/assets/use-thumbnail-auto-capture-PCRKFTcB.js","/assets/use-view-analytics-C-WgOrR1.js","/assets/use-workspace-members-DTdJ2jtr.js","/assets/use-workspace-nav-items-B9qAZ92s.js","/assets/vendor-app-BcBGZPNR.js","/assets/vendor-jszip-BqHPnMYb.js","/assets/vendor-react-CnsNaNKy.js","/assets/vendor-ui-BVt32Lip.js","/assets/vendor-ui-history-BGRkxaZD.js","/assets/vendor-yorkie-BsZ7ONsl.js","/assets/vennDiagram-4TSXK5OY-D2y42qpw.js","/assets/views-trend-chart-yDnTQl27.js","/assets/wardleyDiagram-VM6X3IG4-Cg6PjZ67.js","/assets/wb-button-B3qTETpH.js","/assets/webhook-copy-B2uL4Xoy.js","/assets/webhook-detail-page-DEDz9ejr.js","/assets/webhooks-section-CCj-hzVd.js","/assets/workspace-analytics-UszlwwNS.js","/assets/workspace-documents-Dtw2NCHN.js","/assets/workspace-home-DtI9VEka.js","/assets/workspace-settings-V-7OUnC0.js","/assets/workspace-templates-C15DCPhl.js","/assets/xlsx-drawing-parser-BFk0y1PJ.js","/assets/xychartDiagram-S5SC5T6Z-Bu0PHw3U.js","/assets/yield-Rq9Uarpg.js","/assets/yorkie-array-remove-CxXbz55S.js","/assets/yorkie-board-store-CIVZSliW.js","/assets/yorkie-doc-store-CJ9HMUA-.js","/assets/yorkie-plain-C7nbrwWD.js","/assets/yorkie-slides-store-DeS91Fl6.js","/assets/zoom-anchor-Btv0RGZx.js","/assets/zoom-control-Dr-ZzVA7.js","/assets/zoom-labels-iTpdGfkq.js","/assets/zoom-persistence-M_rPY0fb.js","/assets/zoom-toast-CU8na9Qf.js"]};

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
