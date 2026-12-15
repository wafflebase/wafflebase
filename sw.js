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
const MANIFEST = {"version":"c58fba1628ac4c09","base":"/","precache":["/assets/PrivateRoute-CfgyzxJ9.js","/assets/analytics-CzOxMhO1.js","/assets/chat-DStjHzyn.js","/assets/chat-cache-B0jAArRW.js","/assets/index-DTDfVsuJ.js","/assets/index-D_8jxpUx.css","/assets/ios-shell-EXCwsQZo.js","/assets/page-title-DmvD-BQF.js","/assets/use-account-settings-C_tS-DGB.js","/assets/use-chat-badge-BwbycK5j.js","/assets/use-chat-stream-CJf5nVcB.js","/assets/use-view-analytics-CRbWtacm.js","/assets/vendor-app-D-FtMPD8.js","/assets/vendor-react-DWL0rhHw.js","/assets/vendor-ui-BSM7Y0sc.js","/assets/vendor-yorkie-DMEbHJC9.js"],"assets":["/assets/AuthorAvatar-DXduEIKX.js","/assets/CommentSidePanel-aq7X2bKn.js","/assets/CommentThreadCard-DcP2zNds.js","/assets/IconAlertTriangle-tm3uOwQ4.js","/assets/IconArrowDown-Bzuap6fY.js","/assets/IconArrowUp-BSBqyR84.js","/assets/IconBorderAll-Bc1CJPrw.js","/assets/IconBrush-DWhAMoWd.js","/assets/IconCalendar-DC18oSEv.js","/assets/IconChevronRight-B-Ek3NH4.js","/assets/IconChevronUp-Ckankk8d.js","/assets/IconCopy-D_-ClRdJ.js","/assets/IconCut-BRHK4siA.js","/assets/IconDots-B8crfBnB.js","/assets/IconDotsVertical-DC2N5_Mo.js","/assets/IconDownload-DtDpEtQ3.js","/assets/IconExternalLink-CsskV_Rh.js","/assets/IconEye-CRTpjb5f.js","/assets/IconEyeOff-41Bx7iBy.js","/assets/IconHash-DTsVI8W-.js","/assets/IconLink-CV5UDep-.js","/assets/IconList-DwJZ0SA9.js","/assets/IconListCheck-BKpluGn5.js","/assets/IconLock-cVn7vZgv.js","/assets/IconMessagePlus-IkWjTb1T.js","/assets/IconPalette-C57nRlMh.js","/assets/IconPencil-D347lZcO.js","/assets/IconPlayerPlay-BiI_tu03.js","/assets/IconPlus-OD4SGkFG.js","/assets/IconRowInsertTop-D86BUt3L.js","/assets/IconStrikethrough-tvFBprIG.js","/assets/IconTable-vyw1lBf_.js","/assets/IconTrash-CWYUDRIK.js","/assets/IconUser-BkHTMYKA.js","/assets/IconUsers-BBa7soZO.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-CAC41iGx.js","/assets/PrivateRoute-CfgyzxJ9.js","/assets/abnfDiagram-VCTEODGH-D13PFhep.js","/assets/alert-dialog-CarX_4FP.js","/assets/analytics-CzOxMhO1.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-DD2sYgpV.js","/assets/arc-TYVocC5c.js","/assets/architectureDiagram-5GKGNRK7-DfMESZ8V.js","/assets/avatar-C9Bs61T0.js","/assets/avatar-stack-CqDwevzD.js","/assets/badge-MchIwemL.js","/assets/band-ZynggbW3.js","/assets/band-numerics-D2P2nDKL.js","/assets/bar-chart-renderer-v4zsRys0.js","/assets/blockDiagram-I7D4REHJ-Dz1EvXiK.js","/assets/board-detail-D5WdgiUy.js","/assets/board-document-UC05kliX.js","/assets/board-export-D2KRNy8l.js","/assets/board-follow-bridge-Dir7zuMy.js","/assets/board-view-d9Z-fAef.js","/assets/brand-ground-BqFVMxBR.js","/assets/brand-notice-C5FMjWE6.js","/assets/c4Diagram-7LVT6UL2-BJwWwIer.js","/assets/channel-exC4_ahD.js","/assets/chart-ChkME11i.js","/assets/chart-editor-panel-CEOi2DrI.js","/assets/chart-object-layer-DCr3l3-h.js","/assets/chat-DStjHzyn.js","/assets/chat-anchor-BAt9G6i4.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-cache-B0jAArRW.js","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-page-DmmqktZ7.js","/assets/chat-panel-CKnrd1rC.js","/assets/chat-panel-context-BwzNBaLl.js","/assets/chat-panel-slot-pcl4KLi6.js","/assets/checkbox-rMj0kANR.js","/assets/chunk-2Q5K7J3B-mvHPOklr.js","/assets/chunk-5VM5RSS4-ChvvayVK.js","/assets/chunk-F27PBJKO-C2Ctikvh.js","/assets/chunk-IMKFNOWR-DFue5yKx.js","/assets/chunk-JWPE2WC7-HutU2kqe.js","/assets/chunk-POPQ4Y6H-DUv0UjCh.js","/assets/chunk-SVP7TREG-wH-wKVLo.js","/assets/chunk-TICWLB2K-CBbkYCqS.js","/assets/chunk-XXDRQBXY-BiqQM7RS.js","/assets/classDiagram-ZZMXUADV-C9Wb4Jyn.js","/assets/classDiagram-v2-VYDZK3BY-CjsBvSHR.js","/assets/code-language-packs-YFuVDLa8.js","/assets/color-swatch-button-XoLg8xh3.js","/assets/conditional-format-panel-BCLLUmra.js","/assets/consent-page-Cs0U03l7.js","/assets/context-menu-L10u0rrQ.js","/assets/copy-demo-page-Dpz-Nn9i.js","/assets/cose-bilkent-JH36ORCC-CX1VdPF4.js","/assets/custom-emoji-dialog-BDEUytso.js","/assets/cynefin-OW5HDTMX-7P9KDnbY.js","/assets/cynefinDiagram-5FMLGOSQ-D0dx_O0C.js","/assets/cytoscape.esm-CVixWuSy.js","/assets/dagre-GXQ25YYZ-wuKAhGpE.js","/assets/data-validation-panel-YXqvQJd0.js","/assets/datasource-dialog-Dx9jb6zA.js","/assets/datasource-selector-9mitg_xU.js","/assets/datasource-view-Bcq5ELLu.js","/assets/datasources-DmqgWnmI.js","/assets/date-cell-DWxawQ3W.js","/assets/date-format-preference-Duw6QtlF.js","/assets/default-light-CmFfzHID.js","/assets/defaultLocale-DM7orIuH.js","/assets/diagram-S7CK7UJ4-CWlXN08r.js","/assets/diagram-UQ7AKVKN-v45pJ67F.js","/assets/diagram-VSXAHHWV-DXcoz0yG.js","/assets/diagram-VX7I27RA-QQTTnU0A.js","/assets/diagram-Z3DM3KII-C8m3ZpfT.js","/assets/docs-detail-Ag3jvHWl.js","/assets/docs-formatting-toolbar-CkuuBSUO.js","/assets/document-analytics-D-q65jLS.js","/assets/document-detail-Dho0UTS7.js","/assets/document-link-CafmWYtj.js","/assets/document-list-BO84TK6p.js","/assets/document-list-utils-DvtviR_R.js","/assets/document-thumbnail-L68uE_0f.js","/assets/document-type-meta-CQ70SSnY.js","/assets/documents-BlyNw5z2.js","/assets/docx-actions-y-2-y4NO.js","/assets/dropdown-menu-cbRGvIwN.js","/assets/ebnfDiagram-PWID7BFC-Vx2A_GzP.js","/assets/emoji-glyph-C5quFlVu.js","/assets/emoji-picker-C5fydWAh.js","/assets/en_US-B-qvauGZ.js","/assets/en_US-G7fa0NwX.js","/assets/erDiagram-RLTQ6QDP-HaYZMpYU.js","/assets/export-utils-CVkeDelC.js","/assets/file-detail-N9MpSHlf.js","/assets/file-meta-Bmk5rJ_p.js","/assets/files-BGcGQTV_.js","/assets/fit-to-content-CqcH6Vba.js","/assets/flowDiagram-HODETNUW-Buwf3rAL.js","/assets/folders-DfPf4WS4.js","/assets/font-catalog.full-DszIMwAY.js","/assets/font-files.data-Sch3CgH8.js","/assets/font-size-picker-Bup8ovO1.js","/assets/footer-Bj2HP0QM.js","/assets/ganttDiagram-EL5Y4UJY-BQvzdJmm.js","/assets/generic-file-view-sTs5MSf1.js","/assets/gitGraphDiagram-WWUBYQGX-BVhdPPi0.js","/assets/group-channels-CQwiY24w.js","/assets/history-panel-BHkvjjpu.js","/assets/image-cache-Cz53jadk.js","/assets/image-object-layer-8PQGe2Sc.js","/assets/image-upload-CP7P9Vtc.js","/assets/index-D89_oucy.js","/assets/index-DTDfVsuJ.js","/assets/index-D_8jxpUx.css","/assets/index-DlqwlNrE.js","/assets/index-bFp4SoaY.js","/assets/index-tlGflFvx.js","/assets/infoDiagram-27XIBGKW-CgHJPo-6.js","/assets/init-DQdoQJSc.js","/assets/input-Dt_mjgpR.js","/assets/invite-accept-PyfcHT4f.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-EXCwsQZo.js","/assets/ishikawaDiagram-5VMMS53U-CtgvoLJe.js","/assets/journeyDiagram-3NMN7TZE-6_29BEat.js","/assets/kanban-definition-UXKFOSKX-BlA8-g02.js","/assets/katex-WkdEcwu4.js","/assets/label-Bj2OWIwg.js","/assets/lakehouse-feature-CsDObZ10.js","/assets/last-section-Cjyq5Vf-.js","/assets/layout-BtuKbILp.js","/assets/layout-CNJfcPR0.js","/assets/linear-DrJfM4gs.js","/assets/list-empty-state-ClpkmNqR.js","/assets/load-error-state-CjWtCJ9o.js","/assets/marketing-page-YwLl-HKY.js","/assets/master-Di-WlrvK.js","/assets/memory-D905a3l3.js","/assets/mermaid.core-C5jKYl2B.js","/assets/migrate-Bf8ExMAI.js","/assets/mindmap-definition-YA3MSWOX-Bm1-1DYI.js","/assets/mobile-slides-view-Csr0ykaK.js","/assets/moderation-Byl-Y-mc.js","/assets/not-found-page-DSNC05Nk.js","/assets/notes-detail-Cv238JUB.js","/assets/notes-editor-engine-NsQorE_F.js","/assets/notes-toolbar-Y9h0B-09.js","/assets/notes-zoom-B2U8vBIe.js","/assets/oauth-CgM-sXDJ.js","/assets/ordinal-CTWsD2zD.js","/assets/page-B-cVHuKq.js","/assets/page-BICKBNYI.js","/assets/page-CFMM088Y.js","/assets/page-D-8gCLV1.js","/assets/page-mrJSrM3z.js","/assets/page-title-DmvD-BQF.js","/assets/page-ykFINpub.js","/assets/pdf-BgMgo3yU.js","/assets/pdf-CHasarfc.js","/assets/pdf-actions-C9bJNl0E.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-CXt0B-Nr.js","/assets/pieDiagram-E7YTZNPT-BIXVXa_R.js","/assets/pivot-editor-panel-FwaOndic.js","/assets/platform-DH2U7g8g.js","/assets/popover-CGJ9Zu9D.js","/assets/pptx-actions-CZlTgby2.js","/assets/preview-surface-DlDnVGA8.js","/assets/profile-card-CXaIfN3-.js","/assets/public-templates-PE-4JXZ-.js","/assets/purify.es-BFWeliX6.js","/assets/quadrantDiagram-AXDQQJYC-D-4YSU6r.js","/assets/radio-group-D0fKotF4.js","/assets/railroadDiagram-O6MQD6OU-CbpadG5h.js","/assets/report-DqJUvAES.js","/assets/report-queue-CwQf3H47.js","/assets/requirementDiagram-BXWQKSXE-nZA3iirX.js","/assets/revision-preview-ewbEqhNB.js","/assets/ruler-backdrop-Bh_Uh647.js","/assets/sankeyDiagram-P5KCCOFB-BeGSPAm4.js","/assets/scroll-behavior-CmrVe2p7.js","/assets/section-BjdhA3hU.js","/assets/section-head-C_1Lyj1B.js","/assets/select-D0oGJVxM.js","/assets/send-to-chat-CXes3Hc3.js","/assets/separator-By0sVnWZ.js","/assets/sequenceDiagram-WJ2MYXX4-DZcQ80ya.js","/assets/shape-CTicX3Ur.js","/assets/shape-object-layer-K7wl8MB-.js","/assets/share-links-HN0cSu3J.js","/assets/shared-document-Cmk6OdzY.js","/assets/sheet-core-BYk9mL5C.js","/assets/sheet-formula-eval-DpSdXb_T.js","/assets/sheet-formula-parser-6ArcDzMM.js","/assets/sheet-import-actions-DZuWAFPX.js","/assets/sheet-view-npZXO5QD.js","/assets/shortcuts-help-dialog-BpFOztNt.js","/assets/side-panel-layout-DOutxiW4.js","/assets/site-header-CdrCX4Sw.js","/assets/site-pages-2X1047fI.js","/assets/sizeCapture-INFHLROL-GnTGX6-e.js","/assets/skeleton-Bt03NLRU.js","/assets/slider-DiM9fFLL.js","/assets/slides-detail-BGjD3-MB.js","/assets/slides-editor-engine-DJ-x227x.js","/assets/slides-fit-chip-DCJARW4D.js","/assets/slides-image-input-DDtALUql.js","/assets/slides-view-9IPOKyPl.js","/assets/slides-view-memory-W3A8kmeF.js","/assets/stateDiagram-D77RDMKH-R_wZ3YrZ.js","/assets/stateDiagram-v2-MP3YSRHH-DjnukQHP.js","/assets/string-CtjZfPNh.js","/assets/swimlanes-42K2YHIH-HiR5RRD1.js","/assets/swimlanesDiagram-VR7AAH4N-Bia3MVez.js","/assets/switch-tIuWlkSm.js","/assets/table-DGk9_Mak.js","/assets/table-grid-picker-BdTIcA-r.js","/assets/tabs-D2uZjCgO.js","/assets/template-category-items-CBzKKNMr.js","/assets/template-gallery-C8rGs5EK.js","/assets/template-landing-K4D1aMQF.js","/assets/template-review-queue-Dr8JkWmV.js","/assets/templates-7rujOuj4.js","/assets/text-edit-section-D_hoCWdM.js","/assets/textarea--aNhaH7l.js","/assets/theme-panel-CKAkRncI.js","/assets/theme-toggle-O0BCsmIm.js","/assets/thread-view-C7Ampntu.js","/assets/thumbnails-BvnJtCZT.js","/assets/time-hBwuCwix.js","/assets/timeline-definition-24CTP7MA-BFIhFb6R.js","/assets/toggle-CKp4BfDN.js","/assets/toolbar-CbNm7QVz.js","/assets/trash-page-C609I0rm.js","/assets/unread-dot-v6rGXi4e.js","/assets/upload-kind-BUVadDG0.js","/assets/upload-panel-UO3g42Kr.js","/assets/upload-queue-BTNaf_0V.js","/assets/use-account-settings-C_tS-DGB.js","/assets/use-case-prompt-BMkUzLVD.js","/assets/use-chat-C9R7DOP1.js","/assets/use-chat-badge-BwbycK5j.js","/assets/use-chat-stream-CJf5nVcB.js","/assets/use-coarse-pointer-mYYhMxne.js","/assets/use-discussion-signal-DHABFblb.js","/assets/use-mobile-sheet-gestures-C_e_Zzyg.js","/assets/use-moderation-DMvWH9Af.js","/assets/use-object-layer-CydMj1WZ.js","/assets/use-presence-updater-IMnmKqR8.js","/assets/use-reveal-4ZBf50Tl.js","/assets/use-revision-history-Dx0xWHsv.js","/assets/use-send-to-chat-ChYKD9AF.js","/assets/use-thumbnail-auto-capture-BTtPYCEq.js","/assets/use-view-analytics-CRbWtacm.js","/assets/use-workspace-members-BTeXSx9i.js","/assets/use-workspace-nav-items-hZdjuPbB.js","/assets/vendor-app-D-FtMPD8.js","/assets/vendor-jszip-BEAW_zP5.js","/assets/vendor-react-DWL0rhHw.js","/assets/vendor-ui-BSM7Y0sc.js","/assets/vendor-ui-history-DvopX8Np.js","/assets/vendor-yorkie-DMEbHJC9.js","/assets/vennDiagram-4TSXK5OY-s9hDZpMT.js","/assets/views-trend-chart-BB_7F0aY.js","/assets/wardleyDiagram-VM6X3IG4-IQj_vwqH.js","/assets/wb-button-Dq9Lp_yh.js","/assets/webhook-copy-DqlXQvnq.js","/assets/webhook-detail-page-BKOgUQxz.js","/assets/webhooks-section-BaM1bpey.js","/assets/workspace-analytics-WGg2xfx4.js","/assets/workspace-documents-DGCzivhi.js","/assets/workspace-home-YyevR9iO.js","/assets/workspace-settings-B70OUIHE.js","/assets/workspace-templates-CNXrOXos.js","/assets/xlsx-drawing-parser-UPOIdHUg.js","/assets/xychartDiagram-S5SC5T6Z-BnmLtGBR.js","/assets/yield-M4FeEm49.js","/assets/yorkie-array-remove-BH2_0Ca1.js","/assets/yorkie-board-store-BRri-fGX.js","/assets/yorkie-doc-store-BrTBDAAq.js","/assets/yorkie-plain-Uxl8pyoj.js","/assets/yorkie-slides-store-CEFwq5Mb.js","/assets/zoom-anchor-4B5xNr8X.js","/assets/zoom-control-D_Lh06vP.js","/assets/zoom-labels-Cq-F31Y0.js","/assets/zoom-persistence-B5JB1aYp.js","/assets/zoom-toast-CLdo01Qy.js"]};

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
