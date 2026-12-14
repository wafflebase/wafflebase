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
const MANIFEST = {"version":"e31752643120d45b","base":"/","precache":["/assets/PrivateRoute-GwU9i2Mu.js","/assets/analytics-zzlbZwSr.js","/assets/chat-BtGRwHZj.js","/assets/chat-cache-CZHpL2ml.js","/assets/index-DkgBlGJB.css","/assets/index-qfuTzWBd.js","/assets/ios-shell-U-c7mexa.js","/assets/page-title-BSubl-Na.js","/assets/use-account-settings-C6q0EIU6.js","/assets/use-chat-badge-CUiFYQ1Q.js","/assets/use-chat-stream-DqB0illN.js","/assets/use-view-analytics-yLucI15h.js","/assets/vendor-app-CW_9yh7r.js","/assets/vendor-react-CnsNaNKy.js","/assets/vendor-ui-Cbbn7Pmn.js","/assets/vendor-yorkie-BsZ7ONsl.js"],"assets":["/assets/AuthorAvatar-CKHzFSJy.js","/assets/CommentSidePanel-BYdnVp1V.js","/assets/CommentThreadCard-CaQfELYn.js","/assets/IconAlertTriangle-B3BXMcvK.js","/assets/IconArrowDown-6oMtFr6O.js","/assets/IconArrowUp-Cmn9GxVC.js","/assets/IconBorderAll-VYFAJYmm.js","/assets/IconBrush-DihAag92.js","/assets/IconCalendar-ByhLEmKk.js","/assets/IconChevronRight-B7Ijxwa-.js","/assets/IconChevronUp-C4f7DgAh.js","/assets/IconCopy-pk8mhZmB.js","/assets/IconCut-DgwQM9dI.js","/assets/IconDots-BB-WhhzQ.js","/assets/IconDotsVertical-DVNBLqRD.js","/assets/IconDownload-BgysoY5T.js","/assets/IconExternalLink-DDvfQWw-.js","/assets/IconEye-BDHBbXQg.js","/assets/IconEyeOff-BIYE3ld0.js","/assets/IconHash-WZV5Dkyj.js","/assets/IconLink-BRtggpmk.js","/assets/IconList-i0WvYwgR.js","/assets/IconListCheck-BJGMk5bc.js","/assets/IconLock-B4bB6UBi.js","/assets/IconMessagePlus-DkAImGF-.js","/assets/IconPalette-LRdgE1dB.js","/assets/IconPencil-DCqhzt65.js","/assets/IconPlayerPlay-cqP16-oC.js","/assets/IconPlus-C_KFUPso.js","/assets/IconRowInsertTop-CJej27Mw.js","/assets/IconStrikethrough-BsqeUU3F.js","/assets/IconTable-B6htH8FP.js","/assets/IconTrash-e4Bf2DkD.js","/assets/IconUser-_BOQMik8.js","/assets/IconUsers-DDgcxZqz.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-BgMDuAU3.js","/assets/PrivateRoute-GwU9i2Mu.js","/assets/abnfDiagram-VCTEODGH-Clwbbm3k.js","/assets/alert-dialog-Iq8lcSXH.js","/assets/analytics-zzlbZwSr.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-DO-ZG79W.js","/assets/arc-B1ShEy9q.js","/assets/architectureDiagram-5GKGNRK7-BqklD4ib.js","/assets/avatar-BIwVnnB1.js","/assets/avatar-stack-ChLZSN9P.js","/assets/badge-JF8NZhCz.js","/assets/band-BsW6ke0v.js","/assets/band-numerics-BKDu0hTX.js","/assets/bar-chart-renderer-CBjwJ-XS.js","/assets/blockDiagram-I7D4REHJ-ByE6V4eM.js","/assets/board-detail-BA07_E_N.js","/assets/board-document-Dw3Qy6lH.js","/assets/board-export-BGCKuJxl.js","/assets/board-follow-bridge-DNsoAIxM.js","/assets/board-view-BKRDtY9V.js","/assets/brand-ground-Cfqh7UDo.js","/assets/brand-notice-BlD1ihYX.js","/assets/c4Diagram-7LVT6UL2-BkEPR6gN.js","/assets/channel-CJTFPnr9.js","/assets/chart-C0kbCdEl.js","/assets/chart-editor-panel-BciGP8sm.js","/assets/chart-object-layer-BUhAPi5o.js","/assets/chat-BtGRwHZj.js","/assets/chat-anchor-D2VVxSik.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-CZHpL2ml.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-4KtBY7ho.js","/assets/chat-panel-CnYkVgtm.js","/assets/chat-panel-context-CwOSDqtw.js","/assets/chat-panel-slot-D6PRc9_Y.js","/assets/checkbox-BWpYaYTz.js","/assets/chunk-2Q5K7J3B-CUw3VuQg.js","/assets/chunk-5VM5RSS4-BuCjAmqR.js","/assets/chunk-F27PBJKO-UkIg7s9N.js","/assets/chunk-IMKFNOWR-Cium_wGj.js","/assets/chunk-JWPE2WC7-CdU0r0dv.js","/assets/chunk-POPQ4Y6H-CqWfJgku.js","/assets/chunk-SVP7TREG-C8OTegIF.js","/assets/chunk-TICWLB2K-Ct4wxWNO.js","/assets/chunk-XXDRQBXY-t4DNUkYv.js","/assets/classDiagram-ZZMXUADV-B6syp1fB.js","/assets/classDiagram-v2-VYDZK3BY-eJli774F.js","/assets/code-language-packs-pmhLtEMy.js","/assets/color-swatch-button-Du5_LiK_.js","/assets/conditional-format-panel-BZdJ5a12.js","/assets/consent-page-hlk-cshu.js","/assets/context-menu-D2Bj8efi.js","/assets/copy-demo-page-DsWneFKj.js","/assets/cose-bilkent-JH36ORCC-4u2aV0uR.js","/assets/custom-emoji-dialog-BjMrDym_.js","/assets/cynefin-OW5HDTMX-57VR2e-d.js","/assets/cynefinDiagram-5FMLGOSQ-CqC8k7pt.js","/assets/cytoscape.esm-BcdHoidG.js","/assets/dagre-GXQ25YYZ-yf1TBAQr.js","/assets/data-validation-panel-C_EVM6-I.js","/assets/datasource-dialog-D95s33ay.js","/assets/datasource-selector-DhSOrjQQ.js","/assets/datasource-view-BAax4whQ.js","/assets/datasources-RgALDVtY.js","/assets/date-cell-BYHJlYAz.js","/assets/date-format-preference-C4eh7UdW.js","/assets/default-light-Cf3XIYYF.js","/assets/defaultLocale-b9mqgmQW.js","/assets/diagram-S7CK7UJ4-BkPqYFXF.js","/assets/diagram-UQ7AKVKN-CpMvdQg2.js","/assets/diagram-VSXAHHWV-CG2d5mWW.js","/assets/diagram-VX7I27RA-DpQUmL1V.js","/assets/diagram-Z3DM3KII-BElcveDt.js","/assets/docs-detail-R5mUsIuJ.js","/assets/docs-formatting-toolbar-pfv6gfB0.js","/assets/document-analytics-DWSdH0sx.js","/assets/document-detail-7jb6u26j.js","/assets/document-link-Bh5xgbj2.js","/assets/document-list-BAh6KaM7.js","/assets/document-list-utils-CiLwOaj5.js","/assets/document-thumbnail-CmuQuEbN.js","/assets/document-type-meta-CJnJ27y0.js","/assets/documents-DuvPbRpr.js","/assets/docx-actions-sFiooYNx.js","/assets/dropdown-menu-ta_uINNp.js","/assets/ebnfDiagram-PWID7BFC-C-PMYUMj.js","/assets/emoji-glyph-CwbjsCrd.js","/assets/emoji-picker-EeO6ByR0.js","/assets/en_US-Xy8_JU3U.js","/assets/en_US-bgE-3Dag.js","/assets/erDiagram-RLTQ6QDP-CKb7SbeW.js","/assets/export-utils-C5risjCv.js","/assets/file-detail-BkGl2O1E.js","/assets/file-meta-DoUmZ0or.js","/assets/files-CXCWWg0x.js","/assets/fit-to-content-BJ_f7HUc.js","/assets/flowDiagram-HODETNUW-xQprUfuc.js","/assets/folders-ZaGOmy_c.js","/assets/font-catalog.full-CiEWZ49D.js","/assets/font-files.data-2qXhbylo.js","/assets/font-size-picker-BXG4SGLq.js","/assets/footer-BEGVkX2H.js","/assets/ganttDiagram-EL5Y4UJY-DjUNUg4p.js","/assets/generic-file-view-0WWZet6b.js","/assets/gitGraphDiagram-WWUBYQGX-BrtyDa1d.js","/assets/group-channels-Bw596WQ4.js","/assets/history-panel-D3F3tUJf.js","/assets/image-cache-COhRfdPw.js","/assets/image-object-layer-D0uvC4nK.js","/assets/image-upload-B3abch0i.js","/assets/index-Bt1xBnmd.js","/assets/index-Cl5tUu28.js","/assets/index-ClPnKbTw.js","/assets/index-DkgBlGJB.css","/assets/index-Dov2qMUD.js","/assets/index-qfuTzWBd.js","/assets/infoDiagram-27XIBGKW-61LwW3nb.js","/assets/init-BJiRBYd-.js","/assets/input-CZb1wIUq.js","/assets/invite-accept-Bign52Ss.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-U-c7mexa.js","/assets/ishikawaDiagram-5VMMS53U-p2X7HmBk.js","/assets/journeyDiagram-3NMN7TZE-rxkCorR8.js","/assets/kanban-definition-UXKFOSKX-CLFlyCkT.js","/assets/katex-BSxtyrtS.js","/assets/label-BEtdsD4n.js","/assets/lakehouse-feature-gSmQhyQn.js","/assets/last-section-BUQYrSah.js","/assets/layout-C5-x6z98.js","/assets/layout-CK94mFYl.js","/assets/linear-hROeC8er.js","/assets/list-empty-state-DI-Qp8M6.js","/assets/load-error-state-EDrvVnqA.js","/assets/marketing-page-e-e7-UzC.js","/assets/master-CoZOBhbJ.js","/assets/memory-B8f5dcF8.js","/assets/mermaid.core-BRE_-CnC.js","/assets/migrate-CCvdPGvu.js","/assets/mindmap-definition-YA3MSWOX-BKrpI0HG.js","/assets/mobile-slides-view-j1ZBuDp3.js","/assets/moderation-BdeHn__D.js","/assets/not-found-page-Dv05tSTO.js","/assets/notes-detail-LYPbQvBo.js","/assets/notes-editor-engine-BfrY4Hw-.js","/assets/notes-toolbar-BlADNqZ9.js","/assets/notes-zoom-B5NVrEDA.js","/assets/oauth-CRRL5djr.js","/assets/ordinal-6Hptbh26.js","/assets/page-C4UdTGlY.js","/assets/page-CpGaD0uq.js","/assets/page-DRlaUL2Z.js","/assets/page-Da476Qhs.js","/assets/page-DaC-O8cW.js","/assets/page-cjKxCnuF.js","/assets/page-title-BSubl-Na.js","/assets/pdf-EkMhSDVQ.js","/assets/pdf-J8vQhcxO.js","/assets/pdf-actions-DH9zVT9e.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-DhiRWLUt.js","/assets/pieDiagram-E7YTZNPT-CuQPy86y.js","/assets/pivot-editor-panel-BI6FD8__.js","/assets/platform-CvPdbbVk.js","/assets/popover-kFo1EGs-.js","/assets/pptx-actions-ByGB9Unc.js","/assets/preview-surface-CivwJcDW.js","/assets/profile-card-DIpqHoPM.js","/assets/public-templates-CQyl5SwB.js","/assets/purify.es-Cp9h1GuQ.js","/assets/quadrantDiagram-AXDQQJYC-DGftd6hL.js","/assets/radio-group-BIt-h3lo.js","/assets/railroadDiagram-O6MQD6OU-DaqLYdOX.js","/assets/report-queue-DSkgJRwk.js","/assets/report-uetKvACQ.js","/assets/requirementDiagram-BXWQKSXE-CtQAj2O3.js","/assets/revision-preview-D_tuyN8Y.js","/assets/ruler-backdrop-7y3Wx3yH.js","/assets/sankeyDiagram-P5KCCOFB-KDCOa0_3.js","/assets/scroll-behavior-vjr9JA4J.js","/assets/section-CypS98gc.js","/assets/section-head-CM69bmUS.js","/assets/select-B12p-eVY.js","/assets/send-to-chat-D44Y8ipF.js","/assets/separator-CqVUt12s.js","/assets/sequenceDiagram-WJ2MYXX4-TpeKvICR.js","/assets/shape-CQaNLSri.js","/assets/shape-object-layer-7jmg2GsF.js","/assets/share-links-BTl8ocR9.js","/assets/shared-document-pchaeqgB.js","/assets/sheet-core-D3acpZpw.js","/assets/sheet-formula-eval-lJrUaO4C.js","/assets/sheet-formula-parser-DiOozdyE.js","/assets/sheet-import-actions-CxqBzJNi.js","/assets/sheet-view-BaUi3bXl.js","/assets/shortcuts-help-dialog-CaCjNB-a.js","/assets/side-panel-layout-DWeyG0f4.js","/assets/site-header-uFYhZKOO.js","/assets/site-pages-D_L-rFxo.js","/assets/sizeCapture-INFHLROL-BxXrmnkk.js","/assets/skeleton-ElzYKKbi.js","/assets/slider-qmv0mR6O.js","/assets/slides-detail-BsOjCSgx.js","/assets/slides-editor-engine-C2B2Df7N.js","/assets/slides-fit-chip-CcDf6boH.js","/assets/slides-image-input-Qvjo92kj.js","/assets/slides-view-FJ7WG378.js","/assets/slides-view-memory-Bs6uWxE4.js","/assets/stateDiagram-D77RDMKH-BipI8dI_.js","/assets/stateDiagram-v2-MP3YSRHH-CklreSTd.js","/assets/string-C5xQjJsJ.js","/assets/swimlanes-42K2YHIH-DCiUYzWI.js","/assets/swimlanesDiagram-VR7AAH4N-DeC9yoFl.js","/assets/switch-DsrjG0PP.js","/assets/table-CtOD9Em9.js","/assets/table-grid-picker-CAKpMoHl.js","/assets/tabs-DYqP8QMS.js","/assets/template-category-items-DArLjAMN.js","/assets/template-gallery-BjrI3sgl.js","/assets/template-landing-DuI5RSXZ.js","/assets/template-review-queue-BbhAWPPk.js","/assets/templates-CenOBdaV.js","/assets/text-edit-section-DX1BenKA.js","/assets/textarea-Bhh1OWBw.js","/assets/theme-panel-DmmOjQcS.js","/assets/theme-toggle-BmL3hFmH.js","/assets/thread-view-B931AGts.js","/assets/thumbnails-Ca6WvqUQ.js","/assets/time-1a3fJWqc.js","/assets/timeline-definition-24CTP7MA-C_yF5oZS.js","/assets/toggle-Dk-JPm0S.js","/assets/toolbar-BVWNyjh8.js","/assets/trash-page-U2aVtc25.js","/assets/unread-dot-Dev6P6NC.js","/assets/upload-kind-BtzrLKEX.js","/assets/upload-panel-DqS4wy05.js","/assets/upload-queue-B9wAVT5Y.js","/assets/use-account-settings-C6q0EIU6.js","/assets/use-case-prompt-BNUrXB7v.js","/assets/use-chat-CWuzxBxJ.js","/assets/use-chat-badge-CUiFYQ1Q.js","/assets/use-chat-stream-DqB0illN.js","/assets/use-coarse-pointer-B8i4XZp8.js","/assets/use-discussion-signal-CYn1f0th.js","/assets/use-mobile-sheet-gestures-Ony3mS3z.js","/assets/use-moderation-B2I0E0QR.js","/assets/use-object-layer-Ufi1E9ad.js","/assets/use-presence-updater-xWwtdv68.js","/assets/use-reveal-B07BVWje.js","/assets/use-revision-history-CweOOpTB.js","/assets/use-send-to-chat-C72pftNY.js","/assets/use-thumbnail-auto-capture-u_cEtbtA.js","/assets/use-view-analytics-yLucI15h.js","/assets/use-workspace-members-FLyNxfhg.js","/assets/use-workspace-nav-items-DETVETIf.js","/assets/vendor-app-CW_9yh7r.js","/assets/vendor-jszip-BqHPnMYb.js","/assets/vendor-react-CnsNaNKy.js","/assets/vendor-ui-Cbbn7Pmn.js","/assets/vendor-ui-history-Deb2mbeE.js","/assets/vendor-yorkie-BsZ7ONsl.js","/assets/vennDiagram-4TSXK5OY-CQafi0LM.js","/assets/views-trend-chart-38EeHByT.js","/assets/wardleyDiagram-VM6X3IG4-BW2bcb-i.js","/assets/wb-button-CApvkUBC.js","/assets/webhook-copy-B2uL4Xoy.js","/assets/webhook-detail-page-Cn9Wd4r5.js","/assets/webhooks-section-Wd0Zf2c1.js","/assets/workspace-analytics-CdSYzJRa.js","/assets/workspace-documents-D0WsLqcV.js","/assets/workspace-home-BmF1mHNe.js","/assets/workspace-settings-DOpadsHX.js","/assets/workspace-templates-Dcnu13al.js","/assets/xlsx-drawing-parser-DIk7i0r2.js","/assets/xychartDiagram-S5SC5T6Z-CrZI3d4a.js","/assets/yield-Rq9Uarpg.js","/assets/yorkie-array-remove-DP1pjUx9.js","/assets/yorkie-board-store-DmseaAJM.js","/assets/yorkie-doc-store-B5m0MMAx.js","/assets/yorkie-plain-C7nbrwWD.js","/assets/yorkie-slides-store-Cq4nv80O.js","/assets/zoom-anchor-Btv0RGZx.js","/assets/zoom-control-BVYV0CLD.js","/assets/zoom-labels-JJnR81qp.js","/assets/zoom-persistence-3rU9XjTH.js","/assets/zoom-toast-CAcnGraT.js"]};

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
