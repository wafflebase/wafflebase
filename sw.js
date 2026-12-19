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
const MANIFEST = {"version":"677347cf702484dd","base":"/","precache":["/assets/PrivateRoute-s1l6cuVB.js","/assets/analytics-Ci4gvjhj.js","/assets/chat-BRbYO6uV.js","/assets/chat-live-7mO-i70f.js","/assets/index-CvtEiKkX.js","/assets/index-Cz6PmzNH.css","/assets/ios-shell-C41q3TmF.js","/assets/messages-BybLl1UO.js","/assets/page-title-Do369cHZ.js","/assets/use-account-settings-DmgvkY6B.js","/assets/use-chat-badge-Di3dHImp.js","/assets/use-chat-stream-CA6kI5bo.js","/assets/use-presence-reporter-By5z5Yk3.js","/assets/use-record-views-B3tfjdMc.js","/assets/use-view-analytics-BMqeEeMY.js","/assets/vendor-app-CQNu3nGK.js","/assets/vendor-react-p41r45KJ.js","/assets/vendor-ui-cv1lxcaV.js","/assets/vendor-yorkie-CdrdxM-R.js"],"assets":["/assets/AuthorAvatar-DUZGz_Xf.js","/assets/CommentSidePanel-DRdQMNa2.js","/assets/CommentThreadCard-C6lIvOuf.js","/assets/IconAdjustmentsHorizontal-pJyeTsoU.js","/assets/IconAlertTriangle-l9rnxQ9R.js","/assets/IconAlignJustified-DuXxyST7.js","/assets/IconArrowDown-32mUi0JP.js","/assets/IconArrowUp-BniVrO9g.js","/assets/IconBorderAll-BAgVMvTJ.js","/assets/IconBrush-DnUyfgMQ.js","/assets/IconCalendar-D7mNYNlZ.js","/assets/IconChevronRight-DT_O5qii.js","/assets/IconChevronUp-BdnQFUop.js","/assets/IconCopy-4c4PDNZw.js","/assets/IconCut-bSsZNLER.js","/assets/IconDots-CpoYdRt6.js","/assets/IconDotsVertical-DCnRzMUM.js","/assets/IconDownload-sL_2hN7H.js","/assets/IconExternalLink-B-5DQXzK.js","/assets/IconEye-DijvDsKb.js","/assets/IconEyeOff-DyBvhS06.js","/assets/IconHash-dpTQuR9R.js","/assets/IconLetterT-CuQ9inun.js","/assets/IconLink-05xqTU5r.js","/assets/IconList-B6LFQw_O.js","/assets/IconListCheck-zaawigh4.js","/assets/IconLock-B6iS-cVV.js","/assets/IconMessagePlus-Cuyzw73_.js","/assets/IconPalette-Czp3up5y.js","/assets/IconPencil-Dwr6PfVg.js","/assets/IconPhoto-CuJEwNo4.js","/assets/IconPlayerPlay-BZf9Lp6-.js","/assets/IconPlus-DmGd74Wv.js","/assets/IconRowInsertTop-KReZ7BTY.js","/assets/IconSearch-BnWGBTjl.js","/assets/IconStrikethrough-CBkZHSGY.js","/assets/IconTable-BN88WlT3.js","/assets/IconTrash-CLx-Qgdm.js","/assets/IconUser-cMeFd5-g.js","/assets/IconUserPlus-DJ64OeMg.js","/assets/IconUsers-DNJkq7Jh.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout--TVHAGh5.js","/assets/PretendardVariable.subset.0-BHUkWNFR.woff2","/assets/PretendardVariable.subset.1-C-__qv6_.woff2","/assets/PretendardVariable.subset.10-DzSWztS8.woff2","/assets/PretendardVariable.subset.11-CqVmlKJn.woff2","/assets/PretendardVariable.subset.12-BHuZSgT0.woff2","/assets/PretendardVariable.subset.13-C42mj_j2.woff2","/assets/PretendardVariable.subset.14-Bl512uUX.woff2","/assets/PretendardVariable.subset.15-D04iXIE3.woff2","/assets/PretendardVariable.subset.16-BQUnS2GX.woff2","/assets/PretendardVariable.subset.17-BfZSA-Xc.woff2","/assets/PretendardVariable.subset.18-CwAxMC3C.woff2","/assets/PretendardVariable.subset.19-CJu4Zcdo.woff2","/assets/PretendardVariable.subset.2-dCZkyKLw.woff2","/assets/PretendardVariable.subset.20-Ig1-z3n5.woff2","/assets/PretendardVariable.subset.21-yKPEdLXC.woff2","/assets/PretendardVariable.subset.22-CSqxKoOs.woff2","/assets/PretendardVariable.subset.23-DK80wi0t.woff2","/assets/PretendardVariable.subset.24-CmkE8Q8D.woff2","/assets/PretendardVariable.subset.25-CsoWBIZB.woff2","/assets/PretendardVariable.subset.26-Sozl8dw8.woff2","/assets/PretendardVariable.subset.27-CT6nuW9L.woff2","/assets/PretendardVariable.subset.28-CpO0Y96p.woff2","/assets/PretendardVariable.subset.29-D6hjrUWm.woff2","/assets/PretendardVariable.subset.3-Dqw33sf4.woff2","/assets/PretendardVariable.subset.30-CWDM1c0J.woff2","/assets/PretendardVariable.subset.31-CdmyZ5mm.woff2","/assets/PretendardVariable.subset.32-CGnFWD2i.woff2","/assets/PretendardVariable.subset.33--0OT__YQ.woff2","/assets/PretendardVariable.subset.34-CaCS33Md.woff2","/assets/PretendardVariable.subset.35-DWFYRGLp.woff2","/assets/PretendardVariable.subset.36-Dn5IBRQB.woff2","/assets/PretendardVariable.subset.37-BD6FyOtY.woff2","/assets/PretendardVariable.subset.38-D4hu443z.woff2","/assets/PretendardVariable.subset.39-B_7wfth9.woff2","/assets/PretendardVariable.subset.4-Bvh2YGoc.woff2","/assets/PretendardVariable.subset.40-BDaOfdUe.woff2","/assets/PretendardVariable.subset.41-BUACvzZC.woff2","/assets/PretendardVariable.subset.42-Dp-5mnyL.woff2","/assets/PretendardVariable.subset.43-DHdpry7N.woff2","/assets/PretendardVariable.subset.44-qHopVhdd.woff2","/assets/PretendardVariable.subset.45-BniyRFfm.woff2","/assets/PretendardVariable.subset.46-BMRq7xC-.woff2","/assets/PretendardVariable.subset.47-B-cWO2pw.woff2","/assets/PretendardVariable.subset.48-Ct-fWrPO.woff2","/assets/PretendardVariable.subset.49-BblQVys9.woff2","/assets/PretendardVariable.subset.5-K_MNGNCe.woff2","/assets/PretendardVariable.subset.50-C8IyFH7L.woff2","/assets/PretendardVariable.subset.51-Bxd0gTAs.woff2","/assets/PretendardVariable.subset.52-CNgqKOOJ.woff2","/assets/PretendardVariable.subset.53-BSRnyb-u.woff2","/assets/PretendardVariable.subset.54-Dt2-cQkx.woff2","/assets/PretendardVariable.subset.55-jFgflYjX.woff2","/assets/PretendardVariable.subset.56-BwZdvJZQ.woff2","/assets/PretendardVariable.subset.57-BwFDg-Fs.woff2","/assets/PretendardVariable.subset.58-DlucQts_.woff2","/assets/PretendardVariable.subset.59-CMkWjhdo.woff2","/assets/PretendardVariable.subset.6-Bxhohlcm.woff2","/assets/PretendardVariable.subset.60-CeHezjjf.woff2","/assets/PretendardVariable.subset.61-PUuTnod4.woff2","/assets/PretendardVariable.subset.62-DGSAWCfb.woff2","/assets/PretendardVariable.subset.63-B35xsm4O.woff2","/assets/PretendardVariable.subset.64-CTbrgYF9.woff2","/assets/PretendardVariable.subset.65-B66rjuyf.woff2","/assets/PretendardVariable.subset.66-C3HqaDeY.woff2","/assets/PretendardVariable.subset.67-BmuXdlDy.woff2","/assets/PretendardVariable.subset.68-DS9B48d0.woff2","/assets/PretendardVariable.subset.69-YT16ymcp.woff2","/assets/PretendardVariable.subset.7-E2HaA55t.woff2","/assets/PretendardVariable.subset.70-BUXiAGMT.woff2","/assets/PretendardVariable.subset.71-DuPZj8us.woff2","/assets/PretendardVariable.subset.72-pYYGrEQR.woff2","/assets/PretendardVariable.subset.73-DMrK970F.woff2","/assets/PretendardVariable.subset.74-D4tQnymK.woff2","/assets/PretendardVariable.subset.75-CxKdrRNf.woff2","/assets/PretendardVariable.subset.76-DhPm2b_q.woff2","/assets/PretendardVariable.subset.77-DwaxqOC8.woff2","/assets/PretendardVariable.subset.78-DhqRbBzT.woff2","/assets/PretendardVariable.subset.79-XpoyPP38.woff2","/assets/PretendardVariable.subset.8-CRbJhhyA.woff2","/assets/PretendardVariable.subset.80-DsV9Qp_h.woff2","/assets/PretendardVariable.subset.81-BZzF9Hb3.woff2","/assets/PretendardVariable.subset.82-BgAHe30u.woff2","/assets/PretendardVariable.subset.83-DF-zBLLe.woff2","/assets/PretendardVariable.subset.84-Brb8EsYQ.woff2","/assets/PretendardVariable.subset.85-Byo_x2hf.woff2","/assets/PretendardVariable.subset.86-XG7lTN_6.woff2","/assets/PretendardVariable.subset.87-Lzui2vbK.woff2","/assets/PretendardVariable.subset.88-CqX6JSgh.woff2","/assets/PretendardVariable.subset.89-DOzqWPpX.woff2","/assets/PretendardVariable.subset.9-Btb3bmS6.woff2","/assets/PretendardVariable.subset.90-BF7RiZjm.woff2","/assets/PretendardVariable.subset.91-Csm0YNoH.woff2","/assets/PrivateRoute-s1l6cuVB.js","/assets/abnfDiagram-VCTEODGH-CR5OsixZ.js","/assets/alert-dialog-4DSDsJe9.js","/assets/analytics-Ci4gvjhj.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-DQlzT_iU.js","/assets/arc-C3loXFXs.js","/assets/architectureDiagram-5GKGNRK7-CgT4nDNT.js","/assets/avatar-Dwbh6grs.js","/assets/avatar-stack-C_QLPmhz.js","/assets/badge-BIQBvBkf.js","/assets/band-LSMEoc8B.js","/assets/band-numerics-BNFGi8B_.js","/assets/bar-chart-renderer-CAgb4E9L.js","/assets/blockDiagram-I7D4REHJ-DXmISDgb.js","/assets/board-detail-CDL5gXZA.js","/assets/board-document-CsHPkg0U.js","/assets/board-export-DyZ4f3cY.js","/assets/board-follow-bridge-k7YCBVki.js","/assets/board-view-Cy0OXOGv.js","/assets/brand-ground-Cob2sSKQ.js","/assets/brand-notice-B8_Ge84C.js","/assets/c4Diagram-7LVT6UL2-DYaIH5Qn.js","/assets/channel-LnyLEQQA.js","/assets/chart-D328J25r.js","/assets/chart-editor-panel-BFfBwiNc.js","/assets/chart-object-layer-B6m-7RbP.js","/assets/chat-BRbYO6uV.js","/assets/chat-anchor-DjFgbaZZ.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-live-7mO-i70f.js","/assets/chat-page-CmvkIg85.js","/assets/chat-panel-BufeZupK.js","/assets/chat-panel-context-BNOfU3Oe.js","/assets/chat-panel-slot-iqzOMmXZ.js","/assets/checkbox-CgoIy1KN.js","/assets/chunk-2Q5K7J3B-XGmespz5.js","/assets/chunk-5VM5RSS4-BoXAKasc.js","/assets/chunk-F27PBJKO-DeddWu2y.js","/assets/chunk-IMKFNOWR-Qbomg2El.js","/assets/chunk-JWPE2WC7-B5GiRR6t.js","/assets/chunk-POPQ4Y6H-73ioqivX.js","/assets/chunk-SVP7TREG-2TlQEkuW.js","/assets/chunk-TICWLB2K-DUNK4EDB.js","/assets/chunk-XXDRQBXY-BMjviX9x.js","/assets/classDiagram-ZZMXUADV-CnQbHbmZ.js","/assets/classDiagram-v2-VYDZK3BY-ChglI1eu.js","/assets/code-language-packs-C5pecr0e.js","/assets/color-swatch-button-k6_E2bhJ.js","/assets/conditional-format-panel-Zmi5qLor.js","/assets/consent-page-CLwKy8rp.js","/assets/context-menu-B6fT9u9J.js","/assets/copy-demo-page-Dm60bmkt.js","/assets/cose-bilkent-JH36ORCC-BqUbVNQ6.js","/assets/custom-emoji-dialog-BEtMINnM.js","/assets/cynefin-OW5HDTMX-B75g3G3U.js","/assets/cynefinDiagram-5FMLGOSQ-Bja77tgN.js","/assets/cytoscape.esm-B5hRlaKM.js","/assets/dagre-GXQ25YYZ-DzLoldSm.js","/assets/data-validation-panel-B6M9u7Ed.js","/assets/datasource-dialog-8Jj7IKVi.js","/assets/datasource-selector-DkKw4Z3u.js","/assets/datasource-view-B-a5FU9L.js","/assets/datasource.messages-CHs3F_bV.js","/assets/datasources-CHDHxZeB.js","/assets/date-cell-eukhAYcU.js","/assets/date-format-preference-DjRWYys-.js","/assets/default-light-BnrpJ8tx.js","/assets/defaultLocale-DgrMWvls.js","/assets/diagram-S7CK7UJ4-8vWDAV7z.js","/assets/diagram-UQ7AKVKN-DE_A_w5t.js","/assets/diagram-VSXAHHWV-D0pugx6i.js","/assets/diagram-VX7I27RA-WDbyaMzb.js","/assets/diagram-Z3DM3KII-FbRUDy5h.js","/assets/docs-detail-C60qNwh0.js","/assets/docs-formatting-toolbar-D3frJQ11.js","/assets/document-analytics-NxU9q72C.js","/assets/document-detail-CrUA89Z-.js","/assets/document-link-BZcrvet3.js","/assets/document-list-Ce2-mwvM.js","/assets/document-list-utils-CFWFts2e.js","/assets/document-thumbnail-DBKPt0Vz.js","/assets/document-type-meta-CcDsN7y6.js","/assets/documents-4JaEj_4K.js","/assets/docx-actions-DhXWKbsq.js","/assets/dropdown-menu-DUTdELSI.js","/assets/ebnfDiagram-PWID7BFC-CO7FUjO_.js","/assets/editorial-DETxKE4S.css","/assets/emoji-glyph-pJg2x84s.js","/assets/emoji-picker-4UlQP6po.js","/assets/emoji.messages-BD_W9YYj.js","/assets/en_US-CXU-zV-M.js","/assets/en_US-DPWirPJO.js","/assets/erDiagram-RLTQ6QDP-D4rIQh8N.js","/assets/export-utils-CMEFoWUI.js","/assets/file-detail-H46tKDO7.js","/assets/file-meta-BEb2gGlz.js","/assets/files-Bpe25eYp.js","/assets/fit-to-content-DJZ974OA.js","/assets/flowDiagram-HODETNUW-BCMnY3BJ.js","/assets/folders-jFmEEtBv.js","/assets/font-catalog.full-BFIG_3B1.js","/assets/font-files.data-DllK_8W5.js","/assets/font-size-picker-CXBi51Ae.js","/assets/footer-B409LEXR.js","/assets/form-detail-BvUfv41Q.js","/assets/form-renderer-CeHX2pEb.js","/assets/form-respond-page-CuoXH_L_.js","/assets/form-responses-tab-tKI88dTt.js","/assets/format-BROWbGs8.js","/assets/friendly-BUsWpCOT.css","/assets/ganttDiagram-EL5Y4UJY-BQ3D7ZY_.js","/assets/generic-file-view-CjaRuKo5.js","/assets/gitGraphDiagram-WWUBYQGX-BjVh519Y.js","/assets/gowun-batang-korean-400-normal-B01U8-a5.woff2","/assets/gowun-batang-korean-700-normal-CH9Iz3IW.woff2","/assets/gowun-dodum-korean-400-normal-kyfibGs5.woff2","/assets/group-channels-C1QoSXvU.js","/assets/history-panel-BzrXdO7s.js","/assets/history-panel-lazy-CPfsegNd.js","/assets/image-cache-DQDZ1MI0.js","/assets/image-object-layer-D7s2O2m4.js","/assets/image-upload-CDO9Wal6.js","/assets/index-5ZIUQbo5.js","/assets/index-BWXpDKo6.js","/assets/index-CvtEiKkX.js","/assets/index-Cz6PmzNH.css","/assets/index-pUZV8yVB.js","/assets/index-qQjdzbEM.js","/assets/infoDiagram-27XIBGKW-DiNv5PHz.js","/assets/init-CPfenWnL.js","/assets/input-BbBmi0zj.js","/assets/invite-accept-CDp16lXC.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-C41q3TmF.js","/assets/ishikawaDiagram-5VMMS53U-CHUVI-m9.js","/assets/journeyDiagram-3NMN7TZE-CquAMg4x.js","/assets/kanban-definition-UXKFOSKX-CiMmbC2t.js","/assets/katex-DT0IW_7V.js","/assets/label-CPYILR6x.js","/assets/lakehouse-feature-Be_7Kseq.js","/assets/last-section-Hu9bg_nT.js","/assets/layout-DsLXnL5t.js","/assets/layout-Fwdwb8nr.js","/assets/linear-BKp0jDzz.js","/assets/list-empty-state-BjFSadvP.js","/assets/load-error-state-DTdU3NYo.js","/assets/marketing-page-ByHBc720.js","/assets/master-DntNhSD2.js","/assets/memory-BrFEEzci.js","/assets/mermaid.core-C2Y-cS0t.js","/assets/messages-B-OQiITU.js","/assets/messages-BybLl1UO.js","/assets/messages-C_JryadV.js","/assets/messages-D9yRroSZ.js","/assets/messages-DcqRk4fT.js","/assets/messages-MjJetLzC.js","/assets/migrate-BbZcJxwU.js","/assets/mindmap-definition-YA3MSWOX-B3sg3y3n.js","/assets/mobile-slides-view-BQIQ79np.js","/assets/moderation-c6X8l9Z6.js","/assets/modifiers.esm-C-AbNBAn.js","/assets/newsreader-latin-ext-opsz-normal-BQn1nviT.woff2","/assets/newsreader-latin-opsz-normal-s-izfB6B.woff2","/assets/not-found-page-BRiAjxgh.js","/assets/notes-detail-QgdYy3e9.js","/assets/notes-editor-engine-_iYbqLmW.js","/assets/notes-toolbar-fO6_6st6.js","/assets/notes-zoom-DoXSfptu.js","/assets/nunito-latin-ext-wght-normal-CXYtwYOx.woff2","/assets/nunito-latin-wght-normal-BzFMHfZw.woff2","/assets/oauth-BF2N4QTY.js","/assets/ordinal-BMac1Knn.js","/assets/page-CMnJIEW5.js","/assets/page-DEKBxc4s.js","/assets/page-DFe5HfN5.js","/assets/page-Dmr5mapa.js","/assets/page-DyBNWnmF.js","/assets/page-kmVywH0j.js","/assets/page-title-Do369cHZ.js","/assets/pdf-CWEvWXUR.js","/assets/pdf-CotEkaN3.js","/assets/pdf-actions-BMQ0ASLZ.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-B9XuUUQg.js","/assets/pickers.messages-CkJm34kn.js","/assets/pieDiagram-E7YTZNPT-BWEsTsPl.js","/assets/pivot-editor-panel-DNJKHZCI.js","/assets/platform-Bq3Fyw6w.js","/assets/popover-BV_GY_Xr.js","/assets/pptx-actions-u4-xgt7G.js","/assets/pretendardvariable-dynamic-subset-DLraP7fJ.css","/assets/preview-surface-B0hiBEP2.js","/assets/profile-card-9jIsorjj.js","/assets/public-templates-CEw4508X.js","/assets/purify.es-DLk4jinj.js","/assets/quadrantDiagram-AXDQQJYC-B3S4bnBo.js","/assets/radio-group-BCXOL0D-.js","/assets/railroadDiagram-O6MQD6OU-ChRWPe4L.js","/assets/report-DnUgcDzF.js","/assets/report-queue-BV9z7Bzb.js","/assets/requirementDiagram-BXWQKSXE-BHq95bwX.js","/assets/revision-preview-uyoxPFg2.js","/assets/ruler-backdrop-CFBkjCLv.js","/assets/sankeyDiagram-P5KCCOFB-ByK9xmDp.js","/assets/scroll-behavior-DWXiFXqA.js","/assets/section-head-B1VOlEdh.js","/assets/section-ucXZ1ljG.js","/assets/select-xFEvHMDE.js","/assets/send-to-chat-D5UM1dI7.js","/assets/separator-BDKpX6lJ.js","/assets/sequenceDiagram-WJ2MYXX4-CX1ehfme.js","/assets/shape-BqDpHGLO.js","/assets/shape-object-layer-DZCSIGUr.js","/assets/share-card-sync-D8iOOxXx.js","/assets/share-links-ecT15CNj.js","/assets/shared-document-gYujJmV9.js","/assets/sheet-core-B90ylsDv.js","/assets/sheet-formula-eval-CSrb5OSM.js","/assets/sheet-formula-parser-COODFtne.js","/assets/sheet-import-actions-DKt4qUlD.js","/assets/sheet-view-DVT23_0j.js","/assets/shortcuts-help-dialog-BHC31Zm4.js","/assets/side-panel-layout-B3PT4BnG.js","/assets/site-header-BCyIIXmB.js","/assets/site-pages-aularw-B.js","/assets/sizeCapture-INFHLROL-B_t8oh75.js","/assets/skeleton-D23HAOgZ.js","/assets/slider-Df4vCMmX.js","/assets/slides-detail-DCf2189t.js","/assets/slides-editor-engine-B9WUnwVj.js","/assets/slides-fit-chip-BrMlg9QC.js","/assets/slides-image-input-Dqbyvzvl.js","/assets/slides-view-DJQ-OFqP.js","/assets/slides-view-memory-Bz0MVrqf.js","/assets/slides.messages-CIHsXsv-.js","/assets/stateDiagram-D77RDMKH-oANc44Cg.js","/assets/stateDiagram-v2-MP3YSRHH-DnqVLHjV.js","/assets/string-BF3MuzBP.js","/assets/swimlanes-42K2YHIH-BxhHQZxP.js","/assets/swimlanesDiagram-VR7AAH4N-DIsSKndD.js","/assets/switch-Do6ndj7D.js","/assets/table-GmD7NeAZ.js","/assets/table-grid-picker-_PHK3sCx.js","/assets/tabs-BhBdfvv5.js","/assets/template-category-items-BN1Z8JOt.js","/assets/template-gallery-DZYBjle5.js","/assets/template-landing-B4iUox6B.js","/assets/template-review-queue-NEaJBvhS.js","/assets/text-edit-section-CLSjOvlB.js","/assets/textarea-D2eIUDO1.js","/assets/theme-panel-GoRibGLD.js","/assets/theme-toggle-CetwwzZv.js","/assets/thread-view-DYy4Wr3Q.js","/assets/thumbhash-DbUuSgLR.js","/assets/thumbnails-DEqN51Ya.js","/assets/time-BsJbmj-8.js","/assets/timeline-definition-24CTP7MA-CRH-yGaG.js","/assets/toggle-DVLbFqEM.js","/assets/toolbar-J6KwsupA.js","/assets/toolbar.messages-CaLNMWlk.js","/assets/trash-page-DLBZj3Wc.js","/assets/unread-dot-C-OpW0FX.js","/assets/upload-kind-BXbM9rVj.js","/assets/upload-panel-DgsDefxz.js","/assets/upload-queue-BEJIHWbH.js","/assets/use-account-settings-DmgvkY6B.js","/assets/use-case-prompt-CeW3aSmj.js","/assets/use-chat-BHrmTsiR.js","/assets/use-chat-badge-Di3dHImp.js","/assets/use-chat-stream-CA6kI5bo.js","/assets/use-coarse-pointer-CyTR7QUx.js","/assets/use-discussion-signal-DTw0arx9.js","/assets/use-mobile-sheet-gestures-CFcMJqZA.js","/assets/use-moderation-RxdM150y.js","/assets/use-object-layer-BlUzLF0P.js","/assets/use-presence-reporter-By5z5Yk3.js","/assets/use-presence-updater-ofH_4rAl.js","/assets/use-record-views-B3tfjdMc.js","/assets/use-reveal-DxXUHTpL.js","/assets/use-revision-history-DxSk2xkW.js","/assets/use-send-to-chat-BGbKau_5.js","/assets/use-thumbnail-auto-capture-Cx9uflg6.js","/assets/use-view-analytics-BMqeEeMY.js","/assets/use-workspace-members-BNV6uLKu.js","/assets/use-workspace-nav-items-9qKxH9kT.js","/assets/vendor-app-CQNu3nGK.js","/assets/vendor-jszip-CBmduoKo.js","/assets/vendor-react-p41r45KJ.js","/assets/vendor-ui-cv1lxcaV.js","/assets/vendor-ui-history-BypCYaVx.js","/assets/vendor-yorkie-CdrdxM-R.js","/assets/vennDiagram-4TSXK5OY-9a5jlHJE.js","/assets/views-trend-chart-xt8EbO8h.js","/assets/wardleyDiagram-VM6X3IG4-DlvkKOnm.js","/assets/wb-button-BDmD0gFr.js","/assets/webhook-copy-9pEhLg1S.js","/assets/webhook-detail-page-DaJsgbhN.js","/assets/webhooks-section-CfJwuKW4.js","/assets/workspace-analytics-Bv2LdwBg.js","/assets/workspace-documents-BbAab72L.js","/assets/workspace-home-BiqYxvIJ.js","/assets/workspace-settings-B734yFiP.js","/assets/workspace-templates-Pde2rrI7.js","/assets/xlsx-drawing-parser-CTUeSTlq.js","/assets/xychartDiagram-S5SC5T6Z-s4jdoap6.js","/assets/yield-BWBTy4PO.js","/assets/yorkie-array-remove-NPEez_8d.js","/assets/yorkie-board-store-CLk77-M3.js","/assets/yorkie-doc-store-DNvvchdO.js","/assets/yorkie-plain-DYP9Oliv.js","/assets/yorkie-slides-store-CKz-wMkI.js","/assets/zoom-anchor-D_bV9eDG.js","/assets/zoom-control-D_9koKz1.js","/assets/zoom-labels-DW2iJYdc.js","/assets/zoom-persistence-BAW2gnxP.js","/assets/zoom-toast-BQ0WsACV.js"]};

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
