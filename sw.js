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
const MANIFEST = {"version":"1f36a43322861714","base":"/","precache":["/assets/PrivateRoute-J8etHquq.js","/assets/analytics-CWIopCAt.js","/assets/chat-BKbXxtQG.js","/assets/chat-cache-B0jAArRW.js","/assets/index-D_8jxpUx.css","/assets/index-DrmhT9rA.js","/assets/ios-shell-EXCwsQZo.js","/assets/page-title-DmvD-BQF.js","/assets/use-account-settings-CR4etCtj.js","/assets/use-chat-badge-Pyp6L-xN.js","/assets/use-chat-stream-CBKCrO1L.js","/assets/use-view-analytics-At6d_GJM.js","/assets/vendor-app-D-FtMPD8.js","/assets/vendor-react-DWL0rhHw.js","/assets/vendor-ui-BSM7Y0sc.js","/assets/vendor-yorkie-DMEbHJC9.js"],"assets":["/assets/AuthorAvatar-D8M-t5Fl.js","/assets/CommentSidePanel-BHzwDTfi.js","/assets/CommentThreadCard-CxMuH_9R.js","/assets/IconAlertTriangle-CMYN3fLu.js","/assets/IconArrowDown-C6i9oEgK.js","/assets/IconArrowUp-MtznBzA8.js","/assets/IconBorderAll-Nsu0H5Ev.js","/assets/IconBrush-Bs32Obs4.js","/assets/IconCalendar-g-813CoE.js","/assets/IconChevronRight-CSC89UIF.js","/assets/IconChevronUp-Yq1_u0SU.js","/assets/IconCopy-DCh_YH57.js","/assets/IconCut-DXeO2q2X.js","/assets/IconDots-DYUHEg_P.js","/assets/IconDotsVertical-DZuwtbPq.js","/assets/IconDownload-Cm1BTZ-0.js","/assets/IconExternalLink-De_TssEt.js","/assets/IconEye-ps4CG8AG.js","/assets/IconEyeOff-DwM1CAhW.js","/assets/IconHash-s03wF9z7.js","/assets/IconLink-CMZOgXiQ.js","/assets/IconList-ugPfx-en.js","/assets/IconListCheck-Bn-Q6-59.js","/assets/IconLock-LwTM165K.js","/assets/IconMessagePlus-C3WW1WrN.js","/assets/IconPalette-DSDOqPtQ.js","/assets/IconPencil-ueb52Sl9.js","/assets/IconPlayerPlay-DsKqCqQK.js","/assets/IconPlus-Cv12wdiD.js","/assets/IconRowInsertTop-D7_NJs_m.js","/assets/IconStrikethrough-D9J4X3n-.js","/assets/IconTable-DYXl4kKc.js","/assets/IconTrash-DlnPM_s4.js","/assets/IconUser-CxLATJrv.js","/assets/IconUsers-DDWsy4aI.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-CHhbaI-n.js","/assets/PrivateRoute-J8etHquq.js","/assets/abnfDiagram-VCTEODGH-D13PFhep.js","/assets/alert-dialog-B2RLRtOG.js","/assets/analytics-CWIopCAt.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-CbGWlGL9.js","/assets/arc-TYVocC5c.js","/assets/architectureDiagram-5GKGNRK7-DfMESZ8V.js","/assets/avatar-B0yCPley.js","/assets/avatar-stack-Cb6s7aRt.js","/assets/badge-CKi8FX-y.js","/assets/band-ZynggbW3.js","/assets/band-numerics-D2P2nDKL.js","/assets/bar-chart-renderer-B3BR1vF5.js","/assets/blockDiagram-I7D4REHJ-Dz1EvXiK.js","/assets/board-detail-D-9pnYAR.js","/assets/board-document-UC05kliX.js","/assets/board-export-IApggIR4.js","/assets/board-follow-bridge-Dir7zuMy.js","/assets/board-view-DUa8SXe4.js","/assets/brand-ground-BqFVMxBR.js","/assets/brand-notice-C5FMjWE6.js","/assets/c4Diagram-7LVT6UL2-BJwWwIer.js","/assets/channel-exC4_ahD.js","/assets/chart-DpV8rLAr.js","/assets/chart-editor-panel-n6jyhWMT.js","/assets/chart-object-layer-rKC9-SGk.js","/assets/chat-BKbXxtQG.js","/assets/chat-anchor-DPlseJeK.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-B0jAArRW.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-CuVDqlFL.js","/assets/chat-panel-BeFAwXqX.js","/assets/chat-panel-context-T6jK1sTu.js","/assets/chat-panel-slot-DUGFPmDn.js","/assets/checkbox-HZvuducF.js","/assets/chunk-2Q5K7J3B-mvHPOklr.js","/assets/chunk-5VM5RSS4-ChvvayVK.js","/assets/chunk-F27PBJKO-C2Ctikvh.js","/assets/chunk-IMKFNOWR-DFue5yKx.js","/assets/chunk-JWPE2WC7-HutU2kqe.js","/assets/chunk-POPQ4Y6H-DUv0UjCh.js","/assets/chunk-SVP7TREG-wH-wKVLo.js","/assets/chunk-TICWLB2K-CBbkYCqS.js","/assets/chunk-XXDRQBXY-BiqQM7RS.js","/assets/classDiagram-ZZMXUADV-C9Wb4Jyn.js","/assets/classDiagram-v2-VYDZK3BY-CjsBvSHR.js","/assets/code-language-packs-YFuVDLa8.js","/assets/color-swatch-button-0Ti-mQgQ.js","/assets/conditional-format-panel-CwSg6Pqj.js","/assets/consent-page-DxOnhV1n.js","/assets/context-menu-qdlh-p3u.js","/assets/copy-demo-page-esMDPFOz.js","/assets/cose-bilkent-JH36ORCC-CX1VdPF4.js","/assets/custom-emoji-dialog-D8_FERCz.js","/assets/cynefin-OW5HDTMX-7P9KDnbY.js","/assets/cynefinDiagram-5FMLGOSQ-D0dx_O0C.js","/assets/cytoscape.esm-CVixWuSy.js","/assets/dagre-GXQ25YYZ-wuKAhGpE.js","/assets/data-validation-panel-CMAlUn_i.js","/assets/datasource-dialog-CLY5uo08.js","/assets/datasource-selector-CfLObQ4s.js","/assets/datasource-view-DrCqpVI0.js","/assets/datasources-hvKxthiy.js","/assets/date-cell-DWxawQ3W.js","/assets/date-format-preference-Duw6QtlF.js","/assets/default-light-CmFfzHID.js","/assets/defaultLocale-DM7orIuH.js","/assets/diagram-S7CK7UJ4-CWlXN08r.js","/assets/diagram-UQ7AKVKN-v45pJ67F.js","/assets/diagram-VSXAHHWV-DXcoz0yG.js","/assets/diagram-VX7I27RA-QQTTnU0A.js","/assets/diagram-Z3DM3KII-C8m3ZpfT.js","/assets/docs-detail-JhzXTVIa.js","/assets/docs-formatting-toolbar-BpiMqXnK.js","/assets/document-analytics-DPIl07Ta.js","/assets/document-detail-BwSmEkWR.js","/assets/document-link-CafmWYtj.js","/assets/document-list-DbZxMyPT.js","/assets/document-list-utils-DvtviR_R.js","/assets/document-thumbnail-B3iRMwgg.js","/assets/document-type-meta-YThXi8AM.js","/assets/documents-Cx50eAuj.js","/assets/docx-actions-DLjhguQ_.js","/assets/dropdown-menu-DZOIoqbU.js","/assets/ebnfDiagram-PWID7BFC-Vx2A_GzP.js","/assets/emoji-glyph-BkR8YAje.js","/assets/emoji-picker-CMfMmkK5.js","/assets/en_US-B-qvauGZ.js","/assets/en_US-G7fa0NwX.js","/assets/erDiagram-RLTQ6QDP-HaYZMpYU.js","/assets/export-utils-DqtgHruZ.js","/assets/file-detail-ZQ1L-Iq0.js","/assets/file-meta-Bmk5rJ_p.js","/assets/files-D2v9o8zR.js","/assets/fit-to-content-CqcH6Vba.js","/assets/flowDiagram-HODETNUW-Buwf3rAL.js","/assets/folders-DTutGVpY.js","/assets/font-catalog.full-DszIMwAY.js","/assets/font-files.data-Sch3CgH8.js","/assets/font-size-picker-hJnn1Q6u.js","/assets/footer-BKurZDKv.js","/assets/ganttDiagram-EL5Y4UJY-BQvzdJmm.js","/assets/generic-file-view-CwT5EDqp.js","/assets/gitGraphDiagram-WWUBYQGX-BVhdPPi0.js","/assets/group-channels-CQwiY24w.js","/assets/history-panel-C0_smEKw.js","/assets/image-cache-Cz53jadk.js","/assets/image-object-layer-8PQGe2Sc.js","/assets/image-upload-BxOnRp9b.js","/assets/index-CciEh3Vi.js","/assets/index-D89_oucy.js","/assets/index-D_8jxpUx.css","/assets/index-DrmhT9rA.js","/assets/index-VgwvV1FB.js","/assets/index-WRRjEaqi.js","/assets/infoDiagram-27XIBGKW-CgHJPo-6.js","/assets/init-DQdoQJSc.js","/assets/input-Tm2pf6Qq.js","/assets/invite-accept-DWY4sdDC.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-EXCwsQZo.js","/assets/ishikawaDiagram-5VMMS53U-CtgvoLJe.js","/assets/journeyDiagram-3NMN7TZE-6_29BEat.js","/assets/kanban-definition-UXKFOSKX-BlA8-g02.js","/assets/katex-WkdEcwu4.js","/assets/label-D2Bpb2I-.js","/assets/lakehouse-feature-DBDTpDoD.js","/assets/last-section-Cjyq5Vf-.js","/assets/layout-BtuKbILp.js","/assets/layout-CNJfcPR0.js","/assets/linear-DrJfM4gs.js","/assets/list-empty-state-CpvQ72lg.js","/assets/load-error-state-W6feScCH.js","/assets/marketing-page-BdIjOlrX.js","/assets/master-Di-WlrvK.js","/assets/memory-D905a3l3.js","/assets/mermaid.core-C5jKYl2B.js","/assets/migrate-Bf8ExMAI.js","/assets/mindmap-definition-YA3MSWOX-Bm1-1DYI.js","/assets/mobile-slides-view-WoV5SWqA.js","/assets/moderation-DLdKa4iq.js","/assets/not-found-page-BEZ5r1ly.js","/assets/notes-detail-Cr4hf1RP.js","/assets/notes-editor-engine-NsQorE_F.js","/assets/notes-toolbar-Cj8aEG6Z.js","/assets/notes-zoom-B5mWozaD.js","/assets/oauth-Dh24-vK0.js","/assets/ordinal-CTWsD2zD.js","/assets/page-B-cVHuKq.js","/assets/page-BzkCsyyz.js","/assets/page-C8y1Sw2i.js","/assets/page-DfyNOSFM.js","/assets/page-Dgl07xc7.js","/assets/page-Dxbj5zGd.js","/assets/page-title-DmvD-BQF.js","/assets/pdf-BgMgo3yU.js","/assets/pdf-CHasarfc.js","/assets/pdf-actions-CuRVJ1Qy.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-CXt0B-Nr.js","/assets/pieDiagram-E7YTZNPT-BIXVXa_R.js","/assets/pivot-editor-panel-Dg9oKRL8.js","/assets/platform-DH2U7g8g.js","/assets/popover-Cu_CLHsM.js","/assets/pptx-actions-NQsEwoOb.js","/assets/preview-surface-BNTl3C5K.js","/assets/profile-card-BMERRFi8.js","/assets/public-templates-DZcd_wqA.js","/assets/purify.es-BFWeliX6.js","/assets/quadrantDiagram-AXDQQJYC-D-4YSU6r.js","/assets/radio-group-0Wt42fkU.js","/assets/railroadDiagram-O6MQD6OU-CbpadG5h.js","/assets/report-DqJUvAES.js","/assets/report-queue-Dk8VS5WI.js","/assets/requirementDiagram-BXWQKSXE-nZA3iirX.js","/assets/revision-preview-Bq_oqtRH.js","/assets/ruler-backdrop-DLHpcoZM.js","/assets/sankeyDiagram-P5KCCOFB-BeGSPAm4.js","/assets/scroll-behavior-CmrVe2p7.js","/assets/section-BjdhA3hU.js","/assets/section-head-DjsHfPC_.js","/assets/select-DNv7Q_Go.js","/assets/send-to-chat-CXes3Hc3.js","/assets/separator-D-ZaUobs.js","/assets/sequenceDiagram-WJ2MYXX4-DZcQ80ya.js","/assets/shape-CTicX3Ur.js","/assets/shape-object-layer-BOKgPkrZ.js","/assets/share-links-PLNGYsAd.js","/assets/shared-document-LKmSJD8k.js","/assets/sheet-core-BYk9mL5C.js","/assets/sheet-formula-eval-DpSdXb_T.js","/assets/sheet-formula-parser-6ArcDzMM.js","/assets/sheet-import-actions-0znV2Q7e.js","/assets/sheet-view-DHkZ9ik2.js","/assets/shortcuts-help-dialog-2esZo8S_.js","/assets/side-panel-layout-D0t-zv7A.js","/assets/site-header-Db8ZmXnB.js","/assets/site-pages-2X1047fI.js","/assets/sizeCapture-INFHLROL-GnTGX6-e.js","/assets/skeleton-BefsHXX5.js","/assets/slider-ClOah_A_.js","/assets/slides-detail-CmsnwDZF.js","/assets/slides-editor-engine-DJ-x227x.js","/assets/slides-fit-chip-JTBwilQg.js","/assets/slides-image-input-CxbJqtft.js","/assets/slides-view-CGWK8AlH.js","/assets/slides-view-memory-g_s99azL.js","/assets/stateDiagram-D77RDMKH-R_wZ3YrZ.js","/assets/stateDiagram-v2-MP3YSRHH-DjnukQHP.js","/assets/string-CtjZfPNh.js","/assets/swimlanes-42K2YHIH-HiR5RRD1.js","/assets/swimlanesDiagram-VR7AAH4N-Bia3MVez.js","/assets/switch-DBoTY3Fg.js","/assets/table-DTeYEjGx.js","/assets/table-grid-picker-BdTIcA-r.js","/assets/tabs-F-acYbap.js","/assets/template-category-items-SfTFLbvj.js","/assets/template-gallery-CVtt7GJ6.js","/assets/template-landing-BAbzFhFH.js","/assets/template-review-queue-CPOAu2OM.js","/assets/templates-Bcv3vkjn.js","/assets/text-edit-section-CVoOFsin.js","/assets/textarea-djLhcyLP.js","/assets/theme-panel-7NJAmWLr.js","/assets/theme-toggle-BvJY0QdW.js","/assets/thread-view-tKjxsQfo.js","/assets/thumbnails-B2bvV8jl.js","/assets/time-hBwuCwix.js","/assets/timeline-definition-24CTP7MA-BFIhFb6R.js","/assets/toggle-DuEhvjJo.js","/assets/toolbar-WW_xB2Mh.js","/assets/trash-page-_o_AVmw9.js","/assets/unread-dot-DPJgh6Up.js","/assets/upload-kind-BUVadDG0.js","/assets/upload-panel-DsLs7NjI.js","/assets/upload-queue-LH4hEccZ.js","/assets/use-account-settings-CR4etCtj.js","/assets/use-case-prompt-PZMxxkXX.js","/assets/use-chat-BiQp4e6P.js","/assets/use-chat-badge-Pyp6L-xN.js","/assets/use-chat-stream-CBKCrO1L.js","/assets/use-coarse-pointer-mYYhMxne.js","/assets/use-discussion-signal-Vewp02wq.js","/assets/use-mobile-sheet-gestures-CNQFG3d_.js","/assets/use-moderation-Sqm-UhHV.js","/assets/use-object-layer-CydMj1WZ.js","/assets/use-presence-updater-CfmqwNed.js","/assets/use-reveal-CsFSVAPb.js","/assets/use-revision-history-BLiG2Pqu.js","/assets/use-send-to-chat-f59O8ayb.js","/assets/use-thumbnail-auto-capture-Dr3f13YG.js","/assets/use-view-analytics-At6d_GJM.js","/assets/use-workspace-members-BVbQ_fPX.js","/assets/use-workspace-nav-items-2CzyJEC8.js","/assets/vendor-app-D-FtMPD8.js","/assets/vendor-jszip-BEAW_zP5.js","/assets/vendor-react-DWL0rhHw.js","/assets/vendor-ui-BSM7Y0sc.js","/assets/vendor-ui-history-DvopX8Np.js","/assets/vendor-yorkie-DMEbHJC9.js","/assets/vennDiagram-4TSXK5OY-s9hDZpMT.js","/assets/views-trend-chart-CoFYGLkG.js","/assets/wardleyDiagram-VM6X3IG4-IQj_vwqH.js","/assets/wb-button-BeS5bS2-.js","/assets/webhook-copy-DqlXQvnq.js","/assets/webhook-detail-page-Cgp_sWYN.js","/assets/webhooks-section-CL9fdWDO.js","/assets/workspace-analytics-BizeQc4Y.js","/assets/workspace-documents-JNATia9g.js","/assets/workspace-home-BcumK_od.js","/assets/workspace-settings-jsMY-eXu.js","/assets/workspace-templates-BixeCnWA.js","/assets/xlsx-drawing-parser-UPOIdHUg.js","/assets/xychartDiagram-S5SC5T6Z-BnmLtGBR.js","/assets/yield-M4FeEm49.js","/assets/yorkie-array-remove-BH2_0Ca1.js","/assets/yorkie-board-store-BRri-fGX.js","/assets/yorkie-doc-store-BrTBDAAq.js","/assets/yorkie-plain-Uxl8pyoj.js","/assets/yorkie-slides-store-CEFwq5Mb.js","/assets/zoom-anchor-4B5xNr8X.js","/assets/zoom-control-BJKZasko.js","/assets/zoom-labels-Cq-F31Y0.js","/assets/zoom-persistence-Bh_isY5R.js","/assets/zoom-toast-CaX7XVCH.js"]};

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
