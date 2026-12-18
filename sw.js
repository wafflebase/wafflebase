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
const MANIFEST = {"version":"badcaa44af0d9325","base":"/","precache":["/assets/PrivateRoute-B1aH_Thf.js","/assets/analytics-B_cIWGK8.js","/assets/chat-B9C5F9i5.js","/assets/chat-live-D8m9xnl3.js","/assets/index-Bn9WkYPa.js","/assets/index-PlR4CDu_.css","/assets/ios-shell-CAKJ3QAO.js","/assets/messages-jE3v85jg.js","/assets/page-title-CFL7oyR-.js","/assets/use-account-settings-CfgTxzBW.js","/assets/use-chat-badge-DVgllLU3.js","/assets/use-chat-stream-CJVTQXoF.js","/assets/use-presence-reporter-DsceV5mg.js","/assets/use-record-views-CkUuSm3-.js","/assets/use-view-analytics-K94tXHgf.js","/assets/vendor-app-Db34GHcj.js","/assets/vendor-react-BEmA41or.js","/assets/vendor-ui-bFyI2nFc.js","/assets/vendor-yorkie-CO3APSRg.js"],"assets":["/assets/AuthorAvatar-uMUpnjFu.js","/assets/CommentSidePanel-Dw59EHeo.js","/assets/CommentThreadCard-2RKLcIaq.js","/assets/IconAdjustmentsHorizontal-D4WJ2MW9.js","/assets/IconAlertTriangle-C3mJx4gc.js","/assets/IconAlignJustified-WPZsET2x.js","/assets/IconArrowDown-BWjC0HJI.js","/assets/IconArrowUp-BQ-r6Qig.js","/assets/IconBorderAll-Bi4soxN8.js","/assets/IconBrush-DUEsN0JR.js","/assets/IconCalendar-DcpUE314.js","/assets/IconChevronRight-3i_p10v3.js","/assets/IconChevronUp-BkbE4VJF.js","/assets/IconCopy-Dq1-Adnv.js","/assets/IconCut-Ct_u7Bwk.js","/assets/IconDots-BPl8gjEI.js","/assets/IconDotsVertical-wme6WT6R.js","/assets/IconDownload-DQLqKgb7.js","/assets/IconExternalLink-BGugmXUw.js","/assets/IconEye-DdWiL_hX.js","/assets/IconEyeOff-Ci56NWNh.js","/assets/IconHash-Djwonujc.js","/assets/IconLetterT-kBdawK6q.js","/assets/IconLink-BCErDaAg.js","/assets/IconList-SYeVJWjc.js","/assets/IconListCheck-BKEY9Hcy.js","/assets/IconLock-Bp7SYoPG.js","/assets/IconMessagePlus-Bf_jmut7.js","/assets/IconPalette-pGihEPIz.js","/assets/IconPencil-2QnhoQha.js","/assets/IconPhoto-BFWntB2h.js","/assets/IconPlayerPlay-DqD5grkQ.js","/assets/IconPlus-DJ538IOy.js","/assets/IconRowInsertTop-DFJcfIcM.js","/assets/IconSearch-B5EFYF3Y.js","/assets/IconStrikethrough-DzFEG287.js","/assets/IconTable-BL5ZIQK_.js","/assets/IconTrash-DaSiewTM.js","/assets/IconUser-DrZpD5Kt.js","/assets/IconUserPlus-G3Mu9z3e.js","/assets/IconUsers-TWz5XXGB.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-Cfxq6u8J.js","/assets/PretendardVariable.subset.0-BHUkWNFR.woff2","/assets/PretendardVariable.subset.1-C-__qv6_.woff2","/assets/PretendardVariable.subset.10-DzSWztS8.woff2","/assets/PretendardVariable.subset.11-CqVmlKJn.woff2","/assets/PretendardVariable.subset.12-BHuZSgT0.woff2","/assets/PretendardVariable.subset.13-C42mj_j2.woff2","/assets/PretendardVariable.subset.14-Bl512uUX.woff2","/assets/PretendardVariable.subset.15-D04iXIE3.woff2","/assets/PretendardVariable.subset.16-BQUnS2GX.woff2","/assets/PretendardVariable.subset.17-BfZSA-Xc.woff2","/assets/PretendardVariable.subset.18-CwAxMC3C.woff2","/assets/PretendardVariable.subset.19-CJu4Zcdo.woff2","/assets/PretendardVariable.subset.2-dCZkyKLw.woff2","/assets/PretendardVariable.subset.20-Ig1-z3n5.woff2","/assets/PretendardVariable.subset.21-yKPEdLXC.woff2","/assets/PretendardVariable.subset.22-CSqxKoOs.woff2","/assets/PretendardVariable.subset.23-DK80wi0t.woff2","/assets/PretendardVariable.subset.24-CmkE8Q8D.woff2","/assets/PretendardVariable.subset.25-CsoWBIZB.woff2","/assets/PretendardVariable.subset.26-Sozl8dw8.woff2","/assets/PretendardVariable.subset.27-CT6nuW9L.woff2","/assets/PretendardVariable.subset.28-CpO0Y96p.woff2","/assets/PretendardVariable.subset.29-D6hjrUWm.woff2","/assets/PretendardVariable.subset.3-Dqw33sf4.woff2","/assets/PretendardVariable.subset.30-CWDM1c0J.woff2","/assets/PretendardVariable.subset.31-CdmyZ5mm.woff2","/assets/PretendardVariable.subset.32-CGnFWD2i.woff2","/assets/PretendardVariable.subset.33--0OT__YQ.woff2","/assets/PretendardVariable.subset.34-CaCS33Md.woff2","/assets/PretendardVariable.subset.35-DWFYRGLp.woff2","/assets/PretendardVariable.subset.36-Dn5IBRQB.woff2","/assets/PretendardVariable.subset.37-BD6FyOtY.woff2","/assets/PretendardVariable.subset.38-D4hu443z.woff2","/assets/PretendardVariable.subset.39-B_7wfth9.woff2","/assets/PretendardVariable.subset.4-Bvh2YGoc.woff2","/assets/PretendardVariable.subset.40-BDaOfdUe.woff2","/assets/PretendardVariable.subset.41-BUACvzZC.woff2","/assets/PretendardVariable.subset.42-Dp-5mnyL.woff2","/assets/PretendardVariable.subset.43-DHdpry7N.woff2","/assets/PretendardVariable.subset.44-qHopVhdd.woff2","/assets/PretendardVariable.subset.45-BniyRFfm.woff2","/assets/PretendardVariable.subset.46-BMRq7xC-.woff2","/assets/PretendardVariable.subset.47-B-cWO2pw.woff2","/assets/PretendardVariable.subset.48-Ct-fWrPO.woff2","/assets/PretendardVariable.subset.49-BblQVys9.woff2","/assets/PretendardVariable.subset.5-K_MNGNCe.woff2","/assets/PretendardVariable.subset.50-C8IyFH7L.woff2","/assets/PretendardVariable.subset.51-Bxd0gTAs.woff2","/assets/PretendardVariable.subset.52-CNgqKOOJ.woff2","/assets/PretendardVariable.subset.53-BSRnyb-u.woff2","/assets/PretendardVariable.subset.54-Dt2-cQkx.woff2","/assets/PretendardVariable.subset.55-jFgflYjX.woff2","/assets/PretendardVariable.subset.56-BwZdvJZQ.woff2","/assets/PretendardVariable.subset.57-BwFDg-Fs.woff2","/assets/PretendardVariable.subset.58-DlucQts_.woff2","/assets/PretendardVariable.subset.59-CMkWjhdo.woff2","/assets/PretendardVariable.subset.6-Bxhohlcm.woff2","/assets/PretendardVariable.subset.60-CeHezjjf.woff2","/assets/PretendardVariable.subset.61-PUuTnod4.woff2","/assets/PretendardVariable.subset.62-DGSAWCfb.woff2","/assets/PretendardVariable.subset.63-B35xsm4O.woff2","/assets/PretendardVariable.subset.64-CTbrgYF9.woff2","/assets/PretendardVariable.subset.65-B66rjuyf.woff2","/assets/PretendardVariable.subset.66-C3HqaDeY.woff2","/assets/PretendardVariable.subset.67-BmuXdlDy.woff2","/assets/PretendardVariable.subset.68-DS9B48d0.woff2","/assets/PretendardVariable.subset.69-YT16ymcp.woff2","/assets/PretendardVariable.subset.7-E2HaA55t.woff2","/assets/PretendardVariable.subset.70-BUXiAGMT.woff2","/assets/PretendardVariable.subset.71-DuPZj8us.woff2","/assets/PretendardVariable.subset.72-pYYGrEQR.woff2","/assets/PretendardVariable.subset.73-DMrK970F.woff2","/assets/PretendardVariable.subset.74-D4tQnymK.woff2","/assets/PretendardVariable.subset.75-CxKdrRNf.woff2","/assets/PretendardVariable.subset.76-DhPm2b_q.woff2","/assets/PretendardVariable.subset.77-DwaxqOC8.woff2","/assets/PretendardVariable.subset.78-DhqRbBzT.woff2","/assets/PretendardVariable.subset.79-XpoyPP38.woff2","/assets/PretendardVariable.subset.8-CRbJhhyA.woff2","/assets/PretendardVariable.subset.80-DsV9Qp_h.woff2","/assets/PretendardVariable.subset.81-BZzF9Hb3.woff2","/assets/PretendardVariable.subset.82-BgAHe30u.woff2","/assets/PretendardVariable.subset.83-DF-zBLLe.woff2","/assets/PretendardVariable.subset.84-Brb8EsYQ.woff2","/assets/PretendardVariable.subset.85-Byo_x2hf.woff2","/assets/PretendardVariable.subset.86-XG7lTN_6.woff2","/assets/PretendardVariable.subset.87-Lzui2vbK.woff2","/assets/PretendardVariable.subset.88-CqX6JSgh.woff2","/assets/PretendardVariable.subset.89-DOzqWPpX.woff2","/assets/PretendardVariable.subset.9-Btb3bmS6.woff2","/assets/PretendardVariable.subset.90-BF7RiZjm.woff2","/assets/PretendardVariable.subset.91-Csm0YNoH.woff2","/assets/PrivateRoute-B1aH_Thf.js","/assets/abnfDiagram-VCTEODGH-Ddn9URke.js","/assets/alert-dialog-DOiOd2Sw.js","/assets/analytics-B_cIWGK8.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-CSYCZ42P.js","/assets/arc-CnYTr4ix.js","/assets/architectureDiagram-5GKGNRK7-XEwON7bt.js","/assets/avatar-COYrxlhi.js","/assets/avatar-stack-3FMNxAhM.js","/assets/badge-C91WerG_.js","/assets/band-DWDnOvSL.js","/assets/band-numerics-B3PP9Sbe.js","/assets/bar-chart-renderer-BV3GRVXB.js","/assets/blockDiagram-I7D4REHJ-Cge4qHfi.js","/assets/board-detail-CFovL-Kn.js","/assets/board-document-o1vbmlrf.js","/assets/board-export-B9P_kHiO.js","/assets/board-follow-bridge-DRsDklkg.js","/assets/board-view-BKjYyg8m.js","/assets/brand-ground-CeqOwC_F.js","/assets/brand-notice-rBberdfA.js","/assets/c4Diagram-7LVT6UL2-nLD-tAqZ.js","/assets/channel-Sj3i0KZX.js","/assets/chart-1bGk4U2u.js","/assets/chart-editor-panel-DDx7iGG1.js","/assets/chart-object-layer-Doqxgb2y.js","/assets/chat-B9C5F9i5.js","/assets/chat-anchor-HVoClb2-.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-live-D8m9xnl3.js","/assets/chat-page-BT8C13TO.js","/assets/chat-panel-av3dN4Gy.js","/assets/chat-panel-context-0VKe5jkQ.js","/assets/chat-panel-slot-Co-uo8Ft.js","/assets/checkbox-O5Rj8cTt.js","/assets/chunk-2Q5K7J3B-4WDf8R0p.js","/assets/chunk-5VM5RSS4-C9H-W8DE.js","/assets/chunk-F27PBJKO-BnyjcboB.js","/assets/chunk-IMKFNOWR-BACjSuai.js","/assets/chunk-JWPE2WC7-CK6f9cxF.js","/assets/chunk-POPQ4Y6H-BRxle4Vz.js","/assets/chunk-SVP7TREG-D5hXjjnH.js","/assets/chunk-TICWLB2K-1-R1afxq.js","/assets/chunk-XXDRQBXY-DYtj72iH.js","/assets/classDiagram-ZZMXUADV-DfFVdhDH.js","/assets/classDiagram-v2-VYDZK3BY-Cl5rf9L8.js","/assets/code-language-packs--XRginWW.js","/assets/color-swatch-button-_jUjpXP6.js","/assets/conditional-format-panel-DwoPEmhr.js","/assets/consent-page-Czl8Oy_e.js","/assets/context-menu-51lx6F_D.js","/assets/copy-demo-page-UtFz-FR_.js","/assets/cose-bilkent-JH36ORCC-D65HgAQT.js","/assets/custom-emoji-dialog-B1br2_jl.js","/assets/cynefin-OW5HDTMX-C511AqZk.js","/assets/cynefinDiagram-5FMLGOSQ-BD9Cf3Hz.js","/assets/cytoscape.esm-D9Mcg2lA.js","/assets/dagre-GXQ25YYZ-Bm0p5Uuj.js","/assets/data-validation-panel-4WTmQGY4.js","/assets/datasource-dialog-VNgi_Lv7.js","/assets/datasource-selector-DTUDgBKI.js","/assets/datasource-view-BakPqIkr.js","/assets/datasource.messages-Ccdi5zkO.js","/assets/datasources-C2PSn-I_.js","/assets/date-cell-By80oyDu.js","/assets/date-format-preference-B_dPS0cp.js","/assets/default-light-DZXY6nGa.js","/assets/defaultLocale-BZIz655y.js","/assets/diagram-S7CK7UJ4-C8e1FaHf.js","/assets/diagram-UQ7AKVKN-CKkpYkM4.js","/assets/diagram-VSXAHHWV-CfrOp_KV.js","/assets/diagram-VX7I27RA-Czixkjoc.js","/assets/diagram-Z3DM3KII-BYNPbE4z.js","/assets/docs-detail-DGJS1YeX.js","/assets/docs-formatting-toolbar-C9TDQ2ZA.js","/assets/document-analytics-D9c0cKu7.js","/assets/document-detail-Ds73OfI0.js","/assets/document-link-CHep3q3c.js","/assets/document-list-DmUBFeAb.js","/assets/document-list-utils-CFUjB87_.js","/assets/document-thumbnail-sI6MD5dn.js","/assets/document-type-meta-P4jvG4Yb.js","/assets/documents-CAaKOKg7.js","/assets/docx-actions-CjAtxsE0.js","/assets/dropdown-menu-q7NEyAty.js","/assets/ebnfDiagram-PWID7BFC-DAavCJaC.js","/assets/editorial-DETxKE4S.css","/assets/emoji-glyph-Cv7z6Zk2.js","/assets/emoji-picker-naMa-57l.js","/assets/emoji.messages-CNNU_Qx_.js","/assets/en_US-Bx_CZPNn.js","/assets/en_US-PKpKdhgx.js","/assets/erDiagram-RLTQ6QDP-3HrPHtJ_.js","/assets/export-utils-Pa-qf-Pa.js","/assets/file-detail-59Xo6Yu6.js","/assets/file-meta-DTr7kGeL.js","/assets/files-WnT5Osoh.js","/assets/fit-to-content-DCh1L0YH.js","/assets/flowDiagram-HODETNUW-BUgZ0Bvu.js","/assets/folders-BGWSqhiB.js","/assets/font-catalog.full-DzvK5r0l.js","/assets/font-files.data-D2m3O4ya.js","/assets/font-size-picker-DHoylg4v.js","/assets/footer-gJjMFMvW.js","/assets/form-detail-NAoyVV5c.js","/assets/form-renderer-Cj8KC26I.js","/assets/form-respond-page-B7dgbXZ_.js","/assets/form-responses-tab-BTUPsAWt.js","/assets/format-2F5K_tny.js","/assets/friendly-BUsWpCOT.css","/assets/ganttDiagram-EL5Y4UJY-DVnelT_u.js","/assets/generic-file-view--fpXO7s1.js","/assets/gitGraphDiagram-WWUBYQGX-DYgAnIRS.js","/assets/gowun-batang-korean-400-normal-B01U8-a5.woff2","/assets/gowun-batang-korean-700-normal-CH9Iz3IW.woff2","/assets/gowun-dodum-korean-400-normal-kyfibGs5.woff2","/assets/group-channels-3q-ZTaIc.js","/assets/history-panel-DuNHqGo4.js","/assets/history-panel-lazy-Dz0WgHdc.js","/assets/image-cache-D2xwFntq.js","/assets/image-object-layer-VE0-ew1e.js","/assets/image-upload-Zd9UfNNj.js","/assets/index-BIjH9Ptd.js","/assets/index-Bn9WkYPa.js","/assets/index-COZGYy33.js","/assets/index-D3oKO3Ml.js","/assets/index-DQ4glKlE.js","/assets/index-PlR4CDu_.css","/assets/infoDiagram-27XIBGKW-CzfSa4Um.js","/assets/init-Droxv5qN.js","/assets/input-CrXHzGyo.js","/assets/invite-accept-Bn-SLC3a.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-CAKJ3QAO.js","/assets/ishikawaDiagram-5VMMS53U-ukFGQTO4.js","/assets/journeyDiagram-3NMN7TZE-D7cOqv-W.js","/assets/kanban-definition-UXKFOSKX-CgtCKuvw.js","/assets/katex-BP62LGyG.js","/assets/label-aquIBvEe.js","/assets/lakehouse-feature-6kC_WOST.js","/assets/last-section-DGfa_gQc.js","/assets/layout-D1mzABOl.js","/assets/layout-fmEJlDIv.js","/assets/linear-DZwf2VXV.js","/assets/list-empty-state-ifUE_LP6.js","/assets/load-error-state-DhvuBhR8.js","/assets/marketing-page-D1vVo_GJ.js","/assets/master-8MBtpEx5.js","/assets/memory-IJf4U7Vp.js","/assets/mermaid.core-CXzPl5cY.js","/assets/messages-BLuEIYyi.js","/assets/messages-BdJFBsBg.js","/assets/messages-DZVjs-yS.js","/assets/messages-Dy3cFeLy.js","/assets/messages-jE3v85jg.js","/assets/messages-sUWkEyhz.js","/assets/migrate-DLT55eaP.js","/assets/mindmap-definition-YA3MSWOX-KTiL_U0N.js","/assets/mobile-slides-view-OdTueDNp.js","/assets/moderation-BjHHPD_8.js","/assets/modifiers.esm-98tBNtL4.js","/assets/newsreader-latin-ext-opsz-normal-BQn1nviT.woff2","/assets/newsreader-latin-opsz-normal-s-izfB6B.woff2","/assets/not-found-page-DA8kVccz.js","/assets/notes-detail-v1vlZqUe.js","/assets/notes-editor-engine-CpIhGdTg.js","/assets/notes-toolbar-BXsQjnzx.js","/assets/notes-zoom-DYWgQQ2p.js","/assets/nunito-latin-ext-wght-normal-CXYtwYOx.woff2","/assets/nunito-latin-wght-normal-BzFMHfZw.woff2","/assets/oauth-D5dc-CNQ.js","/assets/ordinal-Bx7-OfvU.js","/assets/page-CoLjs4Rj.js","/assets/page-D4xjZBka.js","/assets/page-D9aiYlOw.js","/assets/page-DN8pC2wC.js","/assets/page-Dm0C7YZy.js","/assets/page-title-CFL7oyR-.js","/assets/page-toLTvtfu.js","/assets/pdf-C_0zh_OI.js","/assets/pdf-actions-CDzvFsw4.js","/assets/pdf-nXyUEJ3F.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-Blf8V4Wj.js","/assets/pickers.messages-BXktZ-oF.js","/assets/pieDiagram-E7YTZNPT-BP0Aq8Bm.js","/assets/pivot-editor-panel-CYta_cxu.js","/assets/platform-CaLypjS1.js","/assets/popover-CL0H-7-A.js","/assets/pptx-actions-CZxZK9W5.js","/assets/pretendardvariable-dynamic-subset-DLraP7fJ.css","/assets/preview-surface-DV2BnQ7R.js","/assets/profile-card-BKo7cCen.js","/assets/public-templates-dJnzqBEZ.js","/assets/purify.es-Ca01d0Me.js","/assets/quadrantDiagram-AXDQQJYC-DOr41sKS.js","/assets/radio-group-CJAwKbCL.js","/assets/railroadDiagram-O6MQD6OU-DcKBpQ7w.js","/assets/report-Bqg4i9Nf.js","/assets/report-queue-CnNT-eXM.js","/assets/requirementDiagram-BXWQKSXE-BU_pwe4b.js","/assets/revision-preview-CvjazSc7.js","/assets/ruler-backdrop-dNn-BD80.js","/assets/sankeyDiagram-P5KCCOFB-FJOOcTig.js","/assets/scroll-behavior-D_AvwhBK.js","/assets/section-BfS1-tzX.js","/assets/section-head-CAdhjsv4.js","/assets/select-DgDU7nXg.js","/assets/send-to-chat-CdYwsVet.js","/assets/separator-B72WnVHV.js","/assets/sequenceDiagram-WJ2MYXX4-DLRxgdzG.js","/assets/shape-BqcLKcHl.js","/assets/shape-object-layer-Dn2TFLvv.js","/assets/share-card-sync-BpDcHTlO.js","/assets/share-links-BdWWRx0K.js","/assets/shared-document-CZ1-XWKv.js","/assets/sheet-core-D-3ca7FN.js","/assets/sheet-formula-eval-d_fRJ7nq.js","/assets/sheet-formula-parser-CS7I8-kr.js","/assets/sheet-import-actions-0r9L-6lc.js","/assets/sheet-view-CoiM2zfo.js","/assets/shortcuts-help-dialog-DZVyzE-G.js","/assets/side-panel-layout-Ciby6t5N.js","/assets/site-header-BmocEG-2.js","/assets/site-pages-2Axj0pKN.js","/assets/sizeCapture-INFHLROL-PeIVxfEx.js","/assets/skeleton-B_Dt_Dvs.js","/assets/slider-B9SuDC1G.js","/assets/slides-detail-DNsRiH9A.js","/assets/slides-editor-engine-BvCxVeCb.js","/assets/slides-fit-chip-z0Je6M5k.js","/assets/slides-image-input-B1t0hKLn.js","/assets/slides-view-BVXscd8n.js","/assets/slides-view-memory-Cb1LuWDc.js","/assets/slides.messages-HwyTBlHJ.js","/assets/stateDiagram-D77RDMKH-DXsl95M8.js","/assets/stateDiagram-v2-MP3YSRHH-COl3hd-r.js","/assets/string-BFjDnsmE.js","/assets/swimlanes-42K2YHIH-Bxd75ltf.js","/assets/swimlanesDiagram-VR7AAH4N-DI17jIzf.js","/assets/switch-DKQ4sYr1.js","/assets/table-DTARGTfX.js","/assets/table-grid-picker-DknhuB5b.js","/assets/tabs-D8XYgPtr.js","/assets/template-category-items-BSeYDTLW.js","/assets/template-gallery-CDgKHWJq.js","/assets/template-landing-1oGwIdRh.js","/assets/template-review-queue-BGG67HtV.js","/assets/text-edit-section-C-rrGJhK.js","/assets/textarea-DXO1UHYJ.js","/assets/theme-panel-DoEi-pPz.js","/assets/theme-toggle-CB50BsQq.js","/assets/thread-view-CUEfkgLX.js","/assets/thumbhash-CsVW79TV.js","/assets/thumbnails-BsbFt400.js","/assets/time-B571zDQa.js","/assets/timeline-definition-24CTP7MA-DX0H9GSu.js","/assets/toggle-DsA7YQK5.js","/assets/toolbar-BiaV9hbe.js","/assets/toolbar.messages-DOYc3JGY.js","/assets/trash-page-Bv76h1v-.js","/assets/unread-dot-DZNcr6Is.js","/assets/upload-kind-DoGD96I5.js","/assets/upload-panel-0piJNDR2.js","/assets/upload-queue-DncjyH1_.js","/assets/use-account-settings-CfgTxzBW.js","/assets/use-case-prompt-SFSasCxx.js","/assets/use-chat-LPIhYoUN.js","/assets/use-chat-badge-DVgllLU3.js","/assets/use-chat-stream-CJVTQXoF.js","/assets/use-coarse-pointer-DHZPRIzF.js","/assets/use-discussion-signal-DPBpjZW8.js","/assets/use-mobile-sheet-gestures-C33NJBO5.js","/assets/use-moderation-ByG8DSMR.js","/assets/use-object-layer-_pdZE0aR.js","/assets/use-presence-reporter-DsceV5mg.js","/assets/use-presence-updater-C5ypWlJd.js","/assets/use-record-views-CkUuSm3-.js","/assets/use-reveal-DrDEFx85.js","/assets/use-revision-history-RyMS4044.js","/assets/use-send-to-chat-Cy3dH86U.js","/assets/use-thumbnail-auto-capture-inrl-ZmP.js","/assets/use-view-analytics-K94tXHgf.js","/assets/use-workspace-members-C4JPgMwQ.js","/assets/use-workspace-nav-items-CJw_jhUb.js","/assets/vendor-app-Db34GHcj.js","/assets/vendor-jszip-CdbQgJ7R.js","/assets/vendor-react-BEmA41or.js","/assets/vendor-ui-bFyI2nFc.js","/assets/vendor-ui-history-BQWINAxK.js","/assets/vendor-yorkie-CO3APSRg.js","/assets/vennDiagram-4TSXK5OY-VecX4mO5.js","/assets/views-trend-chart-Bwlr7e98.js","/assets/wardleyDiagram-VM6X3IG4-foH_rJab.js","/assets/wb-button-DuSd2uEx.js","/assets/webhook-copy-B2mtNdum.js","/assets/webhook-detail-page-BCbc8mOK.js","/assets/webhooks-section-CvzN2gFt.js","/assets/workspace-analytics-BpHmdUG-.js","/assets/workspace-documents-CCq4T-9f.js","/assets/workspace-home-CKZNF0d5.js","/assets/workspace-settings-Cr9yd7hQ.js","/assets/workspace-templates-DGZo7jwX.js","/assets/xlsx-drawing-parser-LUrwSHSF.js","/assets/xychartDiagram-S5SC5T6Z-BH0k0nSQ.js","/assets/yield-C9CuY1wa.js","/assets/yorkie-array-remove-BnyGie5_.js","/assets/yorkie-board-store-BHMpW6EG.js","/assets/yorkie-doc-store-6DRfXhL-.js","/assets/yorkie-plain-BfQavlm2.js","/assets/yorkie-slides-store-BQoIEUSL.js","/assets/zoom-anchor-BMNJeIHf.js","/assets/zoom-control-Bjmb1LSL.js","/assets/zoom-labels-D4mixN-2.js","/assets/zoom-persistence-BbymST1l.js","/assets/zoom-toast-BIO2O8wE.js"]};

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
