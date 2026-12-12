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
const MANIFEST = {"version":"c045ba62384372c0","base":"/","precache":["/assets/PrivateRoute-D7z9_A8c.js","/assets/analytics-DzWgMqOk.js","/assets/chat-BCU4WzMX.js","/assets/chat-cache-B1q66Qko.js","/assets/index-BrZ-KnyA.js","/assets/index-fLuyftOq.css","/assets/page-title-CcGH9qw5.js","/assets/use-account-settings-ExRhbbpR.js","/assets/use-chat-badge-Ckqiw6d-.js","/assets/use-chat-stream-6fKNcK1p.js","/assets/use-view-analytics-BVV_oXIP.js","/assets/vendor-app-BYjuVHfd.js","/assets/vendor-react-GaLzYVi8.js","/assets/vendor-ui-Diy6nAFb.js","/assets/vendor-yorkie-DXBgiOcT.js"],"assets":["/assets/AuthorAvatar-_GQukvMd.js","/assets/CommentSidePanel-z5y5cr9w.js","/assets/CommentThreadCard-D_xjVQhv.js","/assets/IconArrowDown-BDAcKHQa.js","/assets/IconArrowUp-CYhcs1BN.js","/assets/IconBorderAll-n5AVNUU7.js","/assets/IconBrush-BRcIxNYV.js","/assets/IconCalendar-CMbZqag6.js","/assets/IconChevronRight-CMtMMaTH.js","/assets/IconChevronUp-D7F3Z1IA.js","/assets/IconCopy-CQWyzPLJ.js","/assets/IconCut-CvdrhrIP.js","/assets/IconDots-PRPA1f-A.js","/assets/IconDotsVertical--sOaBI-Y.js","/assets/IconDownload-Bo7awoeu.js","/assets/IconExternalLink-BwDvkn4c.js","/assets/IconEye-BP9SyH3u.js","/assets/IconEyeOff-gd7pQEXS.js","/assets/IconHash-breDwKt6.js","/assets/IconLink-D9ebKsfs.js","/assets/IconList-DsQ17iPH.js","/assets/IconListCheck-joH0cGdO.js","/assets/IconLock-DkWuHykO.js","/assets/IconMessagePlus-qwhk6wcW.js","/assets/IconPalette-ffnMFNtp.js","/assets/IconPencil-PoKWp5AY.js","/assets/IconPlayerPlay-C3euyE8P.js","/assets/IconPlus-KOKglVq1.js","/assets/IconRowInsertTop-gxkpFZs4.js","/assets/IconStrikethrough-DZ4nfwXI.js","/assets/IconTable-B_nrXuZj.js","/assets/IconTrash-DwkmQrPS.js","/assets/IconUser-DIf9Hd1O.js","/assets/IconUsers-DsSozs4K.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-D9PjLYkk.js","/assets/PrivateRoute-D7z9_A8c.js","/assets/abnfDiagram-VCTEODGH-DVFR4HZ8.js","/assets/alert-dialog-BLNcjmLV.js","/assets/analytics-DzWgMqOk.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-D6C_XS28.js","/assets/arc-zGmoEgRG.js","/assets/architectureDiagram-5GKGNRK7-BNsSaU0H.js","/assets/avatar-DJUUD79r.js","/assets/avatar-stack-hqjN-vUK.js","/assets/badge-CXCZQ_X8.js","/assets/band-VZsad5DZ.js","/assets/band-numerics-BtajFn3P.js","/assets/bar-chart-renderer-7khAqM6h.js","/assets/blockDiagram-I7D4REHJ-DqEqVzEi.js","/assets/board-detail-Cq1xnhDv.js","/assets/board-document-CUTeNtws.js","/assets/board-export-84n_n37u.js","/assets/board-follow-bridge-BKjI3neD.js","/assets/board-view-BhNEm3Kv.js","/assets/brand-ground-BPOSeWMo.js","/assets/brand-notice-bXxv9XIk.js","/assets/c4Diagram-7LVT6UL2-t4U6KcRe.js","/assets/channel-Bwb6e-5T.js","/assets/chart-editor-panel-NLxUxTmN.js","/assets/chart-object-layer-BInJpdYV.js","/assets/chart-w6exRqRs.js","/assets/chat-BCU4WzMX.js","/assets/chat-anchor-f-QKFvmq.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-B1q66Qko.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-wlldrBO7.js","/assets/chat-panel-B3ds5TRf.js","/assets/chat-panel-context-3eL0R7kt.js","/assets/chat-panel-slot-BZtXLHED.js","/assets/checkbox-u_LVZ7fF.js","/assets/chunk-2Q5K7J3B-BwyCB5xx.js","/assets/chunk-5VM5RSS4-QFEa00Yg.js","/assets/chunk-F27PBJKO-ehTaJdSi.js","/assets/chunk-IMKFNOWR-7cRAFT2g.js","/assets/chunk-JWPE2WC7-Dk2-wDWw.js","/assets/chunk-POPQ4Y6H-qnujL9XJ.js","/assets/chunk-SVP7TREG-CqPYksjz.js","/assets/chunk-TICWLB2K-BE7-5MAW.js","/assets/chunk-XXDRQBXY-BCUBWHqU.js","/assets/classDiagram-ZZMXUADV-CQFgkIf7.js","/assets/classDiagram-v2-VYDZK3BY-CU9oUia6.js","/assets/code-language-packs-DoQZZ_5R.js","/assets/color-swatch-button-DHtWT8Mo.js","/assets/conditional-format-panel-CfPtDTB6.js","/assets/context-menu-C3AVr1DT.js","/assets/copy-demo-page-3r6XDzU1.js","/assets/cose-bilkent-JH36ORCC-H8ZhkTjO.js","/assets/custom-emoji-dialog-CrUmNB1k.js","/assets/cynefin-OW5HDTMX-CUw-c0Si.js","/assets/cynefinDiagram-5FMLGOSQ-BNW8ihzH.js","/assets/cytoscape.esm-BaAkSJPx.js","/assets/dagre-GXQ25YYZ--uyM5Uyo.js","/assets/data-validation-panel-DsbOWoHf.js","/assets/datasource-dialog-CHEQrsg2.js","/assets/datasource-selector-CAPAR8eX.js","/assets/datasource-view-CJ9-WTtx.js","/assets/datasources-CdApmEgO.js","/assets/date-cell-CakkJOGo.js","/assets/date-format-preference-CG-Sb_Mv.js","/assets/default-light-C2Npyk5F.js","/assets/defaultLocale-D2ZaBeq4.js","/assets/diagram-S7CK7UJ4-ExkAhsq4.js","/assets/diagram-UQ7AKVKN-Bs39UgOJ.js","/assets/diagram-VSXAHHWV-RpSzQiEi.js","/assets/diagram-VX7I27RA-lVPeG_gk.js","/assets/diagram-Z3DM3KII-CbkvrUjU.js","/assets/docs-detail-77Yc0U2E.js","/assets/docs-formatting-toolbar-BDtPaGgo.js","/assets/document-analytics-CXsAIKXY.js","/assets/document-detail-30WR0cpz.js","/assets/document-link-DgYd0mPW.js","/assets/document-list-CN6jD8MQ.js","/assets/document-list-utils-C4p4K-50.js","/assets/document-type-meta-DPuExWE_.js","/assets/documents-CjtrHMo3.js","/assets/docx-actions-BK697Xx2.js","/assets/dropdown-menu-C5tnhsQV.js","/assets/ebnfDiagram-PWID7BFC-B0rKmOIL.js","/assets/emoji-glyph-jQ9ol5T9.js","/assets/emoji-picker-9isnlFXv.js","/assets/en_US-BTXfnDzl.js","/assets/en_US-DhF6KLUv.js","/assets/erDiagram-RLTQ6QDP-C1erldkA.js","/assets/export-utils-wKA7kYep.js","/assets/file-detail-BRnX8NCF.js","/assets/file-meta-Bo3LSTah.js","/assets/fit-to-content-Da9o-0pM.js","/assets/flowDiagram-HODETNUW-Cha5N8U-.js","/assets/folders-CrRVcuPZ.js","/assets/font-catalog.full-CxfEmtT3.js","/assets/font-files.data-DiVW66FJ.js","/assets/font-size-picker-B_AyXOKp.js","/assets/footer-_BSnO2x8.js","/assets/ganttDiagram-EL5Y4UJY-COwaUWMU.js","/assets/generic-file-view-B2YBzRGN.js","/assets/gitGraphDiagram-WWUBYQGX-YAph4q5h.js","/assets/group-channels-DQsO6cx4.js","/assets/history-panel-BEOofMJe.js","/assets/image-cache-Bl1nqgnX.js","/assets/image-object-layer-CzByZRjR.js","/assets/image-upload-DKrEhziw.js","/assets/index-0WXgsIVP.js","/assets/index-B-ycNPF4.js","/assets/index-BrZ-KnyA.js","/assets/index-De9dpPCA.js","/assets/index-Pk2TDgMx.js","/assets/index-fLuyftOq.css","/assets/infoDiagram-27XIBGKW-PQhFvnar.js","/assets/init-BeqTRKMz.js","/assets/input-DcKcY0OO.js","/assets/invite-accept-DUnl27B9.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-7cw7lVeA.js","/assets/ishikawaDiagram-5VMMS53U-CnT8SalE.js","/assets/journeyDiagram-3NMN7TZE-ClsNL4rq.js","/assets/kanban-definition-UXKFOSKX-83HdlJCy.js","/assets/katex-CNPtwoPq.js","/assets/label-DdQQWf7B.js","/assets/lakehouse-feature-C5tkpegZ.js","/assets/last-section-C3dHho0V.js","/assets/layout-7nyDzpn-.js","/assets/layout-D1ng9Xvs.js","/assets/linear-C0AA5PIc.js","/assets/list-empty-state-xvle4rMy.js","/assets/load-error-state-BoOMAlFQ.js","/assets/marketing-page-CXgk2zI1.js","/assets/master-5O1-9ER7.js","/assets/memory-DuTocKHH.js","/assets/mermaid.core-CwxyyzRB.js","/assets/migrate-1BcTEGik.js","/assets/mindmap-definition-YA3MSWOX-Bls_zkvD.js","/assets/mobile-slides-view-B0cTnrlm.js","/assets/moderation-DNdWXxdb.js","/assets/not-found-page-CqgqItzn.js","/assets/notes-detail-BqjA6_cz.js","/assets/notes-editor-engine-DMCNbpy7.js","/assets/notes-toolbar-C7OPq6hQ.js","/assets/notes-zoom-Cn99XnXX.js","/assets/ordinal-C1ea8omY.js","/assets/page-CHrrbzIC.js","/assets/page-CSc504U_.js","/assets/page-CqREvIWP.js","/assets/page-CtOvmiV7.js","/assets/page-Duvw4uSi.js","/assets/page-YSeIIcHv.js","/assets/page-title-CcGH9qw5.js","/assets/pdf-ByCEFn_8.js","/assets/pdf-actions-Cx2TomUc.js","/assets/pdf-nhQgEAzr.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-qQh220JW.js","/assets/pieDiagram-E7YTZNPT-DJohiZwN.js","/assets/pivot-editor-panel-CLjQtQ5r.js","/assets/platform-BJCB_ZVe.js","/assets/popover-C9-4f32G.js","/assets/pptx-actions-jXPUr5Cl.js","/assets/preview-surface-vHPC7zuU.js","/assets/profile-card-DI8tgcda.js","/assets/public-templates-B8nX3oE0.js","/assets/purify.es-C13CnskL.js","/assets/quadrantDiagram-AXDQQJYC-C3ntAvXn.js","/assets/radio-group-C4XFmIMM.js","/assets/railroadDiagram-O6MQD6OU-BE08LQRK.js","/assets/report-NBfmeLCg.js","/assets/report-queue-NMu50lYx.js","/assets/requirementDiagram-BXWQKSXE-UCesb_2T.js","/assets/revision-preview-L-jPF4lN.js","/assets/ruler-backdrop-DdcY3b_y.js","/assets/sankeyDiagram-P5KCCOFB-8YuJXxaR.js","/assets/scroll-behavior-D98ZErAc.js","/assets/section-BOQ9RIlW.js","/assets/section-head-COZ2v2tl.js","/assets/select-D3c6ddTs.js","/assets/send-to-chat-CQJ4fKSf.js","/assets/separator-ChzEHTo8.js","/assets/sequenceDiagram-WJ2MYXX4-DzjGvrDd.js","/assets/shape-lRiceZgr.js","/assets/shape-object-layer-TNRzcg7X.js","/assets/share-links-DfvX_QVP.js","/assets/shared-document-DCln34_P.js","/assets/sheet-core-DexFulsv.js","/assets/sheet-formula-eval-C0tXO3mv.js","/assets/sheet-formula-parser-BqxAP79q.js","/assets/sheet-import-actions-CT9gdcik.js","/assets/sheet-view-C7TUd7rl.js","/assets/shortcuts-help-dialog-Bvs_ijyg.js","/assets/side-panel-layout-Dx5Kv0ei.js","/assets/site-header-BX0wckfW.js","/assets/site-pages-D7taP65x.js","/assets/sizeCapture-INFHLROL-B9kJX8Re.js","/assets/skeleton-CGZUTnZs.js","/assets/slider-BjFhG0Uj.js","/assets/slides-detail-7xRiOoQL.js","/assets/slides-editor-engine-4Ru7nswc.js","/assets/slides-fit-chip-BPdy1bKU.js","/assets/slides-image-input-m1F-AfKv.js","/assets/slides-view-Ch1xk-qb.js","/assets/slides-view-memory-DSV6cLiS.js","/assets/stateDiagram-D77RDMKH-B2IYcW_o.js","/assets/stateDiagram-v2-MP3YSRHH-lDOfpZlE.js","/assets/string-f1RrM1uA.js","/assets/swimlanes-42K2YHIH-ND25oF0T.js","/assets/swimlanesDiagram-VR7AAH4N-Dk-N47Ue.js","/assets/switch-CuDfQCgJ.js","/assets/table-CmVlAhkM.js","/assets/table-grid-picker-N_zC1LJj.js","/assets/tabs-C_AoX1MG.js","/assets/template-category-items-DE2vXHav.js","/assets/template-gallery-Cva-5zni.js","/assets/template-landing-BEAZOlyP.js","/assets/template-review-queue-VDylo71N.js","/assets/templates-x3amfmwr.js","/assets/text-edit-section-NR58OIfO.js","/assets/textarea-Cr9GLVcj.js","/assets/theme-panel-Bc2Rboyw.js","/assets/thread-view-04nXNJNf.js","/assets/time-CS9wAMI6.js","/assets/timeline-definition-24CTP7MA-9xOALSTQ.js","/assets/toggle-C8VAzhVW.js","/assets/toolbar-BW1WB90C.js","/assets/trash-page-bm8ALboa.js","/assets/unread-dot-lLGXuBLd.js","/assets/upload-kind-D-kiDBSP.js","/assets/upload-panel-YLVccAj5.js","/assets/upload-queue-pF7_hbqq.js","/assets/use-account-settings-ExRhbbpR.js","/assets/use-chat-CWnaRTu4.js","/assets/use-chat-badge-Ckqiw6d-.js","/assets/use-chat-stream-6fKNcK1p.js","/assets/use-coarse-pointer-CTCTxZtw.js","/assets/use-discussion-signal-DbE1Ytm-.js","/assets/use-mobile-sheet-gestures-rgqHsinE.js","/assets/use-moderation-qpVlJN09.js","/assets/use-object-layer-CM20OkxY.js","/assets/use-presence-updater-sC8gjwVH.js","/assets/use-reveal-CwBshn8E.js","/assets/use-revision-history-lGqjUrJF.js","/assets/use-send-to-chat-aoHZ_6zj.js","/assets/use-view-analytics-BVV_oXIP.js","/assets/use-workspace-members-JzHjOHal.js","/assets/use-workspace-nav-items-BUWsXR02.js","/assets/vendor-app-BYjuVHfd.js","/assets/vendor-jszip-Cmt7fywq.js","/assets/vendor-react-GaLzYVi8.js","/assets/vendor-ui-Diy6nAFb.js","/assets/vendor-ui-history-Bz6a9kme.js","/assets/vendor-yorkie-DXBgiOcT.js","/assets/vennDiagram-4TSXK5OY-WTPjwS0k.js","/assets/views-trend-chart-BCX4cb77.js","/assets/wardleyDiagram-VM6X3IG4-B-f7P-5L.js","/assets/wb-button-CCh-FC6A.js","/assets/webhook-copy-CGyQjJJI.js","/assets/webhook-detail-page-BIFzH0N4.js","/assets/webhooks-section-DPT3P7Bp.js","/assets/workspace-analytics-B29EwfnU.js","/assets/workspace-documents-FhLgrK6i.js","/assets/workspace-home-Ch_3p0Gq.js","/assets/workspace-settings-D5iT9Z8a.js","/assets/workspace-templates-Co_ixaH0.js","/assets/xlsx-drawing-parser-CMhpY__u.js","/assets/xychartDiagram-S5SC5T6Z-CCX5Ajpk.js","/assets/yield-BLN__qHh.js","/assets/yorkie-array-remove-B4i7fWMS.js","/assets/yorkie-board-store-U6xWrkIQ.js","/assets/yorkie-doc-store-UfqfX4K4.js","/assets/yorkie-plain-CUb-UibY.js","/assets/yorkie-slides-store-CPUgqk2v.js","/assets/zoom-anchor-Dp0byAqd.js","/assets/zoom-control-DBck3uJ1.js","/assets/zoom-labels-CGh0vm5T.js","/assets/zoom-persistence-Bs_wAZrw.js","/assets/zoom-toast-CR_Sltck.js"]};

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
