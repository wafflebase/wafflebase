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
const MANIFEST = {"version":"51b340bb2c762ed1","base":"/","precache":["/assets/PrivateRoute-BL82bUVE.js","/assets/analytics-Bfo2CPM9.js","/assets/chat-B1QO_L6B.js","/assets/chat-cache-DdTXL2og.js","/assets/index-CfZ0oTJa.css","/assets/index-vJqYEN2q.js","/assets/page-title-Czb0ZcEz.js","/assets/use-account-settings-CgRjt540.js","/assets/use-chat-badge-BLMP2rrp.js","/assets/use-chat-stream-AYAnIA-f.js","/assets/use-view-analytics-DtDHS3Ra.js","/assets/vendor-app-vJc1L_Bm.js","/assets/vendor-react-mWsu5q5y.js","/assets/vendor-ui-DrSyOs1Y.js","/assets/vendor-yorkie-CkHtY1vb.js"],"assets":["/assets/AuthorAvatar-CInoR6zq.js","/assets/CommentSidePanel-D6a7DPHL.js","/assets/CommentThreadCard-BzQGlopJ.js","/assets/IconArrowDown-CsIQ-DDi.js","/assets/IconArrowUp-C5aY6kz2.js","/assets/IconBorderAll-CBY-LVQu.js","/assets/IconBrush-nnPUvfgJ.js","/assets/IconCalendar-DjYpeMU0.js","/assets/IconChevronRight-BOKb5Hvb.js","/assets/IconChevronUp-DZpPHVR9.js","/assets/IconCopy-BR3RRcgj.js","/assets/IconCut-D5Je4Qjn.js","/assets/IconDots-ChUeFn_C.js","/assets/IconDotsVertical-Cbk7RwQ6.js","/assets/IconDownload-D2iy1HQE.js","/assets/IconExternalLink-DLDOx7S-.js","/assets/IconEye-DdkshOow.js","/assets/IconEyeOff-D-w5TeTU.js","/assets/IconHash-CkV8Daed.js","/assets/IconLink-DWh4auGG.js","/assets/IconList-Botfrkq0.js","/assets/IconListCheck-CJRXn0X8.js","/assets/IconLock-DNREScaU.js","/assets/IconMessagePlus-BPBADGfE.js","/assets/IconPalette-jFvKKeaT.js","/assets/IconPencil-C94aqNh6.js","/assets/IconPlayerPlay-w9bWN92y.js","/assets/IconPlus-KbXWrIGW.js","/assets/IconRowInsertTop-CbMUCSpc.js","/assets/IconStrikethrough-DfjGIVlw.js","/assets/IconTable-WliPewax.js","/assets/IconTrash-CZiUP7am.js","/assets/IconUser-HjxPEvOu.js","/assets/IconUsers-ClMbdMtq.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-fkfPAuWu.js","/assets/PrivateRoute-BL82bUVE.js","/assets/abnfDiagram-VCTEODGH-NHsqPFgb.js","/assets/alert-dialog-hocP5ybe.js","/assets/analytics-Bfo2CPM9.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-Blt0QJK6.js","/assets/arc-DciOw5JN.js","/assets/architectureDiagram-5GKGNRK7-9ZdMdIVP.js","/assets/avatar-D4Y6cvg8.js","/assets/avatar-stack-BCqCapmW.js","/assets/badge-DaXRH6qG.js","/assets/band-C24qeFQg.js","/assets/band-numerics-C-apZfhV.js","/assets/bar-chart-renderer-zpD8tev7.js","/assets/blockDiagram-I7D4REHJ-DWOMZgeY.js","/assets/board-detail-DzCYbJzp.js","/assets/board-document-Cw5lXJwz.js","/assets/board-export-Jt8uKPP4.js","/assets/board-follow-bridge-BVdZ-fQb.js","/assets/board-view-BgW3sAZS.js","/assets/brand-ground-BS-4YL-5.js","/assets/brand-notice-BKb-JITe.js","/assets/c4Diagram-7LVT6UL2-Bq4NMCBQ.js","/assets/channel-YJ7wBeK5.js","/assets/chart-CPMcqw3H.js","/assets/chart-editor-panel-CtCZyljc.js","/assets/chart-object-layer-BtE6yASI.js","/assets/chat-B1QO_L6B.js","/assets/chat-anchor-T65Y471Y.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-DdTXL2og.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-DXFXi9Nx.js","/assets/chat-panel-DiW1kX38.js","/assets/chat-panel-context-DhANUZmX.js","/assets/chat-panel-slot-KF-qmnR9.js","/assets/checkbox-Dru-qVu9.js","/assets/chunk-2Q5K7J3B-DFGddg-Y.js","/assets/chunk-5VM5RSS4-eypJ3EZu.js","/assets/chunk-F27PBJKO-ZfHQDtAJ.js","/assets/chunk-IMKFNOWR-BWrWi8p3.js","/assets/chunk-JWPE2WC7-e_eo99iU.js","/assets/chunk-POPQ4Y6H-8DK8fkU-.js","/assets/chunk-SVP7TREG-ByXwr81m.js","/assets/chunk-TICWLB2K-VCR48UIT.js","/assets/chunk-XXDRQBXY-C-_I-kXF.js","/assets/classDiagram-ZZMXUADV-DUQH2tZC.js","/assets/classDiagram-v2-VYDZK3BY-kueX1-O5.js","/assets/code-language-packs-s5RrFMKg.js","/assets/color-swatch-button-5ZnERQ28.js","/assets/conditional-format-panel-Dwnxoh01.js","/assets/context-menu-CWmtAeRu.js","/assets/copy-demo-page-C8FDxALK.js","/assets/cose-bilkent-JH36ORCC-Dn9G28mq.js","/assets/custom-emoji-dialog-DuwdKthT.js","/assets/cynefin-OW5HDTMX-BcymzSIm.js","/assets/cynefinDiagram-5FMLGOSQ-DojGdm1V.js","/assets/cytoscape.esm-Dlcq4zQF.js","/assets/dagre-GXQ25YYZ-DPHzVcAe.js","/assets/data-validation-panel-BlrukZoD.js","/assets/datasource-dialog-DERy3fLH.js","/assets/datasource-selector-uFbrp_Lc.js","/assets/datasource-view-DcyTiFG1.js","/assets/datasources-DTPELgpn.js","/assets/date-cell-CdMQoFYQ.js","/assets/date-format-preference-NT29FmbR.js","/assets/default-light-nDGYtyoY.js","/assets/defaultLocale-DKNE9p7V.js","/assets/diagram-S7CK7UJ4-DtN-0W2-.js","/assets/diagram-UQ7AKVKN-DKpXbpX2.js","/assets/diagram-VSXAHHWV-C9zOr0xb.js","/assets/diagram-VX7I27RA-gdJG7Qgs.js","/assets/diagram-Z3DM3KII-fxrj6uN3.js","/assets/docs-detail-DgpgTWZO.js","/assets/docs-formatting-toolbar-Cl30Dskn.js","/assets/document-analytics-D2GNX6Ap.js","/assets/document-detail-Cc_MgMp6.js","/assets/document-link-CLwQpCta.js","/assets/document-list-dVPW1jaB.js","/assets/document-list-utils-Cgeaoi65.js","/assets/document-type-meta-DryUqGPZ.js","/assets/documents-B1bPdQfg.js","/assets/docx-actions-Dx_gmcu-.js","/assets/dropdown-menu-Brqdn9LW.js","/assets/ebnfDiagram-PWID7BFC-CzC8sdhR.js","/assets/emoji-glyph-CjMKJznu.js","/assets/emoji-picker-B4F1aGTC.js","/assets/en_US-DKCXq1Pk.js","/assets/en_US-DWCOKfHS.js","/assets/erDiagram-RLTQ6QDP-ChE5NS0M.js","/assets/export-utils-BS5wuAlx.js","/assets/file-detail-DidKf_mh.js","/assets/file-meta-IwqA4x5y.js","/assets/fit-to-content-B18gm6-V.js","/assets/flowDiagram-HODETNUW-DsDwvgo0.js","/assets/folders--1e7PYeY.js","/assets/font-catalog.full-DKSZ_8dx.js","/assets/font-files.data-BenF0FcL.js","/assets/font-size-picker-CfHjm4IZ.js","/assets/footer-w63_J83t.js","/assets/ganttDiagram-EL5Y4UJY-Bl_eaKlW.js","/assets/generic-file-view-C0RRkxrR.js","/assets/gitGraphDiagram-WWUBYQGX-C7CQdwVJ.js","/assets/group-channels-DZLjU2MN.js","/assets/history-panel-BnQlU5vz.js","/assets/image-cache-z8QPEmIN.js","/assets/image-object-layer-DhrfvUfP.js","/assets/image-upload-DX0SqQRs.js","/assets/index-BTWtKNJS.js","/assets/index-CTypbff0.js","/assets/index-CWYa55cX.js","/assets/index-C_BE7hO-.js","/assets/index-CfZ0oTJa.css","/assets/index-vJqYEN2q.js","/assets/infoDiagram-27XIBGKW-gN1ZfHFW.js","/assets/init-CVo_KeOj.js","/assets/input-I4uyaRll.js","/assets/invite-accept-BH9mBaZE.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-C-Wcp24-.js","/assets/ishikawaDiagram-5VMMS53U-DmWb-xhZ.js","/assets/journeyDiagram-3NMN7TZE-B9hgEM1D.js","/assets/kanban-definition-UXKFOSKX-BiRa2VYJ.js","/assets/katex-BzAU_YsX.js","/assets/label-fXQylGlW.js","/assets/lakehouse-feature-BTLUJrQt.js","/assets/last-section-CRD9mSUc.js","/assets/layout-2s6_uUUu.js","/assets/layout-CCw9HiXj.js","/assets/linear-CCi_dS-p.js","/assets/list-empty-state-DujBknSe.js","/assets/load-error-state-DzYLfBNj.js","/assets/marketing-page-Iudlr1k5.js","/assets/master-taQImwgs.js","/assets/memory-BfdiKBa9.js","/assets/mermaid.core-BXyXIUlC.js","/assets/migrate-BvOkSyaf.js","/assets/mindmap-definition-YA3MSWOX-zP7QASnI.js","/assets/mobile-slides-view-CfMdmorM.js","/assets/moderation-DB6u8BkQ.js","/assets/not-found-page-COChevZD.js","/assets/notes-detail-B1nIPzIN.js","/assets/notes-editor-engine--UvTztRJ.js","/assets/notes-toolbar-B4c4pNyB.js","/assets/notes-zoom-DfPznRWP.js","/assets/ordinal-BR4nzxFl.js","/assets/page-CEvrUvCF.js","/assets/page-CLvj2w6l.js","/assets/page-DJQnOxup.js","/assets/page-DJ_5kJDo.js","/assets/page-Do_IIcuP.js","/assets/page-I4aWQx6z.js","/assets/page-title-Czb0ZcEz.js","/assets/pdf-C-j6JtT4.js","/assets/pdf-DkAiYupj.js","/assets/pdf-actions-CLy79Ona.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-DHMK_tlX.js","/assets/pieDiagram-E7YTZNPT-B5v7KJVL.js","/assets/pivot-editor-panel-BRv7qGR2.js","/assets/platform-D8878uLA.js","/assets/popover-CWAO2U67.js","/assets/pptx-actions-a4G4puWZ.js","/assets/preview-surface-DRTFpEjm.js","/assets/profile-card-Cxve2Y_l.js","/assets/public-templates-9bLUWd7w.js","/assets/purify.es-BdSHA2jU.js","/assets/quadrantDiagram-AXDQQJYC-D7HaIzjG.js","/assets/radio-group-DTn-GKPC.js","/assets/railroadDiagram-O6MQD6OU-6Dw5Qoiq.js","/assets/report-CR9wN4l1.js","/assets/report-queue-DS8cnVUB.js","/assets/requirementDiagram-BXWQKSXE-FeqvkgRe.js","/assets/revision-preview-CqyW1Vl0.js","/assets/ruler-backdrop-C-UvJ3o3.js","/assets/sankeyDiagram-P5KCCOFB-9g6TmbkJ.js","/assets/scroll-behavior-B74yL6CS.js","/assets/section-CvFg3xdy.js","/assets/section-head-BB8rjVja.js","/assets/select-DquHOcbv.js","/assets/send-to-chat-C8UTioTa.js","/assets/separator-hAtg7eN2.js","/assets/sequenceDiagram-WJ2MYXX4-CPQGGnTb.js","/assets/shape-CuCIgYeY.js","/assets/shape-object-layer-B8Dx8NXF.js","/assets/share-links-upIcHe6E.js","/assets/shared-document-uJrmH2Io.js","/assets/sheet-core-CmFtAqaY.js","/assets/sheet-formula-eval-CFJyC8qR.js","/assets/sheet-formula-parser-DQ7fC89q.js","/assets/sheet-import-actions-BwbEnFow.js","/assets/sheet-view-BVcdx8T3.js","/assets/shortcuts-help-dialog-J2PE1rDu.js","/assets/side-panel-layout-CHlEXa2d.js","/assets/site-header-BTVtsoCp.js","/assets/site-pages-Cy2Yrras.js","/assets/sizeCapture-INFHLROL-WkV9Wfpu.js","/assets/skeleton-57d61AnY.js","/assets/slider-CwOoNZGA.js","/assets/slides-detail-CTJ496uh.js","/assets/slides-editor-engine-DCsEuFnc.js","/assets/slides-fit-chip-DsZFjeNv.js","/assets/slides-image-input-CxzZRJX0.js","/assets/slides-view-BLoY1lZC.js","/assets/slides-view-memory-DiyARDy_.js","/assets/stateDiagram-D77RDMKH-4D0GGA47.js","/assets/stateDiagram-v2-MP3YSRHH-BrCN6-l1.js","/assets/string-Ci_R5tLx.js","/assets/swimlanes-42K2YHIH-WWyqVWDp.js","/assets/swimlanesDiagram-VR7AAH4N-ivmHEbdj.js","/assets/switch-CAmX7SRX.js","/assets/table-BYrxCK3E.js","/assets/table-grid-picker-BYN5MM29.js","/assets/tabs-h0guFXYi.js","/assets/template-category-items-CBy1VefL.js","/assets/template-gallery-BlwYlac4.js","/assets/template-landing-lH721ORq.js","/assets/template-review-queue-CF-X5E4r.js","/assets/templates-CRJYAHuf.js","/assets/text-edit-section-CJBE3u9d.js","/assets/textarea-BpumjYAH.js","/assets/theme-panel-0T5YVE9W.js","/assets/thread-view-ZCGZtaki.js","/assets/time-DeFAEBbD.js","/assets/timeline-definition-24CTP7MA-CjmPLoGB.js","/assets/toggle-B_QmwnxZ.js","/assets/toolbar-Cty8DrUb.js","/assets/trash-page-Cho0IaaJ.js","/assets/unread-dot-m6_oBsie.js","/assets/upload-kind-Bp0AlsAs.js","/assets/upload-panel-KVAc9seG.js","/assets/upload-queue-D1g--XG3.js","/assets/use-account-settings-CgRjt540.js","/assets/use-chat-BO7nNJHY.js","/assets/use-chat-badge-BLMP2rrp.js","/assets/use-chat-stream-AYAnIA-f.js","/assets/use-coarse-pointer-BKTbLqfE.js","/assets/use-discussion-signal-B5EzNTS6.js","/assets/use-mobile-sheet-gestures-d64-rtpa.js","/assets/use-moderation-BSBhpUya.js","/assets/use-object-layer-rTnrJLS5.js","/assets/use-presence-updater-YHOMnQYW.js","/assets/use-reveal-Cy4L0ajs.js","/assets/use-revision-history-BjlcrIfa.js","/assets/use-send-to-chat-D8kA0Nvy.js","/assets/use-view-analytics-DtDHS3Ra.js","/assets/use-workspace-members-BUQkgl-T.js","/assets/use-workspace-nav-items-x4PSveRY.js","/assets/vendor-app-vJc1L_Bm.js","/assets/vendor-jszip-B_SsCOLU.js","/assets/vendor-react-mWsu5q5y.js","/assets/vendor-ui-DrSyOs1Y.js","/assets/vendor-ui-history-C5YYH2Xe.js","/assets/vendor-yorkie-CkHtY1vb.js","/assets/vennDiagram-4TSXK5OY-DbMzvLJ5.js","/assets/views-trend-chart-CHfwJeK7.js","/assets/wardleyDiagram-VM6X3IG4-Dpx3G7w6.js","/assets/wb-button-YNf8pgWH.js","/assets/webhook-copy-Ch0wcBbY.js","/assets/webhook-detail-page-CQNL8DUC.js","/assets/webhooks-section-BSJlI2Kv.js","/assets/workspace-analytics-CEFZ2aMF.js","/assets/workspace-documents-J0isJEdk.js","/assets/workspace-home-C1OTA6-e.js","/assets/workspace-settings-DqrcT4fq.js","/assets/workspace-templates-o-LdLU-U.js","/assets/xlsx-drawing-parser-DxEt47mU.js","/assets/xychartDiagram-S5SC5T6Z-CIm0w6YB.js","/assets/yield-DDb_6rvr.js","/assets/yorkie-array-remove-CdyJac25.js","/assets/yorkie-board-store-mOH1quGz.js","/assets/yorkie-doc-store-C9XA7qcu.js","/assets/yorkie-plain-D4me6jb2.js","/assets/yorkie-slides-store-bYZpucVT.js","/assets/zoom-anchor-B75LNUsp.js","/assets/zoom-control-aJ9mvRFh.js","/assets/zoom-labels-Bry4k4RB.js","/assets/zoom-persistence-BVEEgoY_.js","/assets/zoom-toast-BG1vGdYR.js"]};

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
