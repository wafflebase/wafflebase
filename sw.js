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
const MANIFEST = {"version":"425300eab2fe78c5","base":"/","precache":["/assets/PrivateRoute-B9E6vXfW.js","/assets/analytics-Sx4cBzpt.js","/assets/chat-BdYwzcn1.js","/assets/chat-live-BL6gzSrU.js","/assets/index-PlR4CDu_.css","/assets/index-jE2xjhga.js","/assets/ios-shell-CAKJ3QAO.js","/assets/messages-jE3v85jg.js","/assets/page-title-CFL7oyR-.js","/assets/use-account-settings-CfgTxzBW.js","/assets/use-chat-badge-CakA6h86.js","/assets/use-chat-stream-DY0cMiq1.js","/assets/use-presence-reporter-C46dEe6f.js","/assets/use-record-views-C1Qkq7xC.js","/assets/use-view-analytics-Qx97jqIM.js","/assets/vendor-app-Db34GHcj.js","/assets/vendor-react-BEmA41or.js","/assets/vendor-ui-bFyI2nFc.js","/assets/vendor-yorkie-CO3APSRg.js"],"assets":["/assets/AuthorAvatar-Dz9ug2qW.js","/assets/CommentSidePanel-Cy4DswHh.js","/assets/CommentThreadCard-CrT-IV5P.js","/assets/IconAdjustmentsHorizontal-CwQshfQ0.js","/assets/IconAlertTriangle-BfPwKfdF.js","/assets/IconAlignJustified-C2oLTzWN.js","/assets/IconArrowDown-C0xcxiaf.js","/assets/IconArrowUp-BKrX1v4P.js","/assets/IconBorderAll-BPl4zx1J.js","/assets/IconBrush-DPgC0qHS.js","/assets/IconCalendar-C-FD0c4e.js","/assets/IconChevronRight-DpqnN8A5.js","/assets/IconChevronUp-nigwl3kC.js","/assets/IconCopy-Cnhng6tL.js","/assets/IconCut-DpumDo7V.js","/assets/IconDots-C5Jxa2Yb.js","/assets/IconDotsVertical-BW1Somim.js","/assets/IconDownload-BwcGXo0w.js","/assets/IconExternalLink-CcSXVbcm.js","/assets/IconEye-DcY0LuKr.js","/assets/IconEyeOff-Ch4xzSEn.js","/assets/IconHash-zbIAMr8c.js","/assets/IconLetterT-gpl2RAHZ.js","/assets/IconLink-DrmO-v1U.js","/assets/IconList-Dy9vSidC.js","/assets/IconListCheck-BOr1D-ik.js","/assets/IconLock-BBwtPnBo.js","/assets/IconMessagePlus-Tm8_X3i8.js","/assets/IconPalette-BC_wENiI.js","/assets/IconPencil-CjN-arPP.js","/assets/IconPhoto-CvXDjeqz.js","/assets/IconPlayerPlay-BWetvUph.js","/assets/IconPlus-BBlXQgHi.js","/assets/IconRowInsertTop-CJZLZQKN.js","/assets/IconSearch-Bfo8zc5e.js","/assets/IconStrikethrough-B1fGA9hx.js","/assets/IconTable-TU9iEpDE.js","/assets/IconTrash-DdGVCvv6.js","/assets/IconUser-oeuRCw8N.js","/assets/IconUserPlus-DHiZpi8D.js","/assets/IconUsers-CBP64WCB.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-C4AAqpQ6.js","/assets/PretendardVariable.subset.0-BHUkWNFR.woff2","/assets/PretendardVariable.subset.1-C-__qv6_.woff2","/assets/PretendardVariable.subset.10-DzSWztS8.woff2","/assets/PretendardVariable.subset.11-CqVmlKJn.woff2","/assets/PretendardVariable.subset.12-BHuZSgT0.woff2","/assets/PretendardVariable.subset.13-C42mj_j2.woff2","/assets/PretendardVariable.subset.14-Bl512uUX.woff2","/assets/PretendardVariable.subset.15-D04iXIE3.woff2","/assets/PretendardVariable.subset.16-BQUnS2GX.woff2","/assets/PretendardVariable.subset.17-BfZSA-Xc.woff2","/assets/PretendardVariable.subset.18-CwAxMC3C.woff2","/assets/PretendardVariable.subset.19-CJu4Zcdo.woff2","/assets/PretendardVariable.subset.2-dCZkyKLw.woff2","/assets/PretendardVariable.subset.20-Ig1-z3n5.woff2","/assets/PretendardVariable.subset.21-yKPEdLXC.woff2","/assets/PretendardVariable.subset.22-CSqxKoOs.woff2","/assets/PretendardVariable.subset.23-DK80wi0t.woff2","/assets/PretendardVariable.subset.24-CmkE8Q8D.woff2","/assets/PretendardVariable.subset.25-CsoWBIZB.woff2","/assets/PretendardVariable.subset.26-Sozl8dw8.woff2","/assets/PretendardVariable.subset.27-CT6nuW9L.woff2","/assets/PretendardVariable.subset.28-CpO0Y96p.woff2","/assets/PretendardVariable.subset.29-D6hjrUWm.woff2","/assets/PretendardVariable.subset.3-Dqw33sf4.woff2","/assets/PretendardVariable.subset.30-CWDM1c0J.woff2","/assets/PretendardVariable.subset.31-CdmyZ5mm.woff2","/assets/PretendardVariable.subset.32-CGnFWD2i.woff2","/assets/PretendardVariable.subset.33--0OT__YQ.woff2","/assets/PretendardVariable.subset.34-CaCS33Md.woff2","/assets/PretendardVariable.subset.35-DWFYRGLp.woff2","/assets/PretendardVariable.subset.36-Dn5IBRQB.woff2","/assets/PretendardVariable.subset.37-BD6FyOtY.woff2","/assets/PretendardVariable.subset.38-D4hu443z.woff2","/assets/PretendardVariable.subset.39-B_7wfth9.woff2","/assets/PretendardVariable.subset.4-Bvh2YGoc.woff2","/assets/PretendardVariable.subset.40-BDaOfdUe.woff2","/assets/PretendardVariable.subset.41-BUACvzZC.woff2","/assets/PretendardVariable.subset.42-Dp-5mnyL.woff2","/assets/PretendardVariable.subset.43-DHdpry7N.woff2","/assets/PretendardVariable.subset.44-qHopVhdd.woff2","/assets/PretendardVariable.subset.45-BniyRFfm.woff2","/assets/PretendardVariable.subset.46-BMRq7xC-.woff2","/assets/PretendardVariable.subset.47-B-cWO2pw.woff2","/assets/PretendardVariable.subset.48-Ct-fWrPO.woff2","/assets/PretendardVariable.subset.49-BblQVys9.woff2","/assets/PretendardVariable.subset.5-K_MNGNCe.woff2","/assets/PretendardVariable.subset.50-C8IyFH7L.woff2","/assets/PretendardVariable.subset.51-Bxd0gTAs.woff2","/assets/PretendardVariable.subset.52-CNgqKOOJ.woff2","/assets/PretendardVariable.subset.53-BSRnyb-u.woff2","/assets/PretendardVariable.subset.54-Dt2-cQkx.woff2","/assets/PretendardVariable.subset.55-jFgflYjX.woff2","/assets/PretendardVariable.subset.56-BwZdvJZQ.woff2","/assets/PretendardVariable.subset.57-BwFDg-Fs.woff2","/assets/PretendardVariable.subset.58-DlucQts_.woff2","/assets/PretendardVariable.subset.59-CMkWjhdo.woff2","/assets/PretendardVariable.subset.6-Bxhohlcm.woff2","/assets/PretendardVariable.subset.60-CeHezjjf.woff2","/assets/PretendardVariable.subset.61-PUuTnod4.woff2","/assets/PretendardVariable.subset.62-DGSAWCfb.woff2","/assets/PretendardVariable.subset.63-B35xsm4O.woff2","/assets/PretendardVariable.subset.64-CTbrgYF9.woff2","/assets/PretendardVariable.subset.65-B66rjuyf.woff2","/assets/PretendardVariable.subset.66-C3HqaDeY.woff2","/assets/PretendardVariable.subset.67-BmuXdlDy.woff2","/assets/PretendardVariable.subset.68-DS9B48d0.woff2","/assets/PretendardVariable.subset.69-YT16ymcp.woff2","/assets/PretendardVariable.subset.7-E2HaA55t.woff2","/assets/PretendardVariable.subset.70-BUXiAGMT.woff2","/assets/PretendardVariable.subset.71-DuPZj8us.woff2","/assets/PretendardVariable.subset.72-pYYGrEQR.woff2","/assets/PretendardVariable.subset.73-DMrK970F.woff2","/assets/PretendardVariable.subset.74-D4tQnymK.woff2","/assets/PretendardVariable.subset.75-CxKdrRNf.woff2","/assets/PretendardVariable.subset.76-DhPm2b_q.woff2","/assets/PretendardVariable.subset.77-DwaxqOC8.woff2","/assets/PretendardVariable.subset.78-DhqRbBzT.woff2","/assets/PretendardVariable.subset.79-XpoyPP38.woff2","/assets/PretendardVariable.subset.8-CRbJhhyA.woff2","/assets/PretendardVariable.subset.80-DsV9Qp_h.woff2","/assets/PretendardVariable.subset.81-BZzF9Hb3.woff2","/assets/PretendardVariable.subset.82-BgAHe30u.woff2","/assets/PretendardVariable.subset.83-DF-zBLLe.woff2","/assets/PretendardVariable.subset.84-Brb8EsYQ.woff2","/assets/PretendardVariable.subset.85-Byo_x2hf.woff2","/assets/PretendardVariable.subset.86-XG7lTN_6.woff2","/assets/PretendardVariable.subset.87-Lzui2vbK.woff2","/assets/PretendardVariable.subset.88-CqX6JSgh.woff2","/assets/PretendardVariable.subset.89-DOzqWPpX.woff2","/assets/PretendardVariable.subset.9-Btb3bmS6.woff2","/assets/PretendardVariable.subset.90-BF7RiZjm.woff2","/assets/PretendardVariable.subset.91-Csm0YNoH.woff2","/assets/PrivateRoute-B9E6vXfW.js","/assets/abnfDiagram-VCTEODGH-Ddn9URke.js","/assets/alert-dialog-CEOIZH8M.js","/assets/analytics-Sx4cBzpt.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-I1DAWAfJ.js","/assets/arc-CnYTr4ix.js","/assets/architectureDiagram-5GKGNRK7-XEwON7bt.js","/assets/avatar-WPN1Na0h.js","/assets/avatar-stack-CcNiU00m.js","/assets/badge-9clpswRi.js","/assets/band-DWDnOvSL.js","/assets/band-numerics-B3PP9Sbe.js","/assets/bar-chart-renderer-CIsUzNPQ.js","/assets/blockDiagram-I7D4REHJ-Cge4qHfi.js","/assets/board-detail-BtFuOVf9.js","/assets/board-document-o1vbmlrf.js","/assets/board-export-CQViq7iX.js","/assets/board-follow-bridge-DRsDklkg.js","/assets/board-view-7n2Jp2-H.js","/assets/brand-ground-CeqOwC_F.js","/assets/brand-notice-rBberdfA.js","/assets/c4Diagram-7LVT6UL2-nLD-tAqZ.js","/assets/channel-Sj3i0KZX.js","/assets/chart-DqQgNVku.js","/assets/chart-editor-panel-dJl2sYIH.js","/assets/chart-object-layer-CQJmhI0-.js","/assets/chat-BdYwzcn1.js","/assets/chat-anchor-B8a7O7eO.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-live-BL6gzSrU.js","/assets/chat-page-DgktW1AV.js","/assets/chat-panel-CbpGOJFM.js","/assets/chat-panel-context-CQmj-G8V.js","/assets/chat-panel-slot-D2uO1Km4.js","/assets/checkbox-_7sD--of.js","/assets/chunk-2Q5K7J3B-4WDf8R0p.js","/assets/chunk-5VM5RSS4-C9H-W8DE.js","/assets/chunk-F27PBJKO-BnyjcboB.js","/assets/chunk-IMKFNOWR-BACjSuai.js","/assets/chunk-JWPE2WC7-CK6f9cxF.js","/assets/chunk-POPQ4Y6H-BRxle4Vz.js","/assets/chunk-SVP7TREG-D5hXjjnH.js","/assets/chunk-TICWLB2K-1-R1afxq.js","/assets/chunk-XXDRQBXY-DYtj72iH.js","/assets/classDiagram-ZZMXUADV-DfFVdhDH.js","/assets/classDiagram-v2-VYDZK3BY-Cl5rf9L8.js","/assets/code-language-packs--XRginWW.js","/assets/color-swatch-button-CvRzVihl.js","/assets/conditional-format-panel-Bg3yh1QX.js","/assets/consent-page-B9koYVAr.js","/assets/context-menu-DLxpJJG5.js","/assets/copy-demo-page-CJT4ITbT.js","/assets/cose-bilkent-JH36ORCC-D65HgAQT.js","/assets/custom-emoji-dialog-BQLMEXvi.js","/assets/cynefin-OW5HDTMX-C511AqZk.js","/assets/cynefinDiagram-5FMLGOSQ-BD9Cf3Hz.js","/assets/cytoscape.esm-D9Mcg2lA.js","/assets/dagre-GXQ25YYZ-Bm0p5Uuj.js","/assets/data-validation-panel-Bd8MZo39.js","/assets/datasource-dialog-DDABByX5.js","/assets/datasource-selector-rHK56NZm.js","/assets/datasource-view-DUgSqzWt.js","/assets/datasource.messages-Ccdi5zkO.js","/assets/datasources-BbfjogI_.js","/assets/date-cell-9x-yAFmg.js","/assets/date-format-preference-B_dPS0cp.js","/assets/default-light-DZXY6nGa.js","/assets/defaultLocale-BZIz655y.js","/assets/diagram-S7CK7UJ4-C8e1FaHf.js","/assets/diagram-UQ7AKVKN-CKkpYkM4.js","/assets/diagram-VSXAHHWV-CfrOp_KV.js","/assets/diagram-VX7I27RA-Czixkjoc.js","/assets/diagram-Z3DM3KII-BYNPbE4z.js","/assets/docs-detail-BCH2wEp_.js","/assets/docs-formatting-toolbar-BlbIGzR1.js","/assets/document-analytics-gT7EBZ6T.js","/assets/document-detail-zJd1w0Md.js","/assets/document-link-B5jeUGvE.js","/assets/document-list-4DRM4Dtt.js","/assets/document-list-utils-DN3RxQE_.js","/assets/document-thumbnail-DQj1iWan.js","/assets/document-type-meta-CVFV26nc.js","/assets/documents-BbovoYzq.js","/assets/docx-actions-DRnEgFqm.js","/assets/dropdown-menu-BQ0bd0-v.js","/assets/ebnfDiagram-PWID7BFC-DAavCJaC.js","/assets/editorial-DETxKE4S.css","/assets/emoji-glyph-BAhlmLQo.js","/assets/emoji-picker-Dg7LiVQq.js","/assets/emoji.messages-CNNU_Qx_.js","/assets/en_US-Bx_CZPNn.js","/assets/en_US-PKpKdhgx.js","/assets/erDiagram-RLTQ6QDP-3HrPHtJ_.js","/assets/export-utils-Czs1jgYz.js","/assets/file-detail-B5Pf9iib.js","/assets/file-meta-DTr7kGeL.js","/assets/files-_l-eOxr1.js","/assets/fit-to-content-DCh1L0YH.js","/assets/flowDiagram-HODETNUW-BUgZ0Bvu.js","/assets/folders-5kQBIbkF.js","/assets/font-catalog.full-DzvK5r0l.js","/assets/font-files.data-D2m3O4ya.js","/assets/font-size-picker-g62l_lfM.js","/assets/footer-CKQBErpq.js","/assets/form-detail-hw-Jmhsy.js","/assets/form-renderer-DVrA6Tat.js","/assets/form-respond-page-CmjDA0E1.js","/assets/form-responses-tab-BbJd6h-i.js","/assets/format-DOizk7A0.js","/assets/friendly-BUsWpCOT.css","/assets/ganttDiagram-EL5Y4UJY-DVnelT_u.js","/assets/generic-file-view-QXgRgA5E.js","/assets/gitGraphDiagram-WWUBYQGX-DYgAnIRS.js","/assets/gowun-batang-korean-400-normal-B01U8-a5.woff2","/assets/gowun-batang-korean-700-normal-CH9Iz3IW.woff2","/assets/gowun-dodum-korean-400-normal-kyfibGs5.woff2","/assets/group-channels-3q-ZTaIc.js","/assets/history-panel-aH2bKrtw.js","/assets/history-panel-lazy-BaChLM8Q.js","/assets/image-cache-D2xwFntq.js","/assets/image-object-layer-VE0-ew1e.js","/assets/image-upload-WbLC8j8X.js","/assets/index-BUfJchxz.js","/assets/index-CkA_tRoX.js","/assets/index-DQ4glKlE.js","/assets/index-DdxRM_Zm.js","/assets/index-PlR4CDu_.css","/assets/index-jE2xjhga.js","/assets/infoDiagram-27XIBGKW-CzfSa4Um.js","/assets/init-Droxv5qN.js","/assets/input-BUoBBbsp.js","/assets/invite-accept-DJ2g0wVX.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-CAKJ3QAO.js","/assets/ishikawaDiagram-5VMMS53U-ukFGQTO4.js","/assets/journeyDiagram-3NMN7TZE-D7cOqv-W.js","/assets/kanban-definition-UXKFOSKX-CgtCKuvw.js","/assets/katex-BP62LGyG.js","/assets/label-Bp7tcOGJ.js","/assets/lakehouse-feature-DYfZGF2V.js","/assets/last-section-DGfa_gQc.js","/assets/layout-D1mzABOl.js","/assets/layout-fmEJlDIv.js","/assets/linear-DZwf2VXV.js","/assets/list-empty-state-CpsoMR7S.js","/assets/load-error-state-DTUm8bTM.js","/assets/marketing-page-DgpDABAr.js","/assets/master-8MBtpEx5.js","/assets/memory-IJf4U7Vp.js","/assets/mermaid.core-CXzPl5cY.js","/assets/messages-BdJFBsBg.js","/assets/messages-CWbyz9iJ.js","/assets/messages-DZVjs-yS.js","/assets/messages-Dy3cFeLy.js","/assets/messages-jE3v85jg.js","/assets/messages-sUWkEyhz.js","/assets/migrate-DLT55eaP.js","/assets/mindmap-definition-YA3MSWOX-KTiL_U0N.js","/assets/mobile-slides-view-3l7UAj0d.js","/assets/moderation-Bpx3LYOc.js","/assets/modifiers.esm-98tBNtL4.js","/assets/newsreader-latin-ext-opsz-normal-BQn1nviT.woff2","/assets/newsreader-latin-opsz-normal-s-izfB6B.woff2","/assets/not-found-page-Bybodpmj.js","/assets/notes-detail-DrB-B5Yc.js","/assets/notes-editor-engine-CpIhGdTg.js","/assets/notes-toolbar-CgRr3EKC.js","/assets/notes-zoom-BDMpy3kK.js","/assets/nunito-latin-ext-wght-normal-CXYtwYOx.woff2","/assets/nunito-latin-wght-normal-BzFMHfZw.woff2","/assets/oauth-DLDFjaj9.js","/assets/ordinal-Bx7-OfvU.js","/assets/page-4E9gHhUt.js","/assets/page-DN8pC2wC.js","/assets/page-DYUbV7Ds.js","/assets/page-DdkIRV2w.js","/assets/page-Dgv3KsPD.js","/assets/page-DtE4aYyc.js","/assets/page-title-CFL7oyR-.js","/assets/pdf-C_0zh_OI.js","/assets/pdf-actions-AIgmYT0v.js","/assets/pdf-nXyUEJ3F.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-Blf8V4Wj.js","/assets/pickers.messages-BXktZ-oF.js","/assets/pieDiagram-E7YTZNPT-BP0Aq8Bm.js","/assets/pivot-editor-panel-ComEfmp6.js","/assets/platform-CaLypjS1.js","/assets/popover-DE6W53D0.js","/assets/pptx-actions-DToxmgD4.js","/assets/pretendardvariable-dynamic-subset-DLraP7fJ.css","/assets/preview-surface-BRgg0N9W.js","/assets/profile-card-CqnC1H3D.js","/assets/public-templates-Bx1e_xoH.js","/assets/purify.es-Ca01d0Me.js","/assets/quadrantDiagram-AXDQQJYC-DOr41sKS.js","/assets/radio-group-DreKzKNT.js","/assets/railroadDiagram-O6MQD6OU-DcKBpQ7w.js","/assets/report-Bqg4i9Nf.js","/assets/report-queue-B5M_cXAF.js","/assets/requirementDiagram-BXWQKSXE-BU_pwe4b.js","/assets/revision-preview-YnoE59eA.js","/assets/ruler-backdrop-CxhexQ3e.js","/assets/sankeyDiagram-P5KCCOFB-FJOOcTig.js","/assets/scroll-behavior-D_AvwhBK.js","/assets/section-BfS1-tzX.js","/assets/section-head-YmkmxUM6.js","/assets/select-Ck8K9hvk.js","/assets/send-to-chat-CdYwsVet.js","/assets/separator-DZO-urgk.js","/assets/sequenceDiagram-WJ2MYXX4-DLRxgdzG.js","/assets/shape-BqcLKcHl.js","/assets/shape-object-layer-BqVWdk2M.js","/assets/share-card-sync-DADfyH8x.js","/assets/share-links-FHH_rcae.js","/assets/shared-document-DI5NLIox.js","/assets/sheet-core-D-3ca7FN.js","/assets/sheet-formula-eval-d_fRJ7nq.js","/assets/sheet-formula-parser-CS7I8-kr.js","/assets/sheet-import-actions-BbqXjtrY.js","/assets/sheet-view-CqYdu5yp.js","/assets/shortcuts-help-dialog-DRWn4psQ.js","/assets/side-panel-layout-BoOaWWli.js","/assets/site-header-DDakzxGM.js","/assets/site-pages-2Axj0pKN.js","/assets/sizeCapture-INFHLROL-PeIVxfEx.js","/assets/skeleton-enf9KVs1.js","/assets/slider-AsqDTPk6.js","/assets/slides-detail-7q-OB8y5.js","/assets/slides-editor-engine-BvCxVeCb.js","/assets/slides-fit-chip-CP92-_2F.js","/assets/slides-image-input-YgzfJhGY.js","/assets/slides-view-B1gLHDmx.js","/assets/slides-view-memory-D1WUpf0b.js","/assets/slides.messages-HwyTBlHJ.js","/assets/stateDiagram-D77RDMKH-DXsl95M8.js","/assets/stateDiagram-v2-MP3YSRHH-COl3hd-r.js","/assets/string-BFjDnsmE.js","/assets/swimlanes-42K2YHIH-Bxd75ltf.js","/assets/swimlanesDiagram-VR7AAH4N-DI17jIzf.js","/assets/switch-D9lnfPnE.js","/assets/table-DlTZMab-.js","/assets/table-grid-picker-DknhuB5b.js","/assets/tabs-BnTzruks.js","/assets/template-category-items-62ytYupA.js","/assets/template-gallery-CnmuXXTI.js","/assets/template-landing-BG4nvNdL.js","/assets/template-review-queue-BILvjn2-.js","/assets/text-edit-section-B3EH_g8k.js","/assets/textarea-Bfs68Rii.js","/assets/theme-panel-DCgw61wJ.js","/assets/theme-toggle-DgaTTjJu.js","/assets/thread-view-DdXsocNt.js","/assets/thumbhash-CsVW79TV.js","/assets/thumbnails-DeR9190Y.js","/assets/time-B571zDQa.js","/assets/timeline-definition-24CTP7MA-DX0H9GSu.js","/assets/toggle-Dc6ieigd.js","/assets/toolbar-Rhsf4e6V.js","/assets/toolbar.messages-DOYc3JGY.js","/assets/trash-page-CQc9euNf.js","/assets/unread-dot-mk_WJdzm.js","/assets/upload-kind-DoGD96I5.js","/assets/upload-panel-CcAKeHJ4.js","/assets/upload-queue-D-9-ZqX_.js","/assets/use-account-settings-CfgTxzBW.js","/assets/use-case-prompt-R3KUIGGZ.js","/assets/use-chat-Gtryjbtr.js","/assets/use-chat-badge-CakA6h86.js","/assets/use-chat-stream-DY0cMiq1.js","/assets/use-coarse-pointer-DHZPRIzF.js","/assets/use-discussion-signal-Qu31qATO.js","/assets/use-mobile-sheet-gestures-CCiV-L7V.js","/assets/use-moderation-CBoIzTsA.js","/assets/use-object-layer-_pdZE0aR.js","/assets/use-presence-reporter-C46dEe6f.js","/assets/use-presence-updater-1q99oIK9.js","/assets/use-record-views-C1Qkq7xC.js","/assets/use-reveal-DM6ggms5.js","/assets/use-revision-history-CdaGoldW.js","/assets/use-send-to-chat-DWZtVjlI.js","/assets/use-thumbnail-auto-capture-DUgqwGlk.js","/assets/use-view-analytics-Qx97jqIM.js","/assets/use-workspace-members-BdDhNSNB.js","/assets/use-workspace-nav-items-J3q3VOc3.js","/assets/vendor-app-Db34GHcj.js","/assets/vendor-jszip-CdbQgJ7R.js","/assets/vendor-react-BEmA41or.js","/assets/vendor-ui-bFyI2nFc.js","/assets/vendor-ui-history-BQWINAxK.js","/assets/vendor-yorkie-CO3APSRg.js","/assets/vennDiagram-4TSXK5OY-VecX4mO5.js","/assets/views-trend-chart-C66Y-iQB.js","/assets/wardleyDiagram-VM6X3IG4-foH_rJab.js","/assets/wb-button-BlmL-3HT.js","/assets/webhook-copy-Dnlu3G6x.js","/assets/webhook-detail-page-C08cMA_t.js","/assets/webhooks-section-UprmTGO9.js","/assets/workspace-analytics-BFwzVz6Z.js","/assets/workspace-documents-BKxFA8sx.js","/assets/workspace-home-COLVrz3c.js","/assets/workspace-settings-C6X35BGj.js","/assets/workspace-templates-DEKnXtZk.js","/assets/xlsx-drawing-parser-LUrwSHSF.js","/assets/xychartDiagram-S5SC5T6Z-BH0k0nSQ.js","/assets/yield-C9CuY1wa.js","/assets/yorkie-array-remove-BnyGie5_.js","/assets/yorkie-board-store-BHMpW6EG.js","/assets/yorkie-doc-store-6DRfXhL-.js","/assets/yorkie-plain-BfQavlm2.js","/assets/yorkie-slides-store-BQoIEUSL.js","/assets/zoom-anchor-BMNJeIHf.js","/assets/zoom-control-YMeuyVqP.js","/assets/zoom-labels-D4mixN-2.js","/assets/zoom-persistence-Dff7lX_C.js","/assets/zoom-toast-BCEb6R1-.js"]};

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
