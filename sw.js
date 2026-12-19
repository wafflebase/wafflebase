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
const MANIFEST = {"version":"d18b39469dd493d9","base":"/","precache":["/assets/PrivateRoute-DNx-fEqy.js","/assets/analytics-BZG8DNg_.js","/assets/chat-CXBbnr24.js","/assets/chat-live-Bl9XJymf.js","/assets/index-BKhD5gIk.js","/assets/index-Dvuwb42S.css","/assets/ios-shell-C41q3TmF.js","/assets/messages-BybLl1UO.js","/assets/page-title-Do369cHZ.js","/assets/use-account-settings-DmgvkY6B.js","/assets/use-chat-badge-Cp_pMC8t.js","/assets/use-chat-stream-Dt6x0qFr.js","/assets/use-presence-reporter-B9CNyynu.js","/assets/use-record-views-CZPkBmeO.js","/assets/use-view-analytics-DjYvJupg.js","/assets/vendor-app-CQNu3nGK.js","/assets/vendor-react-p41r45KJ.js","/assets/vendor-ui-cv1lxcaV.js","/assets/vendor-yorkie-CdrdxM-R.js"],"assets":["/assets/AuthorAvatar-BR4KhUPz.js","/assets/CommentSidePanel-BETC2LkS.js","/assets/CommentThreadCard-DYEs5NxT.js","/assets/IconAdjustmentsHorizontal-Bv5BUIjT.js","/assets/IconAlertTriangle-9GKJQbI9.js","/assets/IconAlignJustified-DSm3Wu33.js","/assets/IconArrowDown-D5ftN1jK.js","/assets/IconArrowUp-B_FU-km1.js","/assets/IconBorderAll-MpoGV8aU.js","/assets/IconBrush-BMp31NhI.js","/assets/IconCalendar-BOnOC-Wg.js","/assets/IconChevronRight-DxYZHpiI.js","/assets/IconChevronUp-Coy0mxYt.js","/assets/IconCopy-8cxdAlPf.js","/assets/IconCut-DtnEAAYW.js","/assets/IconDots-CopQ765W.js","/assets/IconDotsVertical-CleSdxLR.js","/assets/IconDownload-BP2Tr1np.js","/assets/IconExternalLink-D7O66iC0.js","/assets/IconEye-Dp7uitYd.js","/assets/IconEyeOff-C5i6nSHe.js","/assets/IconHash-Boxz6aGr.js","/assets/IconLetterT-BZv2EWha.js","/assets/IconLink-BPfkOy0f.js","/assets/IconList-CgDDoSMp.js","/assets/IconListCheck-D3BeqBZb.js","/assets/IconLock-DwQF5Yz5.js","/assets/IconMessagePlus-Dkx1PS_S.js","/assets/IconPalette-DKAUN2X7.js","/assets/IconPencil-hCLfNA9w.js","/assets/IconPhoto-jywCWmxp.js","/assets/IconPlayerPlay-DMZB2dXE.js","/assets/IconPlus-BnEeH_iV.js","/assets/IconRowInsertTop-tW_Sy4EJ.js","/assets/IconSearch-CZ6nCRQQ.js","/assets/IconStrikethrough-RcEE65tn.js","/assets/IconTable-BvtjB9Op.js","/assets/IconTrash-CLlsUP_k.js","/assets/IconUser-BK2mJgBg.js","/assets/IconUserPlus-C_s86XpS.js","/assets/IconUsers-BRVm89ib.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-Da3ZfNoI.js","/assets/PretendardVariable.subset.0-BHUkWNFR.woff2","/assets/PretendardVariable.subset.1-C-__qv6_.woff2","/assets/PretendardVariable.subset.10-DzSWztS8.woff2","/assets/PretendardVariable.subset.11-CqVmlKJn.woff2","/assets/PretendardVariable.subset.12-BHuZSgT0.woff2","/assets/PretendardVariable.subset.13-C42mj_j2.woff2","/assets/PretendardVariable.subset.14-Bl512uUX.woff2","/assets/PretendardVariable.subset.15-D04iXIE3.woff2","/assets/PretendardVariable.subset.16-BQUnS2GX.woff2","/assets/PretendardVariable.subset.17-BfZSA-Xc.woff2","/assets/PretendardVariable.subset.18-CwAxMC3C.woff2","/assets/PretendardVariable.subset.19-CJu4Zcdo.woff2","/assets/PretendardVariable.subset.2-dCZkyKLw.woff2","/assets/PretendardVariable.subset.20-Ig1-z3n5.woff2","/assets/PretendardVariable.subset.21-yKPEdLXC.woff2","/assets/PretendardVariable.subset.22-CSqxKoOs.woff2","/assets/PretendardVariable.subset.23-DK80wi0t.woff2","/assets/PretendardVariable.subset.24-CmkE8Q8D.woff2","/assets/PretendardVariable.subset.25-CsoWBIZB.woff2","/assets/PretendardVariable.subset.26-Sozl8dw8.woff2","/assets/PretendardVariable.subset.27-CT6nuW9L.woff2","/assets/PretendardVariable.subset.28-CpO0Y96p.woff2","/assets/PretendardVariable.subset.29-D6hjrUWm.woff2","/assets/PretendardVariable.subset.3-Dqw33sf4.woff2","/assets/PretendardVariable.subset.30-CWDM1c0J.woff2","/assets/PretendardVariable.subset.31-CdmyZ5mm.woff2","/assets/PretendardVariable.subset.32-CGnFWD2i.woff2","/assets/PretendardVariable.subset.33--0OT__YQ.woff2","/assets/PretendardVariable.subset.34-CaCS33Md.woff2","/assets/PretendardVariable.subset.35-DWFYRGLp.woff2","/assets/PretendardVariable.subset.36-Dn5IBRQB.woff2","/assets/PretendardVariable.subset.37-BD6FyOtY.woff2","/assets/PretendardVariable.subset.38-D4hu443z.woff2","/assets/PretendardVariable.subset.39-B_7wfth9.woff2","/assets/PretendardVariable.subset.4-Bvh2YGoc.woff2","/assets/PretendardVariable.subset.40-BDaOfdUe.woff2","/assets/PretendardVariable.subset.41-BUACvzZC.woff2","/assets/PretendardVariable.subset.42-Dp-5mnyL.woff2","/assets/PretendardVariable.subset.43-DHdpry7N.woff2","/assets/PretendardVariable.subset.44-qHopVhdd.woff2","/assets/PretendardVariable.subset.45-BniyRFfm.woff2","/assets/PretendardVariable.subset.46-BMRq7xC-.woff2","/assets/PretendardVariable.subset.47-B-cWO2pw.woff2","/assets/PretendardVariable.subset.48-Ct-fWrPO.woff2","/assets/PretendardVariable.subset.49-BblQVys9.woff2","/assets/PretendardVariable.subset.5-K_MNGNCe.woff2","/assets/PretendardVariable.subset.50-C8IyFH7L.woff2","/assets/PretendardVariable.subset.51-Bxd0gTAs.woff2","/assets/PretendardVariable.subset.52-CNgqKOOJ.woff2","/assets/PretendardVariable.subset.53-BSRnyb-u.woff2","/assets/PretendardVariable.subset.54-Dt2-cQkx.woff2","/assets/PretendardVariable.subset.55-jFgflYjX.woff2","/assets/PretendardVariable.subset.56-BwZdvJZQ.woff2","/assets/PretendardVariable.subset.57-BwFDg-Fs.woff2","/assets/PretendardVariable.subset.58-DlucQts_.woff2","/assets/PretendardVariable.subset.59-CMkWjhdo.woff2","/assets/PretendardVariable.subset.6-Bxhohlcm.woff2","/assets/PretendardVariable.subset.60-CeHezjjf.woff2","/assets/PretendardVariable.subset.61-PUuTnod4.woff2","/assets/PretendardVariable.subset.62-DGSAWCfb.woff2","/assets/PretendardVariable.subset.63-B35xsm4O.woff2","/assets/PretendardVariable.subset.64-CTbrgYF9.woff2","/assets/PretendardVariable.subset.65-B66rjuyf.woff2","/assets/PretendardVariable.subset.66-C3HqaDeY.woff2","/assets/PretendardVariable.subset.67-BmuXdlDy.woff2","/assets/PretendardVariable.subset.68-DS9B48d0.woff2","/assets/PretendardVariable.subset.69-YT16ymcp.woff2","/assets/PretendardVariable.subset.7-E2HaA55t.woff2","/assets/PretendardVariable.subset.70-BUXiAGMT.woff2","/assets/PretendardVariable.subset.71-DuPZj8us.woff2","/assets/PretendardVariable.subset.72-pYYGrEQR.woff2","/assets/PretendardVariable.subset.73-DMrK970F.woff2","/assets/PretendardVariable.subset.74-D4tQnymK.woff2","/assets/PretendardVariable.subset.75-CxKdrRNf.woff2","/assets/PretendardVariable.subset.76-DhPm2b_q.woff2","/assets/PretendardVariable.subset.77-DwaxqOC8.woff2","/assets/PretendardVariable.subset.78-DhqRbBzT.woff2","/assets/PretendardVariable.subset.79-XpoyPP38.woff2","/assets/PretendardVariable.subset.8-CRbJhhyA.woff2","/assets/PretendardVariable.subset.80-DsV9Qp_h.woff2","/assets/PretendardVariable.subset.81-BZzF9Hb3.woff2","/assets/PretendardVariable.subset.82-BgAHe30u.woff2","/assets/PretendardVariable.subset.83-DF-zBLLe.woff2","/assets/PretendardVariable.subset.84-Brb8EsYQ.woff2","/assets/PretendardVariable.subset.85-Byo_x2hf.woff2","/assets/PretendardVariable.subset.86-XG7lTN_6.woff2","/assets/PretendardVariable.subset.87-Lzui2vbK.woff2","/assets/PretendardVariable.subset.88-CqX6JSgh.woff2","/assets/PretendardVariable.subset.89-DOzqWPpX.woff2","/assets/PretendardVariable.subset.9-Btb3bmS6.woff2","/assets/PretendardVariable.subset.90-BF7RiZjm.woff2","/assets/PretendardVariable.subset.91-Csm0YNoH.woff2","/assets/PrivateRoute-DNx-fEqy.js","/assets/abnfDiagram-VCTEODGH-CR5OsixZ.js","/assets/alert-dialog-BSrDvBUg.js","/assets/analytics-BZG8DNg_.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-BM_zKlyp.js","/assets/arc-C3loXFXs.js","/assets/architectureDiagram-5GKGNRK7-CgT4nDNT.js","/assets/avatar-B-dtsvWG.js","/assets/avatar-stack-Da-dm4lc.js","/assets/badge-L0aHPHFj.js","/assets/band-LSMEoc8B.js","/assets/band-numerics-BNFGi8B_.js","/assets/bar-chart-renderer-DTn7j_83.js","/assets/blockDiagram-I7D4REHJ-DXmISDgb.js","/assets/board-detail-CPdcAOPc.js","/assets/board-document-CsHPkg0U.js","/assets/board-export-D9n1yFja.js","/assets/board-follow-bridge-k7YCBVki.js","/assets/board-view-CoqklSkR.js","/assets/brand-ground-Cob2sSKQ.js","/assets/brand-notice-B8_Ge84C.js","/assets/c4Diagram-7LVT6UL2-DYaIH5Qn.js","/assets/channel-LnyLEQQA.js","/assets/chart-X5oh-caZ.js","/assets/chart-editor-panel-EzLiW9rF.js","/assets/chart-object-layer-Do6yoV9T.js","/assets/chat-CXBbnr24.js","/assets/chat-anchor-YS0HneKI.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-live-Bl9XJymf.js","/assets/chat-page-CfX9ZfBR.js","/assets/chat-panel-BqKjw4CA.js","/assets/chat-panel-context-IPC_Q1ld.js","/assets/chat-panel-slot-BbkVB1-7.js","/assets/checkbox-CDb22YJ6.js","/assets/chunk-2Q5K7J3B-XGmespz5.js","/assets/chunk-5VM5RSS4-BoXAKasc.js","/assets/chunk-F27PBJKO-DeddWu2y.js","/assets/chunk-IMKFNOWR-Qbomg2El.js","/assets/chunk-JWPE2WC7-B5GiRR6t.js","/assets/chunk-POPQ4Y6H-73ioqivX.js","/assets/chunk-SVP7TREG-2TlQEkuW.js","/assets/chunk-TICWLB2K-DUNK4EDB.js","/assets/chunk-XXDRQBXY-BMjviX9x.js","/assets/classDiagram-ZZMXUADV-CnQbHbmZ.js","/assets/classDiagram-v2-VYDZK3BY-ChglI1eu.js","/assets/code-language-packs-C5pecr0e.js","/assets/color-swatch-button-BFc9WRVY.js","/assets/conditional-format-panel-BXDsf5Vw.js","/assets/consent-page-Bj3C44ww.js","/assets/context-menu-DZhWWbgb.js","/assets/copy-demo-page-BjUNWFUs.js","/assets/cose-bilkent-JH36ORCC-BqUbVNQ6.js","/assets/custom-emoji-dialog-_uzjamB-.js","/assets/cynefin-OW5HDTMX-B75g3G3U.js","/assets/cynefinDiagram-5FMLGOSQ-Bja77tgN.js","/assets/cytoscape.esm-B5hRlaKM.js","/assets/dagre-GXQ25YYZ-DzLoldSm.js","/assets/data-validation-panel-Bvos8fqp.js","/assets/datasource-dialog-NcyLJcZT.js","/assets/datasource-selector-DGXVLuTK.js","/assets/datasource-view-BWizbuEB.js","/assets/datasource.messages-CHs3F_bV.js","/assets/datasources-qq_2O5Pu.js","/assets/date-cell-CkY8it5o.js","/assets/date-format-preference-DjRWYys-.js","/assets/default-light-BnrpJ8tx.js","/assets/defaultLocale-DgrMWvls.js","/assets/diagram-S7CK7UJ4-8vWDAV7z.js","/assets/diagram-UQ7AKVKN-DE_A_w5t.js","/assets/diagram-VSXAHHWV-D0pugx6i.js","/assets/diagram-VX7I27RA-WDbyaMzb.js","/assets/diagram-Z3DM3KII-FbRUDy5h.js","/assets/docs-detail-D8_yZe5H.js","/assets/docs-formatting-toolbar-C9_XPq9i.js","/assets/document-analytics-DM5eGQlu.js","/assets/document-detail-C68MKu_R.js","/assets/document-link-CIkr1Bqw.js","/assets/document-list-utils-B1KNoc6O.js","/assets/document-list-yBwPLd3l.js","/assets/document-thumbnail-CQNDbJed.js","/assets/document-type-meta-CzAGhR9c.js","/assets/documents-Cu-I8g9u.js","/assets/docx-actions-CeJHsdkC.js","/assets/dropdown-menu-DtvI7_EE.js","/assets/ebnfDiagram-PWID7BFC-CO7FUjO_.js","/assets/editorial-DETxKE4S.css","/assets/emoji-glyph-BCJEvIcA.js","/assets/emoji-picker-BpZvJiZ0.js","/assets/emoji.messages-BD_W9YYj.js","/assets/en_US-CXU-zV-M.js","/assets/en_US-DPWirPJO.js","/assets/erDiagram-RLTQ6QDP-D4rIQh8N.js","/assets/export-utils-B4GfC5Hx.js","/assets/file-detail-Hg5Ud5Hw.js","/assets/file-meta-BEb2gGlz.js","/assets/files-DrqsEkEX.js","/assets/fit-to-content-DJZ974OA.js","/assets/flowDiagram-HODETNUW-BCMnY3BJ.js","/assets/folders-BUSQLdqC.js","/assets/font-catalog.full-BFIG_3B1.js","/assets/font-files.data-DllK_8W5.js","/assets/font-size-picker-CLKzMrz3.js","/assets/footer-C_PMVt3c.js","/assets/form-detail-Clf6DGrX.js","/assets/form-renderer-CjN8r2tM.js","/assets/form-respond-page-Hbkm-H59.js","/assets/form-responses-tab-Cbet1DAG.js","/assets/format-fC6Ld3Jx.js","/assets/friendly-BUsWpCOT.css","/assets/ganttDiagram-EL5Y4UJY-BQ3D7ZY_.js","/assets/generic-file-view-D6JaOmXg.js","/assets/gitGraphDiagram-WWUBYQGX-BjVh519Y.js","/assets/gowun-batang-korean-400-normal-B01U8-a5.woff2","/assets/gowun-batang-korean-700-normal-CH9Iz3IW.woff2","/assets/gowun-dodum-korean-400-normal-kyfibGs5.woff2","/assets/group-channels-C1QoSXvU.js","/assets/history-panel-B0DOdfFU.js","/assets/history-panel-lazy-fGvQxB9I.js","/assets/image-cache-DQDZ1MI0.js","/assets/image-object-layer-D7s2O2m4.js","/assets/image-upload-BNP0gepA.js","/assets/index-33VDpobl.js","/assets/index-4dSfqZlR.js","/assets/index-BKhD5gIk.js","/assets/index-BWXpDKo6.js","/assets/index-D-8gGGFB.js","/assets/index-Dvuwb42S.css","/assets/infoDiagram-27XIBGKW-DiNv5PHz.js","/assets/init-CPfenWnL.js","/assets/input-BfXL--ON.js","/assets/invite-accept-PYtIwZsw.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-C41q3TmF.js","/assets/ishikawaDiagram-5VMMS53U-CHUVI-m9.js","/assets/journeyDiagram-3NMN7TZE-CquAMg4x.js","/assets/kanban-definition-UXKFOSKX-CiMmbC2t.js","/assets/katex-DT0IW_7V.js","/assets/label-DxGfnHhx.js","/assets/lakehouse-feature-C2dCiL8W.js","/assets/last-section-Hu9bg_nT.js","/assets/layout-DsLXnL5t.js","/assets/layout-Fwdwb8nr.js","/assets/linear-BKp0jDzz.js","/assets/list-empty-state-BI22Sruc.js","/assets/load-error-state-9RNspSu8.js","/assets/marketing-page-QymeP69P.js","/assets/master-DntNhSD2.js","/assets/memory-BrFEEzci.js","/assets/mermaid.core-C2Y-cS0t.js","/assets/messages-B-OQiITU.js","/assets/messages-BybLl1UO.js","/assets/messages-CZQ6RwnP.js","/assets/messages-C_JryadV.js","/assets/messages-D9yRroSZ.js","/assets/messages-DcqRk4fT.js","/assets/migrate-BbZcJxwU.js","/assets/mindmap-definition-YA3MSWOX-B3sg3y3n.js","/assets/mobile-slides-view-3EBQSSQz.js","/assets/moderation-rCO30dSR.js","/assets/modifiers.esm-C-AbNBAn.js","/assets/newsreader-latin-ext-opsz-normal-BQn1nviT.woff2","/assets/newsreader-latin-opsz-normal-s-izfB6B.woff2","/assets/not-found-page-OORNcsbf.js","/assets/notes-detail-DinKOXlU.js","/assets/notes-editor-engine-_iYbqLmW.js","/assets/notes-toolbar-CgAc1-jG.js","/assets/notes-zoom-BGr-eTgU.js","/assets/nunito-latin-ext-wght-normal-CXYtwYOx.woff2","/assets/nunito-latin-wght-normal-BzFMHfZw.woff2","/assets/oauth-Dk2g0tj0.js","/assets/ordinal-BMac1Knn.js","/assets/page-BvCqf0n-.js","/assets/page-CbyWYAec.js","/assets/page-DKrPAc_B.js","/assets/page-DXTn-3wb.js","/assets/page-Dmr5mapa.js","/assets/page-GiMrTlNy.js","/assets/page-title-Do369cHZ.js","/assets/pdf-CWEvWXUR.js","/assets/pdf-CotEkaN3.js","/assets/pdf-actions-DE1TKDYC.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-B9XuUUQg.js","/assets/pickers.messages-CkJm34kn.js","/assets/pieDiagram-E7YTZNPT-BWEsTsPl.js","/assets/pivot-editor-panel-BL-7dhOQ.js","/assets/platform-Bq3Fyw6w.js","/assets/popover-DDKNgR94.js","/assets/pptx-actions-DpRMOTG7.js","/assets/pretendardvariable-dynamic-subset-DLraP7fJ.css","/assets/preview-surface-CIhEbEa3.js","/assets/profile-card-B7Z5lY0A.js","/assets/public-templates-Cf0fk7Og.js","/assets/purify.es-DLk4jinj.js","/assets/quadrantDiagram-AXDQQJYC-B3S4bnBo.js","/assets/radio-group-BUQykBxW.js","/assets/railroadDiagram-O6MQD6OU-ChRWPe4L.js","/assets/report-DnUgcDzF.js","/assets/report-queue-C6Wh8J-V.js","/assets/requirementDiagram-BXWQKSXE-BHq95bwX.js","/assets/revision-preview-U-Iyooq8.js","/assets/ruler-backdrop-ZImpwZrJ.js","/assets/sankeyDiagram-P5KCCOFB-ByK9xmDp.js","/assets/scroll-behavior-DWXiFXqA.js","/assets/section-head-C92bNndU.js","/assets/section-ucXZ1ljG.js","/assets/select-DMV1WGRd.js","/assets/send-to-chat-D5UM1dI7.js","/assets/separator-DrJ2AaxM.js","/assets/sequenceDiagram-WJ2MYXX4-CX1ehfme.js","/assets/shape-BqDpHGLO.js","/assets/shape-object-layer-CiqSClwN.js","/assets/share-card-sync-qQLd2g6S.js","/assets/share-links-N-AtCHjP.js","/assets/shared-document-BRfACSRT.js","/assets/sheet-core-B90ylsDv.js","/assets/sheet-formula-eval-CSrb5OSM.js","/assets/sheet-formula-parser-COODFtne.js","/assets/sheet-import-actions-6pXVKKy7.js","/assets/sheet-view-UJVw33jE.js","/assets/shortcuts-help-dialog-Bxo6RHQF.js","/assets/side-panel-layout-C8uHt5YX.js","/assets/site-header-B0USnytN.js","/assets/site-pages-aularw-B.js","/assets/sizeCapture-INFHLROL-B_t8oh75.js","/assets/skeleton-7MfpO8hg.js","/assets/slider-DsNztm1E.js","/assets/slides-detail-uvdG7JpI.js","/assets/slides-editor-engine-B9WUnwVj.js","/assets/slides-fit-chip-k5-oxxyK.js","/assets/slides-image-input-DxmMQIxn.js","/assets/slides-view-BpbTTC5x.js","/assets/slides-view-memory-vCzEtkt5.js","/assets/slides.messages-CIHsXsv-.js","/assets/stateDiagram-D77RDMKH-oANc44Cg.js","/assets/stateDiagram-v2-MP3YSRHH-DnqVLHjV.js","/assets/string-BF3MuzBP.js","/assets/swimlanes-42K2YHIH-BxhHQZxP.js","/assets/swimlanesDiagram-VR7AAH4N-DIsSKndD.js","/assets/switch-BbLa619U.js","/assets/table-CI9MRIAF.js","/assets/table-grid-picker-_PHK3sCx.js","/assets/tabs-Du-3zd1C.js","/assets/template-category-items-BNATPG2N.js","/assets/template-gallery-CagJgbTm.js","/assets/template-landing-xFSHFrRv.js","/assets/template-review-queue-CtScWdMn.js","/assets/text-edit-section-C-YjxTOy.js","/assets/textarea-B-xMTBR-.js","/assets/theme-panel-qPnnGfjz.js","/assets/theme-toggle-DSdnudOa.js","/assets/thread-view-BFwPQySk.js","/assets/thumbhash-DbUuSgLR.js","/assets/thumbnails-C85L_oNh.js","/assets/time-BsJbmj-8.js","/assets/timeline-definition-24CTP7MA-CRH-yGaG.js","/assets/toggle-BwAp3gQX.js","/assets/toolbar-P722_PJh.js","/assets/toolbar.messages-CaLNMWlk.js","/assets/trash-page-m_yiT7cY.js","/assets/unread-dot-BcOtyuhc.js","/assets/upload-kind-BXbM9rVj.js","/assets/upload-panel-BaO51GYq.js","/assets/upload-queue-BW4RHV5n.js","/assets/use-account-settings-DmgvkY6B.js","/assets/use-case-prompt-DR2U805r.js","/assets/use-chat-Cv39BK7q.js","/assets/use-chat-badge-Cp_pMC8t.js","/assets/use-chat-stream-Dt6x0qFr.js","/assets/use-coarse-pointer-CyTR7QUx.js","/assets/use-discussion-signal-0a4mgmgn.js","/assets/use-mobile-sheet-gestures-ogXdMEow.js","/assets/use-moderation-BoiuHK6Z.js","/assets/use-object-layer-BlUzLF0P.js","/assets/use-presence-reporter-B9CNyynu.js","/assets/use-presence-updater-2jqyhS_i.js","/assets/use-record-views-CZPkBmeO.js","/assets/use-reveal-DN35NuCr.js","/assets/use-revision-history-B9ZSztEe.js","/assets/use-send-to-chat-mi3KMcO9.js","/assets/use-thumbnail-auto-capture-D5PNs7-j.js","/assets/use-view-analytics-DjYvJupg.js","/assets/use-workspace-members-D4PaDrgK.js","/assets/use-workspace-nav-items-BqIdGmbN.js","/assets/vendor-app-CQNu3nGK.js","/assets/vendor-jszip-CBmduoKo.js","/assets/vendor-react-p41r45KJ.js","/assets/vendor-ui-cv1lxcaV.js","/assets/vendor-ui-history-BypCYaVx.js","/assets/vendor-yorkie-CdrdxM-R.js","/assets/vennDiagram-4TSXK5OY-9a5jlHJE.js","/assets/views-trend-chart-CIIOA09j.js","/assets/wardleyDiagram-VM6X3IG4-DlvkKOnm.js","/assets/wb-button-T8LBEQdZ.js","/assets/webhook-copy-Bk3Th4zF.js","/assets/webhook-detail-page-DUsFq2Hm.js","/assets/webhooks-section-Bysg-Spe.js","/assets/workspace-analytics-FalL-2FQ.js","/assets/workspace-documents-qZx_yBlp.js","/assets/workspace-home-DrDwg8MT.js","/assets/workspace-settings-CWpZFECj.js","/assets/workspace-templates-Bgt2O_qu.js","/assets/xlsx-drawing-parser-CTUeSTlq.js","/assets/xychartDiagram-S5SC5T6Z-s4jdoap6.js","/assets/yield-BWBTy4PO.js","/assets/yorkie-array-remove-NPEez_8d.js","/assets/yorkie-board-store-CLk77-M3.js","/assets/yorkie-doc-store-DNvvchdO.js","/assets/yorkie-plain-DYP9Oliv.js","/assets/yorkie-slides-store-CKz-wMkI.js","/assets/zoom-anchor-D_bV9eDG.js","/assets/zoom-control-DRslwv_e.js","/assets/zoom-labels-DW2iJYdc.js","/assets/zoom-persistence-Clo564E1.js","/assets/zoom-toast-C9JFJ0-e.js"]};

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
