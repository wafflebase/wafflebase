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
const MANIFEST = {"version":"7d7adcf548879712","base":"/","precache":["/assets/PrivateRoute-CsXK2ocM.js","/assets/analytics-BLn9gz7p.js","/assets/chat-cache-BjJW4VQZ.js","/assets/chat-qv3WOOud.js","/assets/index-DFG4fp3G.css","/assets/index-DjaZvPlL.js","/assets/page-title-DYApA8zF.js","/assets/use-account-settings-YN3ZgQLi.js","/assets/use-chat-badge-0mRdOR7Z.js","/assets/use-chat-stream-CYzADLvR.js","/assets/use-view-analytics-CG_wSC59.js","/assets/vendor-app-Dra3AuvI.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-3bkSpd7P.js","/assets/vendor-yorkie-CScUgnkS.js"],"assets":["/assets/AuthorAvatar-C0KS7TAW.js","/assets/CommentSidePanel-Bt2ySdvg.js","/assets/CommentThreadCard-1Oz44uEb.js","/assets/IconArrowDown-DwSzvHJg.js","/assets/IconArrowUp-DIQeYRIg.js","/assets/IconBorderAll-C0kQLae_.js","/assets/IconBrush-CvVKAPUF.js","/assets/IconCalendar-DvYEHRgs.js","/assets/IconChevronDown-9JnrkC8I.js","/assets/IconChevronRight-D2F9B1Yo.js","/assets/IconChevronUp-BGYrlxXz.js","/assets/IconCopy-Btlevuwr.js","/assets/IconCut-Dtto9y1v.js","/assets/IconDots-BWCJd-kl.js","/assets/IconDotsVertical-sJTredUI.js","/assets/IconDownload-BJ0_ZB_P.js","/assets/IconExternalLink-Braitajc.js","/assets/IconEye-BzB3muiu.js","/assets/IconEyeOff-bT9ZCVee.js","/assets/IconHash-CBwIl_pp.js","/assets/IconLink-KI5VmIyz.js","/assets/IconList-BDJ573v2.js","/assets/IconListCheck-DdNYrcor.js","/assets/IconLock-B_tQ6I-o.js","/assets/IconMessagePlus-X2Xm_noF.js","/assets/IconPalette-DOOFNj1c.js","/assets/IconPencil-CLaMwior.js","/assets/IconPlayerPlay-D_rrRNkf.js","/assets/IconPlus-DooeXIy-.js","/assets/IconRowInsertTop-BmyQ5lFm.js","/assets/IconStrikethrough-Nku-oX7C.js","/assets/IconTable-Cilv19Bf.js","/assets/IconTrash-Dkx1azRk.js","/assets/IconUser-CJcGcLdO.js","/assets/IconUsers-l_l4F_XX.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-6RIbNNtP.js","/assets/PrivateRoute-CsXK2ocM.js","/assets/abnfDiagram-VCTEODGH--gDuTGWG.js","/assets/alert-dialog-Dz-6dteU.js","/assets/analytics-BLn9gz7p.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-B2NK-5yS.js","/assets/arc-DwrLx5se.js","/assets/architectureDiagram-5GKGNRK7-DwuH_qbi.js","/assets/avatar-BDPixTj5.js","/assets/avatar-stack-CxeyzJ3v.js","/assets/badge-taElSUzJ.js","/assets/band-fKh28Czc.js","/assets/band-numerics-BWFFAiDZ.js","/assets/bar-chart-renderer-DOZ1fJ_A.js","/assets/blockDiagram-I7D4REHJ-BLd0AXaC.js","/assets/board-detail-_paTjn2O.js","/assets/board-document-mq8iZOxJ.js","/assets/board-export-CYAy_l_z.js","/assets/board-follow-bridge-DhlxbHHa.js","/assets/board-view-CiVyJuaX.js","/assets/brand-ground-C74NtiIS.js","/assets/brand-notice-DuJ0CeW7.js","/assets/c4Diagram-7LVT6UL2-DLlTlLVs.js","/assets/channel-DYY06yrT.js","/assets/chart-BTEYcnN3.js","/assets/chart-editor-panel-Dw1DhtuT.js","/assets/chart-object-layer-Cggq5qTj.js","/assets/chat-anchor-nTu1EmUa.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-BjJW4VQZ.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-B0c-aLbH.js","/assets/chat-panel-BAdKQcx-.js","/assets/chat-panel-context-DXqDLTkT.js","/assets/chat-panel-slot-BkTtzRH1.js","/assets/chat-qv3WOOud.js","/assets/checkbox-HI-lopDq.js","/assets/chunk-2Q5K7J3B-AiW6umZD.js","/assets/chunk-5VM5RSS4-BuqodcDI.js","/assets/chunk-F27PBJKO-DEA-XioL.js","/assets/chunk-IMKFNOWR-p0x_7ClW.js","/assets/chunk-JWPE2WC7-C4dUaESO.js","/assets/chunk-POPQ4Y6H-E_4PFNnu.js","/assets/chunk-SVP7TREG-BAqrpnFu.js","/assets/chunk-TICWLB2K-DKxBf_U9.js","/assets/chunk-XXDRQBXY-D-vVAFYd.js","/assets/classDiagram-ZZMXUADV-B5lxdPp7.js","/assets/classDiagram-v2-VYDZK3BY-DI5aHjEN.js","/assets/code-language-packs-__WS_j3P.js","/assets/color-swatch-button-CUbAIpGX.js","/assets/conditional-format-panel-BRFPBPp_.js","/assets/context-menu-BPcolk8u.js","/assets/copy-demo-page-DQXKLZiE.js","/assets/cose-bilkent-JH36ORCC-B8TH2m4a.js","/assets/cynefin-OW5HDTMX-DLZXaIj6.js","/assets/cynefinDiagram-5FMLGOSQ-D4wVAuAi.js","/assets/cytoscape.esm-BkiEEj3W.js","/assets/dagre-GXQ25YYZ-Dxvhcwoj.js","/assets/data-validation-panel-Clt4-J52.js","/assets/datasource-dialog-B03uKj0E.js","/assets/datasource-selector-CEim1hPC.js","/assets/datasource-view-DVnaQD49.js","/assets/datasources-BCChFeeg.js","/assets/date-cell-enb4_Fo_.js","/assets/date-format-preference-XnDQXZGn.js","/assets/default-light-DSavBAML.js","/assets/defaultLocale-B5s4GzU9.js","/assets/diagram-S7CK7UJ4-C5t4bP0J.js","/assets/diagram-UQ7AKVKN-CWoL2nzs.js","/assets/diagram-VSXAHHWV-DShDqDJ3.js","/assets/diagram-VX7I27RA-4uj13Ckv.js","/assets/diagram-Z3DM3KII-DcvpjrRJ.js","/assets/docs-detail-DR3YlnqV.js","/assets/docs-formatting-toolbar-kox0S6xc.js","/assets/document-analytics-BYzLjbG8.js","/assets/document-detail-DhF_qmeb.js","/assets/document-link-CkKEMbA-.js","/assets/document-list-CiLmgAnc.js","/assets/document-list-utils-D5g3i9af.js","/assets/document-type-meta-DEHay4ig.js","/assets/documents-scvs5W0v.js","/assets/docx-actions-DZAKOwNk.js","/assets/download-file-DjWEQqfT.js","/assets/dropdown-menu-CejgL65A.js","/assets/ebnfDiagram-PWID7BFC-C5ruQwKK.js","/assets/emoji-picker-BDBmT8V0.js","/assets/en_US-BFixbRZa.js","/assets/en_US-Cu_VOD08.js","/assets/erDiagram-RLTQ6QDP-kyvqkOEN.js","/assets/export-utils-BpS_uAHz.js","/assets/file-detail-wFcaNt7o.js","/assets/file-meta-TY3YIN1f.js","/assets/fit-to-content-DP_SzSJS.js","/assets/flowDiagram-HODETNUW-DGiTuXXo.js","/assets/folders-CsDtealL.js","/assets/font-catalog.full-B6RIu-W0.js","/assets/font-files.data-DYiLiEwh.js","/assets/font-size-picker-glzDlRKE.js","/assets/footer-DYTXPg-D.js","/assets/ganttDiagram-EL5Y4UJY-C-xRGqsQ.js","/assets/generic-file-view-Cg8I23wh.js","/assets/gitGraphDiagram-WWUBYQGX-D6JHb9tZ.js","/assets/group-channels-CpWrjh68.js","/assets/history-panel-Fz94Bj4a.js","/assets/image-cache-D1N9p-Fo.js","/assets/image-object-layer-B6vbJyR1.js","/assets/image-upload-fGj6yJHz.js","/assets/index-BWQVzKIH.js","/assets/index-DFG4fp3G.css","/assets/index-Db532SCO.js","/assets/index-DjaZvPlL.js","/assets/index-JN5u564I.js","/assets/index-paZFIklW.js","/assets/infoDiagram-27XIBGKW-DWpOHn4z.js","/assets/init-V93U5Ve0.js","/assets/input-CEsMawBF.js","/assets/invite-accept-BKuXiELF.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-D47Q3muT.js","/assets/ishikawaDiagram-5VMMS53U-D9L29Hp-.js","/assets/journeyDiagram-3NMN7TZE-DkUYz1LO.js","/assets/kanban-definition-UXKFOSKX-C8e9gQDN.js","/assets/katex-42pIM-D0.js","/assets/label-Ce0xGYV2.js","/assets/lakehouse-feature-DuLz5duP.js","/assets/last-section-BjJUWWJC.js","/assets/layout-Cdu_BDXF.js","/assets/layout-DwW3VKvx.js","/assets/linear-CDAfDCw8.js","/assets/list-empty-state-BTaV7jce.js","/assets/load-error-state-CCSrTBdT.js","/assets/marketing-page-CylcFIam.js","/assets/master-BIGu4LTP.js","/assets/memory-CtVJXCAN.js","/assets/mermaid.core-CtcEafI_.js","/assets/migrate-CvnQO0ux.js","/assets/mindmap-definition-YA3MSWOX-DVTVfn8d.js","/assets/mobile-slides-view-DQPo5w4l.js","/assets/moderation-BeH9bDPk.js","/assets/not-found-page-7Qi6rTQI.js","/assets/notes-detail-COxUJWIM.js","/assets/notes-editor-engine-BuCXfyL8.js","/assets/notes-toolbar-CNhD6XUM.js","/assets/notes-view-BSM-CQSU.js","/assets/ordinal-Co5VFUv_.js","/assets/page-BkCZa1kP.js","/assets/page-C4JDnhGx.js","/assets/page-CJT0IeX-.js","/assets/page-CxIp1SJS.js","/assets/page-DCX0p_NY.js","/assets/page-QrkDUC-p.js","/assets/page-title-DYApA8zF.js","/assets/pdf-BImlILaa.js","/assets/pdf-CVg6rHJZ.js","/assets/pdf-actions-DjHTLDaf.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-n23tJf9a.js","/assets/pieDiagram-E7YTZNPT-CNHl7T8w.js","/assets/pivot-editor-panel-DTngxGnr.js","/assets/platform-CEW9VAeJ.js","/assets/popover-Ct6tFZcx.js","/assets/pptx-actions-Bz884yfD.js","/assets/preview-surface-C4AqsDMT.js","/assets/profile-card-CH3MoN11.js","/assets/public-templates-DCDrCctu.js","/assets/purify.es-BEok1DAW.js","/assets/quadrantDiagram-AXDQQJYC-CEFaoBWm.js","/assets/radio-group-BEagCL-3.js","/assets/railroadDiagram-O6MQD6OU-UGd5ii0I.js","/assets/report-queue-DxVfYxg-.js","/assets/requirementDiagram-BXWQKSXE-Dg2AuWcN.js","/assets/revision-preview-BvQ0Iqoq.js","/assets/ruler-backdrop-HZH2mznH.js","/assets/sankeyDiagram-P5KCCOFB-WPjmZcmr.js","/assets/scroll-behavior-CfQP4dxo.js","/assets/section-Bucpvbf1.js","/assets/section-head-BtXGGz7g.js","/assets/select-B7Dlzwkb.js","/assets/send-to-chat-ClmNl8cd.js","/assets/send-to-chat-items-eemvpbCE.js","/assets/separator-AgaTjbT4.js","/assets/sequenceDiagram-WJ2MYXX4-DDs694fN.js","/assets/shape-B0WelsH-.js","/assets/share-links-DurObsC9.js","/assets/shared-document-BP9FP4r_.js","/assets/sheet-core-DF03arLd.js","/assets/sheet-formula-eval-JJR2x5uW.js","/assets/sheet-formula-parser-Dk8EVV5D.js","/assets/sheet-import-actions-CkSPQocz.js","/assets/sheet-view-DXr-IGF3.js","/assets/shortcuts-help-dialog-BAfelnmk.js","/assets/side-panel-layout-DCsyeP9Z.js","/assets/site-header-DqW_j1YN.js","/assets/site-pages-CqWokXkq.js","/assets/sizeCapture-INFHLROL-BQUKl1DV.js","/assets/skeleton-L0vpD81W.js","/assets/slider-8CrKz8zQ.js","/assets/slides-detail-DradtBKO.js","/assets/slides-editor-engine-tNjJU06j.js","/assets/slides-image-input-Dr-ZVNhg.js","/assets/slides-view-DiW-er65.js","/assets/slides-view-memory-Dw6GG2d6.js","/assets/stateDiagram-D77RDMKH-gZWBHZfN.js","/assets/stateDiagram-v2-MP3YSRHH-CNxH7SzO.js","/assets/string-Soed2ezU.js","/assets/swimlanes-42K2YHIH-FZ-thKQP.js","/assets/swimlanesDiagram-VR7AAH4N-D5lRPlw6.js","/assets/switch-Cl4UdLrf.js","/assets/table-GHv2aloj.js","/assets/table-grid-picker-Ccsv-JZu.js","/assets/tabs-cJf-epKW.js","/assets/template-category-items-BwB3YLuZ.js","/assets/template-gallery-dyWaSijR.js","/assets/template-landing-B8cjIS8M.js","/assets/template-review-queue-D-eJtlF1.js","/assets/templates-9llnKiVZ.js","/assets/text-edit-section-lrNhxbpD.js","/assets/textarea-CEKNLNL4.js","/assets/theme-panel-Dq3SItBc.js","/assets/thread-view-CpNbYeIT.js","/assets/time-KG7V5VmM.js","/assets/timeline-definition-24CTP7MA-C2UezgXa.js","/assets/toggle-e7yJ14ah.js","/assets/toolbar-Bqg8OAoe.js","/assets/trash-page-Zve2LkIZ.js","/assets/unread-dot-BakcT6bo.js","/assets/upload-kind-CfK-_SSA.js","/assets/upload-queue-B1UdbUg2.js","/assets/use-account-settings-YN3ZgQLi.js","/assets/use-chat-CgvCwRhD.js","/assets/use-chat-badge-0mRdOR7Z.js","/assets/use-chat-stream-CYzADLvR.js","/assets/use-coarse-pointer-tlwHvDRJ.js","/assets/use-discussion-signal-T5UpxXDN.js","/assets/use-mobile-sheet-gestures-DWEQc_4s.js","/assets/use-moderation-DNLRW-DX.js","/assets/use-object-layer-DnSsdWNH.js","/assets/use-presence-updater-DC42QwK3.js","/assets/use-reveal-D3a3Ugqw.js","/assets/use-revision-history-N4JVBB_Z.js","/assets/use-send-to-chat-DUyzoki1.js","/assets/use-view-analytics-CG_wSC59.js","/assets/use-workspace-bots-CofY0tcK.js","/assets/use-workspace-members-DoeXUSDI.js","/assets/use-workspace-nav-items-BypN0oH7.js","/assets/vendor-app-Dra3AuvI.js","/assets/vendor-react-D5MCN-mB.js","/assets/vendor-ui-3bkSpd7P.js","/assets/vendor-ui-history-ku6b8Gov.js","/assets/vendor-yorkie-CScUgnkS.js","/assets/vennDiagram-4TSXK5OY-Bio_9uf5.js","/assets/views-trend-chart-DU-Op5bS.js","/assets/wardleyDiagram-VM6X3IG4-D_LY5WX2.js","/assets/wb-button-BnQY3WFN.js","/assets/webhook-copy-EwRO-X7f.js","/assets/webhook-detail-page-Bl9AtHho.js","/assets/webhooks-section-BPlnoQdT.js","/assets/workspace-analytics-De1iStPX.js","/assets/workspace-documents-Cdk_CLuO.js","/assets/workspace-home-BLoZho1R.js","/assets/workspace-settings-8pu6btto.js","/assets/workspace-templates-D0o2yYC3.js","/assets/xychartDiagram-S5SC5T6Z-CyeD7tXU.js","/assets/yield-Ck8uOiDY.js","/assets/yorkie-array-remove-o0U7_ddY.js","/assets/yorkie-board-store-CXDzDnMy.js","/assets/yorkie-doc-store-Cqjzg8I5.js","/assets/yorkie-plain-CcLb0xGe.js","/assets/yorkie-slides-store-BP2BCiiU.js","/assets/zoom-controller-CRq5xU1B.js"]};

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
