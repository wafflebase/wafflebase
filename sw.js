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
const MANIFEST = {"version":"6ab4723eba823dc2","base":"/","precache":["/assets/PrivateRoute-BZnK2_o6.js","/assets/analytics-DXvbeccy.js","/assets/chat-B1EiSPeW.js","/assets/chat-cache-B1q66Qko.js","/assets/index-B1J1ghZm.js","/assets/index-CfZ0oTJa.css","/assets/page-title-CcGH9qw5.js","/assets/use-account-settings-BWWdL7ty.js","/assets/use-chat-badge-ChMebOyh.js","/assets/use-chat-stream-CUwdoE60.js","/assets/use-view-analytics-CDeSqFj8.js","/assets/vendor-app-BaOByUEA.js","/assets/vendor-react-GaLzYVi8.js","/assets/vendor-ui-Diy6nAFb.js","/assets/vendor-yorkie-DXBgiOcT.js"],"assets":["/assets/AuthorAvatar-Df3yNy6W.js","/assets/CommentSidePanel-BrL2cCzn.js","/assets/CommentThreadCard-BkYVcGji.js","/assets/IconArrowDown-CZ2Aq09-.js","/assets/IconArrowUp-Ctd6_1r4.js","/assets/IconBorderAll-DRJY1h7Q.js","/assets/IconBrush-5rlpG3hi.js","/assets/IconCalendar-CDneDYm-.js","/assets/IconChevronRight-J3TUTT0g.js","/assets/IconChevronUp-C7HL8qQ_.js","/assets/IconCopy-DsKdur5K.js","/assets/IconCut-CSrE3S3M.js","/assets/IconDots-C1zk0iS-.js","/assets/IconDotsVertical-D71uS_fT.js","/assets/IconDownload-BhWpANoS.js","/assets/IconExternalLink-DAh0z329.js","/assets/IconEye--4B_IZ10.js","/assets/IconEyeOff-Vf3_oB7H.js","/assets/IconHash-HrSvVeX1.js","/assets/IconLink-CogvhNiw.js","/assets/IconList-DPC2MTHo.js","/assets/IconListCheck-B0JYdbX1.js","/assets/IconLock-D5t18-qa.js","/assets/IconMessagePlus-tK2IqzRJ.js","/assets/IconPalette-CzPh5lXc.js","/assets/IconPencil-BVEf5KI8.js","/assets/IconPlayerPlay-DVD1YY7o.js","/assets/IconPlus-CyTzDBlI.js","/assets/IconRowInsertTop-BrKfGNtf.js","/assets/IconStrikethrough-CFr00aCM.js","/assets/IconTable-CgQ1Hx7f.js","/assets/IconTrash-B5l49Dct.js","/assets/IconUser-nrvtqGYO.js","/assets/IconUsers-B9Q7RXNw.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-tIrmAq3o.js","/assets/PrivateRoute-BZnK2_o6.js","/assets/abnfDiagram-VCTEODGH-BFoWv-NY.js","/assets/alert-dialog-CYAlUiTY.js","/assets/analytics-DXvbeccy.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-K9CB6BpV.js","/assets/arc-zGmoEgRG.js","/assets/architectureDiagram-5GKGNRK7-CuAviSoz.js","/assets/avatar-Dga0s5s1.js","/assets/avatar-stack-DbDGvruh.js","/assets/badge--bTkuvSb.js","/assets/band-VZsad5DZ.js","/assets/band-numerics-4ds1ryVg.js","/assets/bar-chart-renderer-FhVHZWhD.js","/assets/blockDiagram-I7D4REHJ-CwEE1YHK.js","/assets/board-detail-Bew1tPQu.js","/assets/board-document-CUTeNtws.js","/assets/board-export-CFCQO428.js","/assets/board-follow-bridge-BKjI3neD.js","/assets/board-view-CTODqjFX.js","/assets/brand-ground-Bo-FTr41.js","/assets/brand-notice-bXxv9XIk.js","/assets/c4Diagram-7LVT6UL2-C_Vfr0-K.js","/assets/channel-4YeP5bA-.js","/assets/chart-DezulCV4.js","/assets/chart-editor-panel-CEFY4yR_.js","/assets/chart-object-layer-Skmu4abn.js","/assets/chat-B1EiSPeW.js","/assets/chat-anchor-BkoCcYpQ.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-B1q66Qko.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-PHsNipP3.js","/assets/chat-panel-DuLV6LoN.js","/assets/chat-panel-context-RHVAn6_Y.js","/assets/chat-panel-slot-CHahqoVp.js","/assets/checkbox-ddb4RJOl.js","/assets/chunk-2Q5K7J3B-Dpn5FMso.js","/assets/chunk-5VM5RSS4-BGMEd6IP.js","/assets/chunk-F27PBJKO-D1ViNhP7.js","/assets/chunk-IMKFNOWR-CJQrZA5a.js","/assets/chunk-JWPE2WC7-MO9u9SZ3.js","/assets/chunk-POPQ4Y6H-G1NPDwwE.js","/assets/chunk-SVP7TREG-Clw-5Fky.js","/assets/chunk-TICWLB2K-DmWQrKVx.js","/assets/chunk-XXDRQBXY-Ccs4dh56.js","/assets/classDiagram-ZZMXUADV-C_00-4kU.js","/assets/classDiagram-v2-VYDZK3BY-yVxv0tUf.js","/assets/code-language-packs-Ba2sYjIr.js","/assets/color-swatch-button-Dlv8SCOu.js","/assets/conditional-format-panel-C_2BjC4r.js","/assets/context-menu-CVoLLxm5.js","/assets/copy-demo-page-CIS2uq8F.js","/assets/cose-bilkent-JH36ORCC-xwqTxNFG.js","/assets/custom-emoji-dialog-B0qtnNz6.js","/assets/cynefin-OW5HDTMX-B0dt7DWW.js","/assets/cynefinDiagram-5FMLGOSQ-8DrX8Elf.js","/assets/cytoscape.esm-BaAkSJPx.js","/assets/dagre-GXQ25YYZ-bfyjGLwD.js","/assets/data-validation-panel-CIypyfus.js","/assets/datasource-dialog-CjfGtXdA.js","/assets/datasource-selector-CjEi9RoE.js","/assets/datasource-view-B8hUPROE.js","/assets/datasources-CjW3dXnI.js","/assets/date-cell-B1Rt14V9.js","/assets/date-format-preference-CG-Sb_Mv.js","/assets/default-light-C2Npyk5F.js","/assets/defaultLocale-D2ZaBeq4.js","/assets/diagram-S7CK7UJ4-B9Kn7dhN.js","/assets/diagram-UQ7AKVKN-BiQGzb-8.js","/assets/diagram-VSXAHHWV-CPDtTc1U.js","/assets/diagram-VX7I27RA-Dt631dpi.js","/assets/diagram-Z3DM3KII-C-OY-3cI.js","/assets/docs-detail-lKHFFXwO.js","/assets/docs-formatting-toolbar-BPZcx_N-.js","/assets/document-analytics-DLeFvErH.js","/assets/document-detail-EBW_q0HP.js","/assets/document-link-OwBO_NN9.js","/assets/document-list-BJF2mDFV.js","/assets/document-list-utils-CJzYHHJQ.js","/assets/document-type-meta-ChsXVKZm.js","/assets/documents-CwSxQyos.js","/assets/docx-actions-BihdMEkL.js","/assets/dropdown-menu-CJoCt8SY.js","/assets/ebnfDiagram-PWID7BFC-DG_KEuq0.js","/assets/emoji-glyph-BvVxB3Yy.js","/assets/emoji-picker-DWlqc1Rn.js","/assets/en_US-BTXfnDzl.js","/assets/en_US-DhF6KLUv.js","/assets/erDiagram-RLTQ6QDP-hSg7nzWp.js","/assets/export-utils-DjH9_gx_.js","/assets/file-detail-BmgiGg5k.js","/assets/file-meta-C7GiGpQ5.js","/assets/fit-to-content-Dsm5goiQ.js","/assets/flowDiagram-HODETNUW-BIfL2Q09.js","/assets/folders-BcXthsZT.js","/assets/font-catalog.full-CxfEmtT3.js","/assets/font-files.data-DiVW66FJ.js","/assets/font-size-picker-DG2aRqUZ.js","/assets/footer-DvV5S6-n.js","/assets/ganttDiagram-EL5Y4UJY-4TAPtimM.js","/assets/generic-file-view-Dkt9bxN-.js","/assets/gitGraphDiagram-WWUBYQGX-BQpTwqcK.js","/assets/group-channels-DQsO6cx4.js","/assets/history-panel-Deq3OMFn.js","/assets/image-cache-DYUWEWGo.js","/assets/image-object-layer-CH5hwHib.js","/assets/image-upload-C2QgAMqd.js","/assets/index-B1J1ghZm.js","/assets/index-CUpD8ffh.js","/assets/index-CfZ0oTJa.css","/assets/index-CzQa-M_U.js","/assets/index-DvAG0MKF.js","/assets/index-UOA6uNry.js","/assets/infoDiagram-27XIBGKW-Dm7k5zsq.js","/assets/init-BeqTRKMz.js","/assets/input-CVICB6-7.js","/assets/invite-accept-tRec7461.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-9Hso_KJe.js","/assets/ishikawaDiagram-5VMMS53U-CB0coeIS.js","/assets/journeyDiagram-3NMN7TZE-B3mUoGRN.js","/assets/kanban-definition-UXKFOSKX-UKOAQ3Ej.js","/assets/katex-CNPtwoPq.js","/assets/label-WjToRGn2.js","/assets/lakehouse-feature-wdwmWWOc.js","/assets/last-section-C3dHho0V.js","/assets/layout-CuWi5ch_.js","/assets/layout-R4IEBziy.js","/assets/linear-C0AA5PIc.js","/assets/list-empty-state-Dlh3_WXs.js","/assets/load-error-state-DqRrg5xa.js","/assets/marketing-page-BhUvndHk.js","/assets/master-5O1-9ER7.js","/assets/memory-kBtv6qob.js","/assets/mermaid.core-3LRcM1Uw.js","/assets/migrate-CuYP0-Q6.js","/assets/mindmap-definition-YA3MSWOX-B9Tj5BlR.js","/assets/mobile-slides-view-DbmILfcr.js","/assets/moderation-DW37BejB.js","/assets/not-found-page-CCYxFAo_.js","/assets/notes-detail-BpIkFsoi.js","/assets/notes-editor-engine-UrYc1MrH.js","/assets/notes-toolbar-DK3i-jxy.js","/assets/notes-zoom-B3YkrS5z.js","/assets/ordinal-C1ea8omY.js","/assets/page-Ai59ivYu.js","/assets/page-CAMmNda7.js","/assets/page-CwkVsYSA.js","/assets/page-Da-V_2fp.js","/assets/page-DlkFZ8Ti.js","/assets/page-NA99Ff1g.js","/assets/page-title-CcGH9qw5.js","/assets/pdf-CJX3Xkud.js","/assets/pdf-actions-CAvejHui.js","/assets/pdf-nhQgEAzr.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-TL4_zhxI.js","/assets/pieDiagram-E7YTZNPT-BUKGMvz-.js","/assets/pivot-editor-panel-DLa3OQ27.js","/assets/platform-BJCB_ZVe.js","/assets/popover-DznNUM5i.js","/assets/pptx-actions-DmEJaCdK.js","/assets/preview-surface-qsp3wMZG.js","/assets/profile-card-BL6fffrk.js","/assets/public-templates-B9LUdYwN.js","/assets/purify.es-C13CnskL.js","/assets/quadrantDiagram-AXDQQJYC-BwYR7n8w.js","/assets/radio-group-t2UNKkCj.js","/assets/railroadDiagram-O6MQD6OU-C6P6Brji.js","/assets/report-D_iKRTAi.js","/assets/report-queue-C8LckhKE.js","/assets/requirementDiagram-BXWQKSXE-CtNPwxrE.js","/assets/revision-preview-C7cJMeWc.js","/assets/ruler-backdrop-BTwXsYI7.js","/assets/sankeyDiagram-P5KCCOFB-D-qHTabI.js","/assets/scroll-behavior-D98ZErAc.js","/assets/section-head-D_yfbGZ_.js","/assets/section-zERWPseM.js","/assets/select-CzfSnTX0.js","/assets/send-to-chat-CpbZBPBD.js","/assets/separator-DSwWYHV3.js","/assets/sequenceDiagram-WJ2MYXX4-BIKjKK0B.js","/assets/shape-ENMrlJp-.js","/assets/shape-object-layer-DE8dSo_8.js","/assets/share-links-BqAvwxFn.js","/assets/shared-document-CwHUjUd1.js","/assets/sheet-core-BcbWcSrg.js","/assets/sheet-formula-eval-CMtRkgmW.js","/assets/sheet-formula-parser-BqxAP79q.js","/assets/sheet-import-actions-BRKbWdSu.js","/assets/sheet-view-CQPs7McU.js","/assets/shortcuts-help-dialog-DqZxBocR.js","/assets/side-panel-layout-NAH2gYtq.js","/assets/site-header-CGOMxV0y.js","/assets/site-pages-D7taP65x.js","/assets/sizeCapture-INFHLROL-BQZjCbs6.js","/assets/skeleton-f67A1o2I.js","/assets/slider-DpF26KVF.js","/assets/slides-detail-DoN17Rr-.js","/assets/slides-editor-engine-MMKOReSh.js","/assets/slides-fit-chip-DME4nRIF.js","/assets/slides-image-input-DAjqIKte.js","/assets/slides-view-kNOkw8vk.js","/assets/slides-view-memory-uGlF8MIO.js","/assets/stateDiagram-D77RDMKH-CIsV6L59.js","/assets/stateDiagram-v2-MP3YSRHH-AeFXVIk3.js","/assets/string-f1RrM1uA.js","/assets/swimlanes-42K2YHIH-Cp8YWoET.js","/assets/swimlanesDiagram-VR7AAH4N-BvI2yHLa.js","/assets/switch-KtEWCb8z.js","/assets/table-grid-picker-N_zC1LJj.js","/assets/table-nMvS1ZQC.js","/assets/tabs-CGaqZ8TM.js","/assets/template-category-items-BzrovBrY.js","/assets/template-gallery-iDE5QS94.js","/assets/template-landing-cIWgoHac.js","/assets/template-review-queue-Bqx1zQwL.js","/assets/templates-DvZOjiYc.js","/assets/text-edit-section-C67TA74c.js","/assets/textarea-Dn0yHmDv.js","/assets/theme-panel-DXvoJYm_.js","/assets/thread-view-CxRqL_Oj.js","/assets/time-CS9wAMI6.js","/assets/timeline-definition-24CTP7MA-C4z2LXWc.js","/assets/toggle-LdIB6LGm.js","/assets/toolbar-C3zbzPsP.js","/assets/trash-page-BhbeLoe3.js","/assets/unread-dot-CerBBor_.js","/assets/upload-kind-D-kiDBSP.js","/assets/upload-panel-BekHTfen.js","/assets/upload-queue-OrvgKAuy.js","/assets/use-account-settings-BWWdL7ty.js","/assets/use-chat-DaIIzGDi.js","/assets/use-chat-badge-ChMebOyh.js","/assets/use-chat-stream-CUwdoE60.js","/assets/use-coarse-pointer-CTCTxZtw.js","/assets/use-discussion-signal-B8pIKiEs.js","/assets/use-mobile-sheet-gestures-KWGDMor8.js","/assets/use-moderation-BhcZaJF0.js","/assets/use-object-layer-D2RWvhSH.js","/assets/use-presence-updater-u5qAhsXQ.js","/assets/use-reveal-D3vN03Fc.js","/assets/use-revision-history-DL0pLsZc.js","/assets/use-send-to-chat-on2du3sK.js","/assets/use-view-analytics-CDeSqFj8.js","/assets/use-workspace-members-sGv323py.js","/assets/use-workspace-nav-items-BNygYOAI.js","/assets/vendor-app-BaOByUEA.js","/assets/vendor-jszip-Cmt7fywq.js","/assets/vendor-react-GaLzYVi8.js","/assets/vendor-ui-Diy6nAFb.js","/assets/vendor-ui-history-Bz6a9kme.js","/assets/vendor-yorkie-DXBgiOcT.js","/assets/vennDiagram-4TSXK5OY-CO5wlvVj.js","/assets/views-trend-chart-Chf_HEff.js","/assets/wardleyDiagram-VM6X3IG4-BGQe6U-U.js","/assets/wb-button-BDznTsL8.js","/assets/webhook-copy-CGyQjJJI.js","/assets/webhook-detail-page-CdN4es7a.js","/assets/webhooks-section-CjCaReWU.js","/assets/workspace-analytics-DaR4fwg1.js","/assets/workspace-documents-DHL1yFh3.js","/assets/workspace-home-t9wHDsPB.js","/assets/workspace-settings-Ck5U4hFu.js","/assets/workspace-templates-DiynuN6L.js","/assets/xlsx-drawing-parser-DObIILZx.js","/assets/xychartDiagram-S5SC5T6Z-mZXqlCf4.js","/assets/yield-BLN__qHh.js","/assets/yorkie-array-remove-DsFwceUG.js","/assets/yorkie-board-store-DRhNoFdD.js","/assets/yorkie-doc-store-tr3cB2iq.js","/assets/yorkie-plain-CUb-UibY.js","/assets/yorkie-slides-store-Cm7DmDMb.js","/assets/zoom-anchor-Dp0byAqd.js","/assets/zoom-control-DYMnDM2z.js","/assets/zoom-labels-CGh0vm5T.js","/assets/zoom-persistence-DDCMyBUG.js","/assets/zoom-toast-BHS3ekna.js"]};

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
