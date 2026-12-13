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
const MANIFEST = {"version":"e8cd547b04edd058","base":"/","precache":["/assets/PrivateRoute-Bayd9W67.js","/assets/analytics-naBihM0l.js","/assets/chat-Df7GUfpZ.js","/assets/chat-cache-DdTXL2og.js","/assets/index-B8zs0rNr.js","/assets/index-CchYb4L9.css","/assets/ios-shell-ZRoNV67w.js","/assets/page-title-Czb0ZcEz.js","/assets/use-account-settings-BQh6s35G.js","/assets/use-chat-badge-CqFWiQe3.js","/assets/use-chat-stream-D9-r-0r-.js","/assets/use-view-analytics-C4i4Zsac.js","/assets/vendor-app-vJc1L_Bm.js","/assets/vendor-react-mWsu5q5y.js","/assets/vendor-ui-D806jEOD.js","/assets/vendor-yorkie-CkHtY1vb.js"],"assets":["/assets/AuthorAvatar-BR_jRXt0.js","/assets/CommentSidePanel-XqG7ctjb.js","/assets/CommentThreadCard-DKKpKoS_.js","/assets/IconArrowDown-v5SrFH6-.js","/assets/IconArrowUp-DHZp9ZHa.js","/assets/IconBorderAll--KZULeAQ.js","/assets/IconBrush-BFY_Kge4.js","/assets/IconCalendar-I7dCGZZj.js","/assets/IconChevronRight-CeQ2OJam.js","/assets/IconChevronUp-DQvwm12-.js","/assets/IconCopy-QHmjB6r5.js","/assets/IconCut-CenetwOM.js","/assets/IconDots-CJ0PYROW.js","/assets/IconDotsVertical-Ue5vguLf.js","/assets/IconDownload-Ckct4HgY.js","/assets/IconExternalLink-DHd8fnKg.js","/assets/IconEye-BS_zvjq0.js","/assets/IconEyeOff-CgBQj5U1.js","/assets/IconHash-CK1qMoxd.js","/assets/IconLink-BBJzq-9W.js","/assets/IconList-C7kNdGFi.js","/assets/IconListCheck-B6AzPZU9.js","/assets/IconLock-CjzIw_Rl.js","/assets/IconMessagePlus-BO26_lma.js","/assets/IconPalette-utkLrXvu.js","/assets/IconPencil-Nf01GVoI.js","/assets/IconPlayerPlay-CWWnZNKx.js","/assets/IconPlus-Dnbc4wOz.js","/assets/IconRowInsertTop-DfVfivcK.js","/assets/IconStrikethrough-Crl6rupv.js","/assets/IconTable-Bo5URDD4.js","/assets/IconTrash-OA-nu663.js","/assets/IconUser-C4TO8V0L.js","/assets/IconUsers-Cqo3HJsC.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-B5OQvNRH.js","/assets/PrivateRoute-Bayd9W67.js","/assets/abnfDiagram-VCTEODGH-CZPk_2sO.js","/assets/alert-dialog-CVoUTuH5.js","/assets/analytics-naBihM0l.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-Br9seXsT.js","/assets/arc-Bmr_yn42.js","/assets/architectureDiagram-5GKGNRK7-CmI9KaLl.js","/assets/avatar-DyyeyOJi.js","/assets/avatar-stack-CqqNfj42.js","/assets/badge-D5_sWuXe.js","/assets/band-UFdsu6JL.js","/assets/band-numerics-B6pv1WGZ.js","/assets/bar-chart-renderer-CNV4AikF.js","/assets/blockDiagram-I7D4REHJ-6ix7lj9-.js","/assets/board-detail-BBZG3pig.js","/assets/board-document-Cw5lXJwz.js","/assets/board-export-D0S_jTYV.js","/assets/board-follow-bridge-BVdZ-fQb.js","/assets/board-view-D86WMNZk.js","/assets/brand-ground-D5ioVfGG.js","/assets/brand-notice-BKb-JITe.js","/assets/c4Diagram-7LVT6UL2-DH3P_Ndw.js","/assets/channel-8Ktp_tPO.js","/assets/chart-CsCBly_Y.js","/assets/chart-editor-panel-C8Un3Ub3.js","/assets/chart-object-layer-B4mRHzdf.js","/assets/chat-Df7GUfpZ.js","/assets/chat-anchor-CWDrdz90.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-DdTXL2og.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-BnN9Z72p.js","/assets/chat-panel-CXIda1OM.js","/assets/chat-panel-context-DY1ljbaV.js","/assets/chat-panel-slot-B7OrtOpJ.js","/assets/checkbox-wyAGosl_.js","/assets/chunk-2Q5K7J3B-1Mm6L3Wx.js","/assets/chunk-5VM5RSS4-BYVI9p_P.js","/assets/chunk-F27PBJKO-CHdnLqEz.js","/assets/chunk-IMKFNOWR-C3sUlZrz.js","/assets/chunk-JWPE2WC7-D3k0m6vN.js","/assets/chunk-POPQ4Y6H-BFOpuE3_.js","/assets/chunk-SVP7TREG-CeK1scRD.js","/assets/chunk-TICWLB2K-D-Sl9djq.js","/assets/chunk-XXDRQBXY-nO6Q8Saa.js","/assets/classDiagram-ZZMXUADV-CDQ_iJPo.js","/assets/classDiagram-v2-VYDZK3BY-CUWWIM-l.js","/assets/code-language-packs-BButTC9C.js","/assets/color-swatch-button-D0od3x1h.js","/assets/conditional-format-panel-Cz3djnZn.js","/assets/context-menu-dSH7hEeO.js","/assets/copy-demo-page-Lhnl47kz.js","/assets/cose-bilkent-JH36ORCC-KuUJqa1s.js","/assets/custom-emoji-dialog-mdjjju1x.js","/assets/cynefin-OW5HDTMX-BcymzSIm.js","/assets/cynefinDiagram-5FMLGOSQ-D20TfSAU.js","/assets/cytoscape.esm-Dlcq4zQF.js","/assets/dagre-GXQ25YYZ-k98SClg_.js","/assets/data-validation-panel-3YcIwdKQ.js","/assets/datasource-dialog-BXMqFqMg.js","/assets/datasource-selector-BVpmBgRa.js","/assets/datasource-view-DIDHbRBU.js","/assets/datasources-DHVr4Chb.js","/assets/date-cell-C2MzcDv0.js","/assets/date-format-preference-NT29FmbR.js","/assets/default-light-nDGYtyoY.js","/assets/defaultLocale-DKNE9p7V.js","/assets/diagram-S7CK7UJ4-DEFMijqa.js","/assets/diagram-UQ7AKVKN-62l54Bth.js","/assets/diagram-VSXAHHWV-DawhIYAM.js","/assets/diagram-VX7I27RA-bF5VodPp.js","/assets/diagram-Z3DM3KII-B6GSvqEP.js","/assets/docs-detail-D7hcGs-C.js","/assets/docs-formatting-toolbar-DsfXJ6QW.js","/assets/document-analytics-TPNRDdY7.js","/assets/document-detail-BSMNMGTR.js","/assets/document-link-BJlq2l5h.js","/assets/document-list-c3HErMLo.js","/assets/document-list-utils-CwKhpT9F.js","/assets/document-thumbnail-CwNpi5Ql.js","/assets/document-type-meta-D9wqLdhT.js","/assets/documents-CJspYSY5.js","/assets/docx-actions-HSD_sqtP.js","/assets/dropdown-menu-BLi-HVVa.js","/assets/ebnfDiagram-PWID7BFC-rD2gvZHV.js","/assets/emoji-glyph-R5A0B6X-.js","/assets/emoji-picker-CktttRoC.js","/assets/en_US-DKCXq1Pk.js","/assets/en_US-DWCOKfHS.js","/assets/erDiagram-RLTQ6QDP-FUuakJmq.js","/assets/export-utils-BF_14sno.js","/assets/file-detail-bwqy-4BU.js","/assets/file-meta-qApc8CbB.js","/assets/files-BwIJ72Nw.js","/assets/fit-to-content-D-csWrfu.js","/assets/flowDiagram-HODETNUW-9JGQ3FT3.js","/assets/folders-BvW-fEOE.js","/assets/font-catalog.full-DKSZ_8dx.js","/assets/font-files.data-BenF0FcL.js","/assets/font-size-picker-DbbyBjRQ.js","/assets/footer-DwpeZn7Z.js","/assets/ganttDiagram-EL5Y4UJY-BJeHuR9F.js","/assets/generic-file-view-BvrqJ-cF.js","/assets/gitGraphDiagram-WWUBYQGX-Ynx0adSZ.js","/assets/group-channels-DZLjU2MN.js","/assets/history-panel-BJUkF3du.js","/assets/image-cache-z8QPEmIN.js","/assets/image-object-layer-35s_9Wd4.js","/assets/image-upload-tfrrwRe9.js","/assets/index-B8zs0rNr.js","/assets/index-BT8bd7d4.js","/assets/index-C_YD3djU.js","/assets/index-CchYb4L9.css","/assets/index-CoajvCN0.js","/assets/index-DFenKt6P.js","/assets/infoDiagram-27XIBGKW-CujMZgK4.js","/assets/init-CVo_KeOj.js","/assets/input-BoAFGOiG.js","/assets/invite-accept-DjlCaVCx.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-ZRoNV67w.js","/assets/ishikawaDiagram-5VMMS53U-CPOH8_O8.js","/assets/journeyDiagram-3NMN7TZE-FE5A0qiU.js","/assets/kanban-definition-UXKFOSKX-jlE1umqJ.js","/assets/katex-BzAU_YsX.js","/assets/label-RdxBoRwe.js","/assets/lakehouse-feature-BN-8-d_B.js","/assets/last-section-CRD9mSUc.js","/assets/layout-Cz5qOqAK.js","/assets/layout-mPBZaLog.js","/assets/linear-D2sdPtFU.js","/assets/list-empty-state-B4pGExV6.js","/assets/load-error-state-41H-BEs_.js","/assets/marketing-page-BaJnTRN-.js","/assets/master-taQImwgs.js","/assets/memory-CAGjinQw.js","/assets/mermaid.core-BPb48e4f.js","/assets/migrate-nylbUhwT.js","/assets/mindmap-definition-YA3MSWOX-dvfPDjPZ.js","/assets/mobile-slides-view-sc4pWTJU.js","/assets/moderation-NSp8ifKf.js","/assets/not-found-page-JT7kqkjQ.js","/assets/notes-detail-DnZuAKnt.js","/assets/notes-editor-engine-BiKcJeyj.js","/assets/notes-toolbar-yLWqDnd_.js","/assets/notes-zoom-SikrBuMc.js","/assets/ordinal-wiGakAW-.js","/assets/page-BOR19zA2.js","/assets/page-Bwv0wNOQ.js","/assets/page-CLvj2w6l.js","/assets/page-Dit39SeZ.js","/assets/page-H_SaDMT7.js","/assets/page-XXCoCoPH.js","/assets/page-title-Czb0ZcEz.js","/assets/pdf-DkAiYupj.js","/assets/pdf-actions-DS5vuZvB.js","/assets/pdf-wfxpZyVC.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-DLnHta4Y.js","/assets/pieDiagram-E7YTZNPT-DBzXLBTa.js","/assets/pivot-editor-panel-Dql6E_Q6.js","/assets/platform-D8878uLA.js","/assets/popover-CljUaDC0.js","/assets/pptx-actions-iCXaA6Pk.js","/assets/preview-surface-CeDf_4mh.js","/assets/profile-card-6D4Cucot.js","/assets/public-templates-CfJ8tko6.js","/assets/purify.es-BdSHA2jU.js","/assets/quadrantDiagram-AXDQQJYC-D168CxcG.js","/assets/radio-group-CJP3lBIB.js","/assets/railroadDiagram-O6MQD6OU-BOSZe1Kf.js","/assets/report-YXeHRJQP.js","/assets/report-queue-C-_zqolG.js","/assets/requirementDiagram-BXWQKSXE-Ij3zghx9.js","/assets/revision-preview-qqXyJzZE.js","/assets/ruler-backdrop-g9bw8xiq.js","/assets/sankeyDiagram-P5KCCOFB-DtuHQGzw.js","/assets/scroll-behavior-B74yL6CS.js","/assets/section-C7SShgRd.js","/assets/section-head-BwSjYjLk.js","/assets/select-D6MPTc0N.js","/assets/send-to-chat-C8UTioTa.js","/assets/separator-w0Mdlruq.js","/assets/sequenceDiagram-WJ2MYXX4-C3bnK0vP.js","/assets/shape-XStY6Iww.js","/assets/shape-object-layer-C5XXuE16.js","/assets/share-links-BHvDo4Ty.js","/assets/shared-document-DP-7WQg0.js","/assets/sheet-core-CmFtAqaY.js","/assets/sheet-formula-eval-CFJyC8qR.js","/assets/sheet-formula-parser-DQ7fC89q.js","/assets/sheet-import-actions-CXPnmK9Z.js","/assets/sheet-view-Ceq0nUlz.js","/assets/shortcuts-help-dialog-CLQbz6CE.js","/assets/side-panel-layout-ClCwUr4K.js","/assets/site-header-Uwr-pfmJ.js","/assets/site-pages-Cy2Yrras.js","/assets/sizeCapture-INFHLROL-BYB-YSH8.js","/assets/skeleton-BObZtysn.js","/assets/slider-CXPYfgvJ.js","/assets/slides-detail-DwgMgB8y.js","/assets/slides-editor-engine-_NQ3RgLT.js","/assets/slides-fit-chip-B6QdTg6w.js","/assets/slides-image-input-DTFYZyVg.js","/assets/slides-view-ZI6Vi75g.js","/assets/slides-view-memory-C0aiPseN.js","/assets/stateDiagram-D77RDMKH-nL_TMv8D.js","/assets/stateDiagram-v2-MP3YSRHH-mcCkUqI-.js","/assets/string-Ci_R5tLx.js","/assets/swimlanes-42K2YHIH-Bd7bOESU.js","/assets/swimlanesDiagram-VR7AAH4N-DpxYsgTU.js","/assets/switch-CY_0ydcC.js","/assets/table-DLG6odm-.js","/assets/table-grid-picker-BYN5MM29.js","/assets/tabs-CeKP2jnk.js","/assets/template-category-items-D-lmfPYb.js","/assets/template-gallery-Dgb5t89D.js","/assets/template-landing-CgnCuWDl.js","/assets/template-review-queue-DNEkM-8b.js","/assets/templates-dNsVITtx.js","/assets/text-edit-section-Dp12afCJ.js","/assets/textarea-BRtS4hUP.js","/assets/theme-panel-DkkGYsrq.js","/assets/thread-view-DJi637yR.js","/assets/thumbnails-B9Xmwbd9.js","/assets/time-M7qtuYxF.js","/assets/timeline-definition-24CTP7MA-CanlenUF.js","/assets/toggle-BzL0Ooyv.js","/assets/toolbar-MZnCu2Ei.js","/assets/trash-page-CujPHOB3.js","/assets/unread-dot-CBP4Xa2I.js","/assets/upload-kind-Bp0AlsAs.js","/assets/upload-panel-D2hVotWN.js","/assets/upload-queue-DqWlK1j_.js","/assets/use-account-settings-BQh6s35G.js","/assets/use-case-prompt-BlraY0Q3.js","/assets/use-chat-4zuXVtcP.js","/assets/use-chat-badge-CqFWiQe3.js","/assets/use-chat-stream-D9-r-0r-.js","/assets/use-coarse-pointer-BKTbLqfE.js","/assets/use-discussion-signal-B-bP1sQ_.js","/assets/use-mobile-sheet-gestures-BbZ46l2i.js","/assets/use-moderation-Bc_AvuMe.js","/assets/use-object-layer-rTnrJLS5.js","/assets/use-presence-updater-Dp_g2KaX.js","/assets/use-reveal-ZdKR85j7.js","/assets/use-revision-history-OH1B8ODO.js","/assets/use-send-to-chat-wQl8E8op.js","/assets/use-thumbnail-auto-capture-Bhfg8HQM.js","/assets/use-view-analytics-C4i4Zsac.js","/assets/use-workspace-members-ovq6BNAs.js","/assets/use-workspace-nav-items-CI7udpV-.js","/assets/vendor-app-vJc1L_Bm.js","/assets/vendor-jszip-B_SsCOLU.js","/assets/vendor-react-mWsu5q5y.js","/assets/vendor-ui-D806jEOD.js","/assets/vendor-ui-history-CaHZTZGo.js","/assets/vendor-yorkie-CkHtY1vb.js","/assets/vennDiagram-4TSXK5OY-rCqIhDNE.js","/assets/views-trend-chart-BUKNob5q.js","/assets/wardleyDiagram-VM6X3IG4-COiqH_1D.js","/assets/wb-button-DH0IEIjN.js","/assets/webhook-copy-Ch0wcBbY.js","/assets/webhook-detail-page-B7--Bb3-.js","/assets/webhooks-section-2JnZAf8y.js","/assets/workspace-analytics-DuK6r1By.js","/assets/workspace-documents-eIUVPOWo.js","/assets/workspace-home-C8nnvaui.js","/assets/workspace-settings-RBXQETle.js","/assets/workspace-templates-Cl1j20_U.js","/assets/xlsx-drawing-parser-Dn78p7n2.js","/assets/xychartDiagram-S5SC5T6Z-B5KvpO3y.js","/assets/yield-DDb_6rvr.js","/assets/yorkie-array-remove-BcOK7HH_.js","/assets/yorkie-board-store-v7yWdK6s.js","/assets/yorkie-doc-store-DhQFx87Y.js","/assets/yorkie-plain-D4me6jb2.js","/assets/yorkie-slides-store-DDcyZaez.js","/assets/zoom-anchor-B75LNUsp.js","/assets/zoom-control-0UWkdCRe.js","/assets/zoom-labels-ZlXdyMSX.js","/assets/zoom-persistence-5p0VLRjb.js","/assets/zoom-toast-D1Qam7P1.js"]};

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
