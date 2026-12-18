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
const MANIFEST = {"version":"df132ab0ae4e9dad","base":"/","precache":["/assets/PrivateRoute-CMsKgvny.js","/assets/analytics-p7WCPtLn.js","/assets/chat-Cv1Fro6f.js","/assets/chat-live-CigEoS8q.js","/assets/index-BbvC1gjg.js","/assets/index-PlR4CDu_.css","/assets/ios-shell-CAKJ3QAO.js","/assets/messages-jE3v85jg.js","/assets/page-title-CFL7oyR-.js","/assets/use-account-settings-CfgTxzBW.js","/assets/use-chat-badge-CCkKrksb.js","/assets/use-chat-stream-CpHVGjGV.js","/assets/use-presence-reporter-DLgNAxjS.js","/assets/use-record-views-CXUyLEMq.js","/assets/use-view-analytics-CrPiIxMx.js","/assets/vendor-app-Db34GHcj.js","/assets/vendor-react-BEmA41or.js","/assets/vendor-ui-bFyI2nFc.js","/assets/vendor-yorkie-CVQcspOv.js"],"assets":["/assets/AuthorAvatar-CoEocCGi.js","/assets/CommentSidePanel-DeQlBiQq.js","/assets/CommentThreadCard-DN8CUgnO.js","/assets/IconAdjustmentsHorizontal-Cbka9VPL.js","/assets/IconAlertTriangle-DHw4XyQ0.js","/assets/IconAlignJustified-CsMV06Mz.js","/assets/IconArrowDown-tOgmga9u.js","/assets/IconArrowUp-D1lOMW-h.js","/assets/IconBorderAll-DQUSBOm2.js","/assets/IconBrush-BqGrjNZ9.js","/assets/IconCalendar-CNqEgeXN.js","/assets/IconChevronRight-Bd0HZqYg.js","/assets/IconChevronUp-DOZuCcqO.js","/assets/IconCopy-BDRilIBV.js","/assets/IconCut-Cty4tP-1.js","/assets/IconDots-BaHMOKDt.js","/assets/IconDotsVertical-BA_Ews1O.js","/assets/IconDownload-CW4GkDJJ.js","/assets/IconExternalLink-DR2dZraZ.js","/assets/IconEye-DJs53ztC.js","/assets/IconEyeOff-n7wxGLmH.js","/assets/IconHash-Bo7yEoeT.js","/assets/IconLetterT-B1uhKY7z.js","/assets/IconLink-Hxey86mF.js","/assets/IconList-CLFNO75C.js","/assets/IconListCheck-CDjkMmbM.js","/assets/IconLock-HOc5oLrB.js","/assets/IconMessagePlus-BzcAUgbB.js","/assets/IconPalette-Dps_x-jl.js","/assets/IconPencil-BoekxhrM.js","/assets/IconPhoto-CFwxM26z.js","/assets/IconPlayerPlay-TPYRGkcg.js","/assets/IconPlus-CcA-3OZr.js","/assets/IconRowInsertTop-C7X-wmBB.js","/assets/IconSearch-Bmy-GC-_.js","/assets/IconStrikethrough-KcoKtL1L.js","/assets/IconTable-M4Ro0qwA.js","/assets/IconTrash-BAXYvpH1.js","/assets/IconUser-B1V2KIRq.js","/assets/IconUserPlus-CY_gZCOH.js","/assets/IconUsers-DzKEg3g7.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-F0HJxJHq.js","/assets/PretendardVariable.subset.0-BHUkWNFR.woff2","/assets/PretendardVariable.subset.1-C-__qv6_.woff2","/assets/PretendardVariable.subset.10-DzSWztS8.woff2","/assets/PretendardVariable.subset.11-CqVmlKJn.woff2","/assets/PretendardVariable.subset.12-BHuZSgT0.woff2","/assets/PretendardVariable.subset.13-C42mj_j2.woff2","/assets/PretendardVariable.subset.14-Bl512uUX.woff2","/assets/PretendardVariable.subset.15-D04iXIE3.woff2","/assets/PretendardVariable.subset.16-BQUnS2GX.woff2","/assets/PretendardVariable.subset.17-BfZSA-Xc.woff2","/assets/PretendardVariable.subset.18-CwAxMC3C.woff2","/assets/PretendardVariable.subset.19-CJu4Zcdo.woff2","/assets/PretendardVariable.subset.2-dCZkyKLw.woff2","/assets/PretendardVariable.subset.20-Ig1-z3n5.woff2","/assets/PretendardVariable.subset.21-yKPEdLXC.woff2","/assets/PretendardVariable.subset.22-CSqxKoOs.woff2","/assets/PretendardVariable.subset.23-DK80wi0t.woff2","/assets/PretendardVariable.subset.24-CmkE8Q8D.woff2","/assets/PretendardVariable.subset.25-CsoWBIZB.woff2","/assets/PretendardVariable.subset.26-Sozl8dw8.woff2","/assets/PretendardVariable.subset.27-CT6nuW9L.woff2","/assets/PretendardVariable.subset.28-CpO0Y96p.woff2","/assets/PretendardVariable.subset.29-D6hjrUWm.woff2","/assets/PretendardVariable.subset.3-Dqw33sf4.woff2","/assets/PretendardVariable.subset.30-CWDM1c0J.woff2","/assets/PretendardVariable.subset.31-CdmyZ5mm.woff2","/assets/PretendardVariable.subset.32-CGnFWD2i.woff2","/assets/PretendardVariable.subset.33--0OT__YQ.woff2","/assets/PretendardVariable.subset.34-CaCS33Md.woff2","/assets/PretendardVariable.subset.35-DWFYRGLp.woff2","/assets/PretendardVariable.subset.36-Dn5IBRQB.woff2","/assets/PretendardVariable.subset.37-BD6FyOtY.woff2","/assets/PretendardVariable.subset.38-D4hu443z.woff2","/assets/PretendardVariable.subset.39-B_7wfth9.woff2","/assets/PretendardVariable.subset.4-Bvh2YGoc.woff2","/assets/PretendardVariable.subset.40-BDaOfdUe.woff2","/assets/PretendardVariable.subset.41-BUACvzZC.woff2","/assets/PretendardVariable.subset.42-Dp-5mnyL.woff2","/assets/PretendardVariable.subset.43-DHdpry7N.woff2","/assets/PretendardVariable.subset.44-qHopVhdd.woff2","/assets/PretendardVariable.subset.45-BniyRFfm.woff2","/assets/PretendardVariable.subset.46-BMRq7xC-.woff2","/assets/PretendardVariable.subset.47-B-cWO2pw.woff2","/assets/PretendardVariable.subset.48-Ct-fWrPO.woff2","/assets/PretendardVariable.subset.49-BblQVys9.woff2","/assets/PretendardVariable.subset.5-K_MNGNCe.woff2","/assets/PretendardVariable.subset.50-C8IyFH7L.woff2","/assets/PretendardVariable.subset.51-Bxd0gTAs.woff2","/assets/PretendardVariable.subset.52-CNgqKOOJ.woff2","/assets/PretendardVariable.subset.53-BSRnyb-u.woff2","/assets/PretendardVariable.subset.54-Dt2-cQkx.woff2","/assets/PretendardVariable.subset.55-jFgflYjX.woff2","/assets/PretendardVariable.subset.56-BwZdvJZQ.woff2","/assets/PretendardVariable.subset.57-BwFDg-Fs.woff2","/assets/PretendardVariable.subset.58-DlucQts_.woff2","/assets/PretendardVariable.subset.59-CMkWjhdo.woff2","/assets/PretendardVariable.subset.6-Bxhohlcm.woff2","/assets/PretendardVariable.subset.60-CeHezjjf.woff2","/assets/PretendardVariable.subset.61-PUuTnod4.woff2","/assets/PretendardVariable.subset.62-DGSAWCfb.woff2","/assets/PretendardVariable.subset.63-B35xsm4O.woff2","/assets/PretendardVariable.subset.64-CTbrgYF9.woff2","/assets/PretendardVariable.subset.65-B66rjuyf.woff2","/assets/PretendardVariable.subset.66-C3HqaDeY.woff2","/assets/PretendardVariable.subset.67-BmuXdlDy.woff2","/assets/PretendardVariable.subset.68-DS9B48d0.woff2","/assets/PretendardVariable.subset.69-YT16ymcp.woff2","/assets/PretendardVariable.subset.7-E2HaA55t.woff2","/assets/PretendardVariable.subset.70-BUXiAGMT.woff2","/assets/PretendardVariable.subset.71-DuPZj8us.woff2","/assets/PretendardVariable.subset.72-pYYGrEQR.woff2","/assets/PretendardVariable.subset.73-DMrK970F.woff2","/assets/PretendardVariable.subset.74-D4tQnymK.woff2","/assets/PretendardVariable.subset.75-CxKdrRNf.woff2","/assets/PretendardVariable.subset.76-DhPm2b_q.woff2","/assets/PretendardVariable.subset.77-DwaxqOC8.woff2","/assets/PretendardVariable.subset.78-DhqRbBzT.woff2","/assets/PretendardVariable.subset.79-XpoyPP38.woff2","/assets/PretendardVariable.subset.8-CRbJhhyA.woff2","/assets/PretendardVariable.subset.80-DsV9Qp_h.woff2","/assets/PretendardVariable.subset.81-BZzF9Hb3.woff2","/assets/PretendardVariable.subset.82-BgAHe30u.woff2","/assets/PretendardVariable.subset.83-DF-zBLLe.woff2","/assets/PretendardVariable.subset.84-Brb8EsYQ.woff2","/assets/PretendardVariable.subset.85-Byo_x2hf.woff2","/assets/PretendardVariable.subset.86-XG7lTN_6.woff2","/assets/PretendardVariable.subset.87-Lzui2vbK.woff2","/assets/PretendardVariable.subset.88-CqX6JSgh.woff2","/assets/PretendardVariable.subset.89-DOzqWPpX.woff2","/assets/PretendardVariable.subset.9-Btb3bmS6.woff2","/assets/PretendardVariable.subset.90-BF7RiZjm.woff2","/assets/PretendardVariable.subset.91-Csm0YNoH.woff2","/assets/PrivateRoute-CMsKgvny.js","/assets/abnfDiagram-VCTEODGH-Ddn9URke.js","/assets/alert-dialog-fTqkyWQ-.js","/assets/analytics-p7WCPtLn.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-CoM6hPMG.js","/assets/arc-CnYTr4ix.js","/assets/architectureDiagram-5GKGNRK7-XEwON7bt.js","/assets/avatar-CoKsI866.js","/assets/avatar-stack-BGY996j1.js","/assets/badge-DnQuC2B0.js","/assets/band-DWDnOvSL.js","/assets/band-numerics-B3PP9Sbe.js","/assets/bar-chart-renderer-DlqFSiIA.js","/assets/blockDiagram-I7D4REHJ-Cge4qHfi.js","/assets/board-detail-eK6t_JrR.js","/assets/board-document-o1vbmlrf.js","/assets/board-export-UD7nuNvp.js","/assets/board-follow-bridge-DRsDklkg.js","/assets/board-view-C-NPUbiV.js","/assets/brand-ground-CeqOwC_F.js","/assets/brand-notice-rBberdfA.js","/assets/c4Diagram-7LVT6UL2-nLD-tAqZ.js","/assets/channel-Sj3i0KZX.js","/assets/chart-DbKojWIT.js","/assets/chart-editor-panel-IE-2eQHI.js","/assets/chart-object-layer-B8QoYKpp.js","/assets/chat-Cv1Fro6f.js","/assets/chat-anchor-CGvecShj.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-live-CigEoS8q.js","/assets/chat-page-CHZ0qb41.js","/assets/chat-panel-BnGu4sZg.js","/assets/chat-panel-context-CLGJhNJY.js","/assets/chat-panel-slot-DeCc0cTt.js","/assets/checkbox-B8qMeuuF.js","/assets/chunk-2Q5K7J3B-4WDf8R0p.js","/assets/chunk-5VM5RSS4-C9H-W8DE.js","/assets/chunk-F27PBJKO-BnyjcboB.js","/assets/chunk-IMKFNOWR-BACjSuai.js","/assets/chunk-JWPE2WC7-CK6f9cxF.js","/assets/chunk-POPQ4Y6H-BRxle4Vz.js","/assets/chunk-SVP7TREG-D5hXjjnH.js","/assets/chunk-TICWLB2K-1-R1afxq.js","/assets/chunk-XXDRQBXY-DYtj72iH.js","/assets/classDiagram-ZZMXUADV-DfFVdhDH.js","/assets/classDiagram-v2-VYDZK3BY-Cl5rf9L8.js","/assets/code-language-packs--XRginWW.js","/assets/color-swatch-button-DFuZsbOU.js","/assets/conditional-format-panel-D8KIbdXX.js","/assets/consent-page-U9iV9U1g.js","/assets/context-menu-BxOwasW3.js","/assets/copy-demo-page-_eVnTbe9.js","/assets/cose-bilkent-JH36ORCC-D65HgAQT.js","/assets/custom-emoji-dialog-vyBpiqU6.js","/assets/cynefin-OW5HDTMX-C511AqZk.js","/assets/cynefinDiagram-5FMLGOSQ-BD9Cf3Hz.js","/assets/cytoscape.esm-D9Mcg2lA.js","/assets/dagre-GXQ25YYZ-Bm0p5Uuj.js","/assets/data-validation-panel-C_xBI1It.js","/assets/datasource-dialog-C8w-V4go.js","/assets/datasource-selector-BwvW2RRb.js","/assets/datasource-view-CIg1J7L0.js","/assets/datasource.messages-Ccdi5zkO.js","/assets/datasources-C2GtX_bC.js","/assets/date-cell-D-CxnxRQ.js","/assets/date-format-preference-B_dPS0cp.js","/assets/default-light-DZXY6nGa.js","/assets/defaultLocale-BZIz655y.js","/assets/diagram-S7CK7UJ4-C8e1FaHf.js","/assets/diagram-UQ7AKVKN-CKkpYkM4.js","/assets/diagram-VSXAHHWV-CfrOp_KV.js","/assets/diagram-VX7I27RA-Czixkjoc.js","/assets/diagram-Z3DM3KII-BYNPbE4z.js","/assets/docs-detail-DzIduUrK.js","/assets/docs-formatting-toolbar-BSYG3bK3.js","/assets/document-analytics-BpmsuC84.js","/assets/document-detail-ChtnZfcM.js","/assets/document-link-ri4FCBcI.js","/assets/document-list-CfcINvqN.js","/assets/document-list-utils-CFEF3c_q.js","/assets/document-thumbnail--Axz4eNM.js","/assets/document-type-meta-Wtho2sba.js","/assets/documents-S1nBtyCi.js","/assets/docx-actions-BHkWc-7a.js","/assets/dropdown-menu-wO3rWr_n.js","/assets/ebnfDiagram-PWID7BFC-DAavCJaC.js","/assets/editorial-DETxKE4S.css","/assets/emoji-glyph-DP8chQ-3.js","/assets/emoji-picker-CIvEvoRU.js","/assets/emoji.messages-CNNU_Qx_.js","/assets/en_US-Bx_CZPNn.js","/assets/en_US-PKpKdhgx.js","/assets/erDiagram-RLTQ6QDP-3HrPHtJ_.js","/assets/export-utils-C9LXpT78.js","/assets/file-detail-DDGVhF7e.js","/assets/file-meta-DTr7kGeL.js","/assets/files-DH_FQCXH.js","/assets/fit-to-content-DCh1L0YH.js","/assets/flowDiagram-HODETNUW-BUgZ0Bvu.js","/assets/folders-CB0W7rwN.js","/assets/font-catalog.full-DzvK5r0l.js","/assets/font-files.data-D2m3O4ya.js","/assets/font-size-picker-DPTLKKSl.js","/assets/footer-KF-PY2z0.js","/assets/form-detail-DyTyoHc1.js","/assets/form-renderer-B4I5Vw93.js","/assets/form-respond-page-BOxlxsWs.js","/assets/form-responses-tab-CvoBL9yV.js","/assets/format-DG-99xs9.js","/assets/friendly-BUsWpCOT.css","/assets/ganttDiagram-EL5Y4UJY-DVnelT_u.js","/assets/generic-file-view-CK7i4S6j.js","/assets/gitGraphDiagram-WWUBYQGX-DYgAnIRS.js","/assets/gowun-batang-korean-400-normal-B01U8-a5.woff2","/assets/gowun-batang-korean-700-normal-CH9Iz3IW.woff2","/assets/gowun-dodum-korean-400-normal-kyfibGs5.woff2","/assets/group-channels-3q-ZTaIc.js","/assets/history-panel-lazy-H_FIVxyG.js","/assets/history-panel-qkvm1bXd.js","/assets/image-cache-D2xwFntq.js","/assets/image-object-layer-VE0-ew1e.js","/assets/image-upload-CH7A76Zl.js","/assets/index-BHv5AOLn.js","/assets/index-BbvC1gjg.js","/assets/index-DQ4glKlE.js","/assets/index-Dukntlkz.js","/assets/index-PlR4CDu_.css","/assets/index-iIdZdj4_.js","/assets/infoDiagram-27XIBGKW-CzfSa4Um.js","/assets/init-Droxv5qN.js","/assets/input-BYgQS4QN.js","/assets/invite-accept-D_x2_4CB.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-CAKJ3QAO.js","/assets/ishikawaDiagram-5VMMS53U-ukFGQTO4.js","/assets/journeyDiagram-3NMN7TZE-D7cOqv-W.js","/assets/kanban-definition-UXKFOSKX-CgtCKuvw.js","/assets/katex-BP62LGyG.js","/assets/label-ClkGBvs6.js","/assets/lakehouse-feature-CZBIXwcY.js","/assets/last-section-DGfa_gQc.js","/assets/layout-D1mzABOl.js","/assets/layout-fmEJlDIv.js","/assets/linear-DZwf2VXV.js","/assets/list-empty-state-WyhOCWzo.js","/assets/load-error-state-Z-ncCs6e.js","/assets/marketing-page-B0TyS3xV.js","/assets/master-8MBtpEx5.js","/assets/memory-IJf4U7Vp.js","/assets/mermaid.core-CXzPl5cY.js","/assets/messages-BdJFBsBg.js","/assets/messages-DZVjs-yS.js","/assets/messages-Dy3cFeLy.js","/assets/messages-jE3v85jg.js","/assets/messages-prTvralH.js","/assets/messages-sUWkEyhz.js","/assets/migrate-DLT55eaP.js","/assets/mindmap-definition-YA3MSWOX-KTiL_U0N.js","/assets/mobile-slides-view-BMlc2WDf.js","/assets/moderation-BYnFa8A-.js","/assets/modifiers.esm-98tBNtL4.js","/assets/newsreader-latin-ext-opsz-normal-BQn1nviT.woff2","/assets/newsreader-latin-opsz-normal-s-izfB6B.woff2","/assets/not-found-page-DpsIdfqW.js","/assets/notes-detail-9R_Z9KXj.js","/assets/notes-editor-engine-CpIhGdTg.js","/assets/notes-toolbar-BkbEXvT8.js","/assets/notes-zoom-DoHLACHr.js","/assets/nunito-latin-ext-wght-normal-CXYtwYOx.woff2","/assets/nunito-latin-wght-normal-BzFMHfZw.woff2","/assets/oauth-Cu_sQka4.js","/assets/ordinal-Bx7-OfvU.js","/assets/page-BcD4eSwv.js","/assets/page-CLJoRC3-.js","/assets/page-CWi5HKaN.js","/assets/page-Cou2fGZ8.js","/assets/page-DN8pC2wC.js","/assets/page-Dd4GFCmS.js","/assets/page-title-CFL7oyR-.js","/assets/pdf-C_0zh_OI.js","/assets/pdf-actions-BaICP_jr.js","/assets/pdf-nXyUEJ3F.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-Blf8V4Wj.js","/assets/pickers.messages-BXktZ-oF.js","/assets/pieDiagram-E7YTZNPT-BP0Aq8Bm.js","/assets/pivot-editor-panel-CZLhZtcc.js","/assets/platform-CaLypjS1.js","/assets/popover-D_1wAVqR.js","/assets/pptx-actions-CSV_nlxF.js","/assets/pretendardvariable-dynamic-subset-DLraP7fJ.css","/assets/preview-surface-C9vrohMK.js","/assets/profile-card-CdKmWbHQ.js","/assets/public-templates-0PEZHUTK.js","/assets/purify.es-Ca01d0Me.js","/assets/quadrantDiagram-AXDQQJYC-DOr41sKS.js","/assets/radio-group-BnMBJXPM.js","/assets/railroadDiagram-O6MQD6OU-DcKBpQ7w.js","/assets/report-Bqg4i9Nf.js","/assets/report-queue-BMwePD88.js","/assets/requirementDiagram-BXWQKSXE-BU_pwe4b.js","/assets/revision-preview-21kxhyQz.js","/assets/ruler-backdrop-DkDT6CB-.js","/assets/sankeyDiagram-P5KCCOFB-FJOOcTig.js","/assets/scroll-behavior-D_AvwhBK.js","/assets/section-BfS1-tzX.js","/assets/section-head-BFKf1P_I.js","/assets/select-K3zdm-iJ.js","/assets/send-to-chat-CdYwsVet.js","/assets/separator-uEpSX79A.js","/assets/sequenceDiagram-WJ2MYXX4-DLRxgdzG.js","/assets/shape-BqcLKcHl.js","/assets/shape-object-layer-C9z2vs7T.js","/assets/share-card-sync-Dh0avdfs.js","/assets/share-links-ByG-5ovF.js","/assets/shared-document-CEiyk743.js","/assets/sheet-core-D-3ca7FN.js","/assets/sheet-formula-eval-d_fRJ7nq.js","/assets/sheet-formula-parser-CS7I8-kr.js","/assets/sheet-import-actions-D3ybHZyv.js","/assets/sheet-view-BTgopZsI.js","/assets/shortcuts-help-dialog-CtGKXoZx.js","/assets/side-panel-layout-C8oJgdJ-.js","/assets/site-header-D-2Y2ukg.js","/assets/site-pages-2Axj0pKN.js","/assets/sizeCapture-INFHLROL-PeIVxfEx.js","/assets/skeleton-CJSg9-jk.js","/assets/slider-DwKeh4Yd.js","/assets/slides-detail-DRV7QB03.js","/assets/slides-editor-engine-BvCxVeCb.js","/assets/slides-fit-chip-Dw3BWpcv.js","/assets/slides-image-input-GFbGOIK0.js","/assets/slides-view-DN_5pJyX.js","/assets/slides-view-memory-DuZ2LB6J.js","/assets/slides.messages-HwyTBlHJ.js","/assets/stateDiagram-D77RDMKH-DXsl95M8.js","/assets/stateDiagram-v2-MP3YSRHH-COl3hd-r.js","/assets/string-BFjDnsmE.js","/assets/swimlanes-42K2YHIH-Bxd75ltf.js","/assets/swimlanesDiagram-VR7AAH4N-DI17jIzf.js","/assets/switch-Dz8uBptT.js","/assets/table-BLo-ovgD.js","/assets/table-grid-picker-DknhuB5b.js","/assets/tabs-BFiGOIkt.js","/assets/template-category-items-BKjB2FbG.js","/assets/template-gallery-B7mxUDbv.js","/assets/template-landing-BhYpAg7i.js","/assets/template-review-queue--5Ls2nm6.js","/assets/text-edit-section-qlxZUN1w.js","/assets/textarea-B6zUbWUs.js","/assets/theme-panel-e-I5Vz2m.js","/assets/theme-toggle-Cyc0DJtC.js","/assets/thread-view-D9YHYg6E.js","/assets/thumbhash-CsVW79TV.js","/assets/thumbnails-CKxdav8z.js","/assets/time-B571zDQa.js","/assets/timeline-definition-24CTP7MA-DX0H9GSu.js","/assets/toggle-D3MrNeM-.js","/assets/toolbar-DqKDz5Wx.js","/assets/toolbar.messages-DOYc3JGY.js","/assets/trash-page-CsjUq_PV.js","/assets/unread-dot-jkonLU5u.js","/assets/upload-kind-DoGD96I5.js","/assets/upload-panel-DW5xhFa4.js","/assets/upload-queue-GqM2Rfv2.js","/assets/use-account-settings-CfgTxzBW.js","/assets/use-case-prompt-G31UnFAp.js","/assets/use-chat-D-Td1X-o.js","/assets/use-chat-badge-CCkKrksb.js","/assets/use-chat-stream-CpHVGjGV.js","/assets/use-coarse-pointer-DHZPRIzF.js","/assets/use-discussion-signal-Bu4vrXIm.js","/assets/use-mobile-sheet-gestures-C3agumHy.js","/assets/use-moderation-BC2FfVha.js","/assets/use-object-layer-_pdZE0aR.js","/assets/use-presence-reporter-DLgNAxjS.js","/assets/use-presence-updater-D02ZXA1X.js","/assets/use-record-views-CXUyLEMq.js","/assets/use-reveal-BLP65ASs.js","/assets/use-revision-history-CqxXocMf.js","/assets/use-send-to-chat-DMExMf6T.js","/assets/use-thumbnail-auto-capture-epojCGmU.js","/assets/use-view-analytics-CrPiIxMx.js","/assets/use-workspace-members-CA0MdNWV.js","/assets/use-workspace-nav-items-DTfo399n.js","/assets/vendor-app-Db34GHcj.js","/assets/vendor-jszip-CdbQgJ7R.js","/assets/vendor-react-BEmA41or.js","/assets/vendor-ui-bFyI2nFc.js","/assets/vendor-ui-history-BQWINAxK.js","/assets/vendor-yorkie-CVQcspOv.js","/assets/vennDiagram-4TSXK5OY-VecX4mO5.js","/assets/views-trend-chart-fcPRGTOj.js","/assets/wardleyDiagram-VM6X3IG4-foH_rJab.js","/assets/wb-button-CXjXbbIj.js","/assets/webhook-copy-DZjiv2kc.js","/assets/webhook-detail-page-De38q-Zp.js","/assets/webhooks-section-Bgfs5BBw.js","/assets/workspace-analytics-Hh5jUYc0.js","/assets/workspace-documents-BP8Qo8Ou.js","/assets/workspace-home-DMDMeFT1.js","/assets/workspace-settings-DIwPqxr_.js","/assets/workspace-templates-T2b9l0JC.js","/assets/xlsx-drawing-parser-LUrwSHSF.js","/assets/xychartDiagram-S5SC5T6Z-BH0k0nSQ.js","/assets/yield-C9CuY1wa.js","/assets/yorkie-array-remove-BnyGie5_.js","/assets/yorkie-board-store-BHMpW6EG.js","/assets/yorkie-doc-store-B3KCvGFM.js","/assets/yorkie-plain-BfQavlm2.js","/assets/yorkie-slides-store-BQoIEUSL.js","/assets/zoom-anchor-BMNJeIHf.js","/assets/zoom-control-DNXN8Uby.js","/assets/zoom-labels-D4mixN-2.js","/assets/zoom-persistence-DZeS6hlt.js","/assets/zoom-toast-DffBYZ-B.js"]};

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
