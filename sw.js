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
const MANIFEST = {"version":"a8e2ea1da578bfde","base":"/","precache":["/assets/PrivateRoute-BkgGUfok.js","/assets/analytics-BqYz6qJc.js","/assets/chat-Zjyf77W5.js","/assets/chat-live-g-D3LV6N.js","/assets/index-BK5ytkOf.js","/assets/index-PlR4CDu_.css","/assets/ios-shell-C41q3TmF.js","/assets/messages-TCzVt3_e.js","/assets/page-title-Do369cHZ.js","/assets/use-account-settings-DmgvkY6B.js","/assets/use-chat-badge-Ctzb2UQM.js","/assets/use-chat-stream-O1IftdH3.js","/assets/use-presence-reporter-qWxmP_I7.js","/assets/use-record-views-Bv8KHqZR.js","/assets/use-view-analytics-BYO-C76l.js","/assets/vendor-app-SKlngk4q.js","/assets/vendor-react-p41r45KJ.js","/assets/vendor-ui-C26hLN_7.js","/assets/vendor-yorkie-CdrdxM-R.js"],"assets":["/assets/AuthorAvatar-CXzRjwAF.js","/assets/CommentSidePanel-qpwelyp1.js","/assets/CommentThreadCard-BAs_Y5kP.js","/assets/IconAdjustmentsHorizontal-NMl4W3JR.js","/assets/IconAlertTriangle-HaPCvM78.js","/assets/IconAlignJustified-DDCIWLmu.js","/assets/IconArrowDown-CA012P5M.js","/assets/IconArrowUp-DrHk05WJ.js","/assets/IconBorderAll-BTi_Mdv7.js","/assets/IconBrush-yDZTas3D.js","/assets/IconCalendar-sayi6Tms.js","/assets/IconChevronRight-JsmnthSd.js","/assets/IconChevronUp-BRdHPTYd.js","/assets/IconCopy-9uqLtwpr.js","/assets/IconCut-_tEJT6H5.js","/assets/IconDots-BaLWE6AQ.js","/assets/IconDotsVertical-DU_qBF6a.js","/assets/IconDownload-fPd4Gtw0.js","/assets/IconExternalLink-BdwxAJ6J.js","/assets/IconEye-CiTKsyV6.js","/assets/IconEyeOff-BYeRSd77.js","/assets/IconHash-BAeE7Wls.js","/assets/IconLetterT-BRf-6M_-.js","/assets/IconLink-BQ4zxdth.js","/assets/IconList-NIvldz6Q.js","/assets/IconListCheck-DXW-FKP5.js","/assets/IconLock-jtS0N34u.js","/assets/IconMessagePlus-CejpBfXn.js","/assets/IconPalette-K5XXgtL0.js","/assets/IconPencil-Cuc9EXGo.js","/assets/IconPhoto-Bom9lbwY.js","/assets/IconPlayerPlay-JRnz78HG.js","/assets/IconPlus-DbU63f8U.js","/assets/IconRowInsertTop-PWu-Bp8r.js","/assets/IconSearch-DcQdNNRy.js","/assets/IconStrikethrough-QmzI33C6.js","/assets/IconTable-CJ1Rfheg.js","/assets/IconTrash-Yf183_wh.js","/assets/IconUser-DMYWj_jf.js","/assets/IconUserPlus-DlgknSvF.js","/assets/IconUsers-lVWj-rVp.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-Bji00LO0.js","/assets/PretendardVariable.subset.0-BHUkWNFR.woff2","/assets/PretendardVariable.subset.1-C-__qv6_.woff2","/assets/PretendardVariable.subset.10-DzSWztS8.woff2","/assets/PretendardVariable.subset.11-CqVmlKJn.woff2","/assets/PretendardVariable.subset.12-BHuZSgT0.woff2","/assets/PretendardVariable.subset.13-C42mj_j2.woff2","/assets/PretendardVariable.subset.14-Bl512uUX.woff2","/assets/PretendardVariable.subset.15-D04iXIE3.woff2","/assets/PretendardVariable.subset.16-BQUnS2GX.woff2","/assets/PretendardVariable.subset.17-BfZSA-Xc.woff2","/assets/PretendardVariable.subset.18-CwAxMC3C.woff2","/assets/PretendardVariable.subset.19-CJu4Zcdo.woff2","/assets/PretendardVariable.subset.2-dCZkyKLw.woff2","/assets/PretendardVariable.subset.20-Ig1-z3n5.woff2","/assets/PretendardVariable.subset.21-yKPEdLXC.woff2","/assets/PretendardVariable.subset.22-CSqxKoOs.woff2","/assets/PretendardVariable.subset.23-DK80wi0t.woff2","/assets/PretendardVariable.subset.24-CmkE8Q8D.woff2","/assets/PretendardVariable.subset.25-CsoWBIZB.woff2","/assets/PretendardVariable.subset.26-Sozl8dw8.woff2","/assets/PretendardVariable.subset.27-CT6nuW9L.woff2","/assets/PretendardVariable.subset.28-CpO0Y96p.woff2","/assets/PretendardVariable.subset.29-D6hjrUWm.woff2","/assets/PretendardVariable.subset.3-Dqw33sf4.woff2","/assets/PretendardVariable.subset.30-CWDM1c0J.woff2","/assets/PretendardVariable.subset.31-CdmyZ5mm.woff2","/assets/PretendardVariable.subset.32-CGnFWD2i.woff2","/assets/PretendardVariable.subset.33--0OT__YQ.woff2","/assets/PretendardVariable.subset.34-CaCS33Md.woff2","/assets/PretendardVariable.subset.35-DWFYRGLp.woff2","/assets/PretendardVariable.subset.36-Dn5IBRQB.woff2","/assets/PretendardVariable.subset.37-BD6FyOtY.woff2","/assets/PretendardVariable.subset.38-D4hu443z.woff2","/assets/PretendardVariable.subset.39-B_7wfth9.woff2","/assets/PretendardVariable.subset.4-Bvh2YGoc.woff2","/assets/PretendardVariable.subset.40-BDaOfdUe.woff2","/assets/PretendardVariable.subset.41-BUACvzZC.woff2","/assets/PretendardVariable.subset.42-Dp-5mnyL.woff2","/assets/PretendardVariable.subset.43-DHdpry7N.woff2","/assets/PretendardVariable.subset.44-qHopVhdd.woff2","/assets/PretendardVariable.subset.45-BniyRFfm.woff2","/assets/PretendardVariable.subset.46-BMRq7xC-.woff2","/assets/PretendardVariable.subset.47-B-cWO2pw.woff2","/assets/PretendardVariable.subset.48-Ct-fWrPO.woff2","/assets/PretendardVariable.subset.49-BblQVys9.woff2","/assets/PretendardVariable.subset.5-K_MNGNCe.woff2","/assets/PretendardVariable.subset.50-C8IyFH7L.woff2","/assets/PretendardVariable.subset.51-Bxd0gTAs.woff2","/assets/PretendardVariable.subset.52-CNgqKOOJ.woff2","/assets/PretendardVariable.subset.53-BSRnyb-u.woff2","/assets/PretendardVariable.subset.54-Dt2-cQkx.woff2","/assets/PretendardVariable.subset.55-jFgflYjX.woff2","/assets/PretendardVariable.subset.56-BwZdvJZQ.woff2","/assets/PretendardVariable.subset.57-BwFDg-Fs.woff2","/assets/PretendardVariable.subset.58-DlucQts_.woff2","/assets/PretendardVariable.subset.59-CMkWjhdo.woff2","/assets/PretendardVariable.subset.6-Bxhohlcm.woff2","/assets/PretendardVariable.subset.60-CeHezjjf.woff2","/assets/PretendardVariable.subset.61-PUuTnod4.woff2","/assets/PretendardVariable.subset.62-DGSAWCfb.woff2","/assets/PretendardVariable.subset.63-B35xsm4O.woff2","/assets/PretendardVariable.subset.64-CTbrgYF9.woff2","/assets/PretendardVariable.subset.65-B66rjuyf.woff2","/assets/PretendardVariable.subset.66-C3HqaDeY.woff2","/assets/PretendardVariable.subset.67-BmuXdlDy.woff2","/assets/PretendardVariable.subset.68-DS9B48d0.woff2","/assets/PretendardVariable.subset.69-YT16ymcp.woff2","/assets/PretendardVariable.subset.7-E2HaA55t.woff2","/assets/PretendardVariable.subset.70-BUXiAGMT.woff2","/assets/PretendardVariable.subset.71-DuPZj8us.woff2","/assets/PretendardVariable.subset.72-pYYGrEQR.woff2","/assets/PretendardVariable.subset.73-DMrK970F.woff2","/assets/PretendardVariable.subset.74-D4tQnymK.woff2","/assets/PretendardVariable.subset.75-CxKdrRNf.woff2","/assets/PretendardVariable.subset.76-DhPm2b_q.woff2","/assets/PretendardVariable.subset.77-DwaxqOC8.woff2","/assets/PretendardVariable.subset.78-DhqRbBzT.woff2","/assets/PretendardVariable.subset.79-XpoyPP38.woff2","/assets/PretendardVariable.subset.8-CRbJhhyA.woff2","/assets/PretendardVariable.subset.80-DsV9Qp_h.woff2","/assets/PretendardVariable.subset.81-BZzF9Hb3.woff2","/assets/PretendardVariable.subset.82-BgAHe30u.woff2","/assets/PretendardVariable.subset.83-DF-zBLLe.woff2","/assets/PretendardVariable.subset.84-Brb8EsYQ.woff2","/assets/PretendardVariable.subset.85-Byo_x2hf.woff2","/assets/PretendardVariable.subset.86-XG7lTN_6.woff2","/assets/PretendardVariable.subset.87-Lzui2vbK.woff2","/assets/PretendardVariable.subset.88-CqX6JSgh.woff2","/assets/PretendardVariable.subset.89-DOzqWPpX.woff2","/assets/PretendardVariable.subset.9-Btb3bmS6.woff2","/assets/PretendardVariable.subset.90-BF7RiZjm.woff2","/assets/PretendardVariable.subset.91-Csm0YNoH.woff2","/assets/PrivateRoute-BkgGUfok.js","/assets/abnfDiagram-VCTEODGH-DT4txOHG.js","/assets/alert-dialog-BEZeqd9F.js","/assets/analytics-BqYz6qJc.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-7XhFPK6s.js","/assets/arc-C3loXFXs.js","/assets/architectureDiagram-5GKGNRK7-CFalfphM.js","/assets/avatar-DGyQRgHc.js","/assets/avatar-stack-DGrBLxEH.js","/assets/badge-DS13AnXh.js","/assets/band-LSMEoc8B.js","/assets/band-numerics-BypF7ocV.js","/assets/bar-chart-renderer-BIElufC0.js","/assets/blockDiagram-I7D4REHJ-aD3BscZ4.js","/assets/board-detail-BIWC2toZ.js","/assets/board-document-CsHPkg0U.js","/assets/board-export-DqmZBHO8.js","/assets/board-follow-bridge-k7YCBVki.js","/assets/board-view-DAuRPM73.js","/assets/brand-ground-Cob2sSKQ.js","/assets/brand-notice-B8_Ge84C.js","/assets/c4Diagram-7LVT6UL2-Dlszb4pY.js","/assets/channel-DkjU_mIl.js","/assets/chart-CHXcu8g2.js","/assets/chart-editor-panel-svLIFZIy.js","/assets/chart-object-layer-DGXuVpfP.js","/assets/chat-Zjyf77W5.js","/assets/chat-anchor-Dw5i3HNh.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-live-g-D3LV6N.js","/assets/chat-page-B-HpKCdN.js","/assets/chat-panel-CgU5yblF.js","/assets/chat-panel-context-J86mhEz9.js","/assets/chat-panel-slot-B04g4x_7.js","/assets/checkbox-C59oGgaR.js","/assets/chunk-2Q5K7J3B-OFyVyCH7.js","/assets/chunk-5VM5RSS4-DCJ7HpMX.js","/assets/chunk-F27PBJKO-D-4efNnf.js","/assets/chunk-IMKFNOWR-4U3naSYW.js","/assets/chunk-JWPE2WC7-CMa0PBkm.js","/assets/chunk-POPQ4Y6H-CA64JnHN.js","/assets/chunk-SVP7TREG-d4At-ACy.js","/assets/chunk-TICWLB2K-CU_r3rVI.js","/assets/chunk-XXDRQBXY-xKGue8fg.js","/assets/classDiagram-ZZMXUADV-CZwv94aO.js","/assets/classDiagram-v2-VYDZK3BY-Brst7Yft.js","/assets/code-language-packs-Drpz7EEK.js","/assets/color-swatch-button-c_l05O8Y.js","/assets/conditional-format-panel-yNcwATsm.js","/assets/consent-page-CdEWfQ4B.js","/assets/context-menu-CFzqMR3Q.js","/assets/copy-demo-page-DD47ADXh.js","/assets/cose-bilkent-JH36ORCC-Bdmj0K8N.js","/assets/custom-emoji-dialog-dr759Nc2.js","/assets/cynefin-OW5HDTMX-BCykBjZo.js","/assets/cynefinDiagram-5FMLGOSQ-X8MmzS4H.js","/assets/cytoscape.esm-B5hRlaKM.js","/assets/dagre-GXQ25YYZ-Df1pR7n9.js","/assets/data-validation-panel-DV0liNfc.js","/assets/datasource-dialog-D_Y2jy1F.js","/assets/datasource-selector-BbbXd0Ak.js","/assets/datasource-view-uRUkNoBT.js","/assets/datasource.messages-CfvA8CHL.js","/assets/datasources-CZ0WLxLv.js","/assets/date-cell-COY-e4bm.js","/assets/date-format-preference-DjRWYys-.js","/assets/default-light-BnrpJ8tx.js","/assets/defaultLocale-DgrMWvls.js","/assets/diagram-S7CK7UJ4-sV-3GQyP.js","/assets/diagram-UQ7AKVKN-Ba9Ss8EY.js","/assets/diagram-VSXAHHWV-CUHUe-Iq.js","/assets/diagram-VX7I27RA-kKvlHcdj.js","/assets/diagram-Z3DM3KII-2aatK9r5.js","/assets/docs-detail-oTAklSHp.js","/assets/docs-formatting-toolbar-DCSA4a4Y.js","/assets/document-analytics-DCh4fj1z.js","/assets/document-detail-BA5z3GTd.js","/assets/document-link-DIThDONZ.js","/assets/document-list-D8ur06IV.js","/assets/document-list-utils-DCymeqUO.js","/assets/document-thumbnail-DLuF8lar.js","/assets/document-type-meta-DQNplXxU.js","/assets/documents-RUi3PN5e.js","/assets/docx-actions-566W1dih.js","/assets/dropdown-menu-CExYho1u.js","/assets/ebnfDiagram-PWID7BFC-DU5M8hq5.js","/assets/editorial-DETxKE4S.css","/assets/emoji-glyph-6Lqvtzcr.js","/assets/emoji-picker-BW00RqlA.js","/assets/emoji.messages-aYKi32vm.js","/assets/en_US-CXU-zV-M.js","/assets/en_US-DPWirPJO.js","/assets/erDiagram-RLTQ6QDP-B4cQqnRp.js","/assets/export-utils-BnXTi67p.js","/assets/file-detail-BIfq5wLi.js","/assets/file-meta-DfLGFE1S.js","/assets/files-BHFhPQ-y.js","/assets/fit-to-content-BNYNAYDf.js","/assets/flowDiagram-HODETNUW-cmTdTYf9.js","/assets/folders-BSsLoRpw.js","/assets/font-catalog.full-BFIG_3B1.js","/assets/font-files.data-DllK_8W5.js","/assets/font-size-picker-CVP5a5x3.js","/assets/footer-aSkPgAAu.js","/assets/form-detail-DhMGpv3l.js","/assets/form-renderer-BsAvzZPo.js","/assets/form-respond-page-Dwl-zFfS.js","/assets/form-responses-tab-DIJmSWkp.js","/assets/format-D_j2-vZk.js","/assets/friendly-BUsWpCOT.css","/assets/ganttDiagram-EL5Y4UJY-DqmldEAU.js","/assets/generic-file-view-D90SJdyR.js","/assets/gitGraphDiagram-WWUBYQGX-BkShD6qf.js","/assets/gowun-batang-korean-400-normal-B01U8-a5.woff2","/assets/gowun-batang-korean-700-normal-CH9Iz3IW.woff2","/assets/gowun-dodum-korean-400-normal-kyfibGs5.woff2","/assets/group-channels-PdL7BWWu.js","/assets/history-panel-CCfWdNrP.js","/assets/history-panel-lazy-CFESbkS1.js","/assets/image-cache-C9n_5xVf.js","/assets/image-object-layer-BhW7ZxoM.js","/assets/image-upload-ShtfE12N.js","/assets/index-BK5ytkOf.js","/assets/index-BrLGVuoQ.js","/assets/index-CMaRg7f_.js","/assets/index-C_cxZcS6.js","/assets/index-DIMNW8Z8.js","/assets/index-PlR4CDu_.css","/assets/infoDiagram-27XIBGKW-CsiaNEec.js","/assets/init-CPfenWnL.js","/assets/input-dMtqsayl.js","/assets/invite-accept-DnXEiyl6.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-C41q3TmF.js","/assets/ishikawaDiagram-5VMMS53U-H2GFoyJp.js","/assets/journeyDiagram-3NMN7TZE-CpcGxRqR.js","/assets/kanban-definition-UXKFOSKX-B6S0Bh2w.js","/assets/katex-DT0IW_7V.js","/assets/label-8_YG5jPQ.js","/assets/lakehouse-feature-DzBm_pM-.js","/assets/last-section-Hu9bg_nT.js","/assets/layout-6WzXBqlC.js","/assets/layout-CwBKrFCe.js","/assets/linear-BKp0jDzz.js","/assets/list-empty-state-YRYyGfMF.js","/assets/load-error-state-DB3AOklS.js","/assets/marketing-page-DTTVg34K.js","/assets/master-DntNhSD2.js","/assets/memory-AHVU93cA.js","/assets/mermaid.core-_6A6fFWs.js","/assets/messages-BNaBOG88.js","/assets/messages-CE_CnS1Q.js","/assets/messages-CjatlT6v.js","/assets/messages-DYSY4p1d.js","/assets/messages-Di2VV3fL.js","/assets/messages-TCzVt3_e.js","/assets/migrate-B7LlcYA_.js","/assets/mindmap-definition-YA3MSWOX-Cjm7HEg4.js","/assets/mobile-slides-view-B93Fp7gf.js","/assets/moderation-vgqm2qfh.js","/assets/modifiers.esm-C-AbNBAn.js","/assets/newsreader-latin-ext-opsz-normal-BQn1nviT.woff2","/assets/newsreader-latin-opsz-normal-s-izfB6B.woff2","/assets/not-found-page-DzCH_Keg.js","/assets/notes-detail-CmtCp9vo.js","/assets/notes-editor-engine-Sc0XTjlp.js","/assets/notes-toolbar-OOafXM1S.js","/assets/notes-zoom-Bygs2f7s.js","/assets/nunito-latin-ext-wght-normal-CXYtwYOx.woff2","/assets/nunito-latin-wght-normal-BzFMHfZw.woff2","/assets/oauth-CN39Pqwi.js","/assets/ordinal-BMac1Knn.js","/assets/page-CrnChokg.js","/assets/page-Cz9BBGgi.js","/assets/page-D51wiLkK.js","/assets/page-DKnYyPmN.js","/assets/page-DLgA0hzr.js","/assets/page-DvqjgziF.js","/assets/page-title-Do369cHZ.js","/assets/pdf-CWEvWXUR.js","/assets/pdf-JL5T0Rdk.js","/assets/pdf-actions-J5cwy5Xx.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-lB1nbve0.js","/assets/pickers.messages-x04vDhJM.js","/assets/pieDiagram-E7YTZNPT-CxLwy4T4.js","/assets/pivot-editor-panel-BWrBmofw.js","/assets/platform-Bq3Fyw6w.js","/assets/popover-LlX7HXAu.js","/assets/pptx-actions-s8kSIwO8.js","/assets/pretendardvariable-dynamic-subset-DLraP7fJ.css","/assets/preview-surface-BBBf8Xkx.js","/assets/profile-card-qew2KWvN.js","/assets/public-templates-Bm4gLFsw.js","/assets/purify.es-DLk4jinj.js","/assets/quadrantDiagram-AXDQQJYC-Ci-G63Lf.js","/assets/radio-group-lRE6SMUi.js","/assets/railroadDiagram-O6MQD6OU-DMU8cr4u.js","/assets/report-BL4esNOp.js","/assets/report-queue-68Zbgogr.js","/assets/requirementDiagram-BXWQKSXE-DbM2bRUa.js","/assets/revision-preview-Dur46c9m.js","/assets/ruler-backdrop-b8FO1KZs.js","/assets/sankeyDiagram-P5KCCOFB-C9u3XW0V.js","/assets/scroll-behavior-DWXiFXqA.js","/assets/section-D1bd2QwQ.js","/assets/section-head-BFFKS0tC.js","/assets/select-C7v2nWUN.js","/assets/send-to-chat-BBax96ch.js","/assets/separator-DwiySDZ6.js","/assets/sequenceDiagram-WJ2MYXX4-DH7oI-OZ.js","/assets/shape-BvSHHpDz.js","/assets/shape-object-layer-oRxLAUEy.js","/assets/share-card-sync-CxW_ghtj.js","/assets/share-links-CDjmi1UO.js","/assets/shared-document-CchbyBo5.js","/assets/sheet-core-CEM8DVFI.js","/assets/sheet-formula-eval-JgANSsem.js","/assets/sheet-formula-parser-COODFtne.js","/assets/sheet-import-actions-C0Nc7WNt.js","/assets/sheet-view-CbkZ62S9.js","/assets/shortcuts-help-dialog-C37jwAb4.js","/assets/side-panel-layout-CfewRxGw.js","/assets/site-header-DUgdv8d8.js","/assets/site-pages-Wo7naLXA.js","/assets/sizeCapture-INFHLROL-CSpDKOT6.js","/assets/skeleton-DQcCAtrS.js","/assets/slider-fVJUnpWq.js","/assets/slides-detail-CNV4gtzk.js","/assets/slides-editor-engine-D5YAqdjG.js","/assets/slides-fit-chip-B5w-61TL.js","/assets/slides-image-input-BFSA5jjV.js","/assets/slides-view-X3Pc5Y1F.js","/assets/slides-view-memory-Dle890OF.js","/assets/slides.messages-B58tSUSG.js","/assets/stateDiagram-D77RDMKH-BrnhxTqx.js","/assets/stateDiagram-v2-MP3YSRHH-lhzX0YIw.js","/assets/string-BF3MuzBP.js","/assets/swimlanes-42K2YHIH-DoxzjFNU.js","/assets/swimlanesDiagram-VR7AAH4N-CSdk2wEi.js","/assets/switch-DKyfVZub.js","/assets/table-BLujBPKN.js","/assets/table-grid-picker-GOf4Xdm8.js","/assets/tabs-DAbBAxyg.js","/assets/template-category-items-CIjch0t4.js","/assets/template-gallery-1iiYeUCt.js","/assets/template-landing-D8PeTTHB.js","/assets/template-review-queue-DXOGZZ_Z.js","/assets/text-edit-section-CdBWKr2B.js","/assets/textarea-BJTGLn8u.js","/assets/theme-panel-D8OZbSNm.js","/assets/theme-toggle-CRiIN-xk.js","/assets/thread-view-BNHnGCPk.js","/assets/thumbhash-DbUuSgLR.js","/assets/thumbnails-C-YCZMR_.js","/assets/time-BsJbmj-8.js","/assets/timeline-definition-24CTP7MA-OUwrIaBA.js","/assets/toggle-BSWdQUKk.js","/assets/toolbar-B3H1JjV7.js","/assets/toolbar.messages-DxyctGNE.js","/assets/trash-page-Dc1XQeei.js","/assets/unread-dot-DqbrDld6.js","/assets/upload-kind-BXbM9rVj.js","/assets/upload-panel-DrSyJV8y.js","/assets/upload-queue-DRNrXhxg.js","/assets/use-account-settings-DmgvkY6B.js","/assets/use-case-prompt-BgAbjfn0.js","/assets/use-chat-CjvZdaqr.js","/assets/use-chat-badge-Ctzb2UQM.js","/assets/use-chat-stream-O1IftdH3.js","/assets/use-coarse-pointer-CyTR7QUx.js","/assets/use-discussion-signal-DD8zBGN0.js","/assets/use-mobile-sheet-gestures-DPM88Acz.js","/assets/use-moderation-3t1T2PQm.js","/assets/use-object-layer-lTtbiROq.js","/assets/use-presence-reporter-qWxmP_I7.js","/assets/use-presence-updater-CX1xAZtT.js","/assets/use-record-views-Bv8KHqZR.js","/assets/use-reveal-CxabJjYz.js","/assets/use-revision-history-BPrFY-WG.js","/assets/use-send-to-chat-BBcUtIP1.js","/assets/use-thumbnail-auto-capture-DZ9GMIn-.js","/assets/use-view-analytics-BYO-C76l.js","/assets/use-workspace-members-D5LUuqVx.js","/assets/use-workspace-nav-items--iUpdJBx.js","/assets/vendor-app-SKlngk4q.js","/assets/vendor-jszip-CBmduoKo.js","/assets/vendor-react-p41r45KJ.js","/assets/vendor-ui-C26hLN_7.js","/assets/vendor-ui-history-Blwn4oRl.js","/assets/vendor-yorkie-CdrdxM-R.js","/assets/vennDiagram-4TSXK5OY-DxoR9L4T.js","/assets/views-trend-chart-2lvo4I9Y.js","/assets/wardleyDiagram-VM6X3IG4-DI1mAdS4.js","/assets/wb-button-CYCMALBp.js","/assets/webhook-copy-BdJW9mOQ.js","/assets/webhook-detail-page-C-w6X-NU.js","/assets/webhooks-section-DUgr8L6F.js","/assets/workspace-analytics-BqnUTQhY.js","/assets/workspace-documents-BENl8FcC.js","/assets/workspace-home-BVBUUIaf.js","/assets/workspace-settings-DiSHldOm.js","/assets/workspace-templates-BWECP5fB.js","/assets/xlsx-drawing-parser-DdaWnvU9.js","/assets/xychartDiagram-S5SC5T6Z-DXq4-CTr.js","/assets/yield-BWBTy4PO.js","/assets/yorkie-array-remove-B7njTlZ9.js","/assets/yorkie-board-store-DpZGL3-R.js","/assets/yorkie-doc-store-Dw24mtfU.js","/assets/yorkie-plain-DYP9Oliv.js","/assets/yorkie-slides-store-Dwf5x1St.js","/assets/zoom-anchor-D_bV9eDG.js","/assets/zoom-control-Dc61FKQ5.js","/assets/zoom-labels-BGMqrYIk.js","/assets/zoom-persistence-Bd4ZzlpY.js","/assets/zoom-toast-CkPJE8u7.js"]};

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
