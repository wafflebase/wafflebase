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
const MANIFEST = {"version":"cb0e1bca92edb930","base":"/","precache":["/assets/PrivateRoute-4nPEuEKm.js","/assets/analytics-CMVhLgvl.js","/assets/chat-BiSVfGjC.js","/assets/chat-live-C0FwVzge.js","/assets/index-BWVhftKd.js","/assets/index-DvyvGvoi.css","/assets/ios-shell-C41q3TmF.js","/assets/messages-BoY53DXp.js","/assets/page-title-Do369cHZ.js","/assets/use-account-settings-DmgvkY6B.js","/assets/use-chat-badge-CiL7ZkVt.js","/assets/use-chat-stream-Dt7-YqVl.js","/assets/use-presence-reporter-TP1S07RS.js","/assets/use-record-views-Dv0meoAG.js","/assets/use-view-analytics-J-np2n-4.js","/assets/vendor-app-CDIj6PLM.js","/assets/vendor-react-p41r45KJ.js","/assets/vendor-ui-cv1lxcaV.js","/assets/vendor-yorkie-CdrdxM-R.js"],"assets":["/assets/AuthorAvatar-DohJGwHy.js","/assets/CommentSidePanel-CFYT35HX.js","/assets/CommentThreadCard-CF-lO3ou.js","/assets/IconAdjustmentsHorizontal-VApbh4zr.js","/assets/IconAlertTriangle-C-piBjYO.js","/assets/IconAlignJustified-B2bNVCd6.js","/assets/IconArrowDown-DAGOcEvo.js","/assets/IconArrowUp-BkOSNHi4.js","/assets/IconBorderAll-BNOnTy2f.js","/assets/IconBrush-Jv9d2Jj8.js","/assets/IconCalendar-C5Kj30oy.js","/assets/IconChevronRight-BtVZxs1J.js","/assets/IconChevronUp-DXzm24VE.js","/assets/IconCopy-v5BLaukF.js","/assets/IconCut-DB1GzK93.js","/assets/IconDots-CAGkOTgm.js","/assets/IconDotsVertical-BjvRGxIX.js","/assets/IconDownload-xT9x8MPE.js","/assets/IconExternalLink-BMdKf3p5.js","/assets/IconEye-Ds4FuAJW.js","/assets/IconEyeOff-DNPIZq0G.js","/assets/IconHash-C5YZAuuq.js","/assets/IconLetterT-2Cn0dWkV.js","/assets/IconLink-XFFa_LZt.js","/assets/IconList-DlmeX7BP.js","/assets/IconListCheck-qSQTZ5yr.js","/assets/IconLock-umCIeDAV.js","/assets/IconMessagePlus-BzjdIlNE.js","/assets/IconPalette-C7ngKqvc.js","/assets/IconPencil-DR2Nhhrz.js","/assets/IconPhoto-DEupGjyn.js","/assets/IconPlayerPlay-7Gn2KEde.js","/assets/IconPlus-DgdwJiAl.js","/assets/IconRowInsertTop-DOAaCVYT.js","/assets/IconSearch-BZgJq917.js","/assets/IconStrikethrough-CSUC8Nux.js","/assets/IconTable-CQN0tL_s.js","/assets/IconTrash-BShyScUl.js","/assets/IconUser-DHIsGC-q.js","/assets/IconUserPlus-DPvYGcxk.js","/assets/IconUsers-CxnhfEBP.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-B8xjqn3y.js","/assets/PretendardVariable.subset.0-BHUkWNFR.woff2","/assets/PretendardVariable.subset.1-C-__qv6_.woff2","/assets/PretendardVariable.subset.10-DzSWztS8.woff2","/assets/PretendardVariable.subset.11-CqVmlKJn.woff2","/assets/PretendardVariable.subset.12-BHuZSgT0.woff2","/assets/PretendardVariable.subset.13-C42mj_j2.woff2","/assets/PretendardVariable.subset.14-Bl512uUX.woff2","/assets/PretendardVariable.subset.15-D04iXIE3.woff2","/assets/PretendardVariable.subset.16-BQUnS2GX.woff2","/assets/PretendardVariable.subset.17-BfZSA-Xc.woff2","/assets/PretendardVariable.subset.18-CwAxMC3C.woff2","/assets/PretendardVariable.subset.19-CJu4Zcdo.woff2","/assets/PretendardVariable.subset.2-dCZkyKLw.woff2","/assets/PretendardVariable.subset.20-Ig1-z3n5.woff2","/assets/PretendardVariable.subset.21-yKPEdLXC.woff2","/assets/PretendardVariable.subset.22-CSqxKoOs.woff2","/assets/PretendardVariable.subset.23-DK80wi0t.woff2","/assets/PretendardVariable.subset.24-CmkE8Q8D.woff2","/assets/PretendardVariable.subset.25-CsoWBIZB.woff2","/assets/PretendardVariable.subset.26-Sozl8dw8.woff2","/assets/PretendardVariable.subset.27-CT6nuW9L.woff2","/assets/PretendardVariable.subset.28-CpO0Y96p.woff2","/assets/PretendardVariable.subset.29-D6hjrUWm.woff2","/assets/PretendardVariable.subset.3-Dqw33sf4.woff2","/assets/PretendardVariable.subset.30-CWDM1c0J.woff2","/assets/PretendardVariable.subset.31-CdmyZ5mm.woff2","/assets/PretendardVariable.subset.32-CGnFWD2i.woff2","/assets/PretendardVariable.subset.33--0OT__YQ.woff2","/assets/PretendardVariable.subset.34-CaCS33Md.woff2","/assets/PretendardVariable.subset.35-DWFYRGLp.woff2","/assets/PretendardVariable.subset.36-Dn5IBRQB.woff2","/assets/PretendardVariable.subset.37-BD6FyOtY.woff2","/assets/PretendardVariable.subset.38-D4hu443z.woff2","/assets/PretendardVariable.subset.39-B_7wfth9.woff2","/assets/PretendardVariable.subset.4-Bvh2YGoc.woff2","/assets/PretendardVariable.subset.40-BDaOfdUe.woff2","/assets/PretendardVariable.subset.41-BUACvzZC.woff2","/assets/PretendardVariable.subset.42-Dp-5mnyL.woff2","/assets/PretendardVariable.subset.43-DHdpry7N.woff2","/assets/PretendardVariable.subset.44-qHopVhdd.woff2","/assets/PretendardVariable.subset.45-BniyRFfm.woff2","/assets/PretendardVariable.subset.46-BMRq7xC-.woff2","/assets/PretendardVariable.subset.47-B-cWO2pw.woff2","/assets/PretendardVariable.subset.48-Ct-fWrPO.woff2","/assets/PretendardVariable.subset.49-BblQVys9.woff2","/assets/PretendardVariable.subset.5-K_MNGNCe.woff2","/assets/PretendardVariable.subset.50-C8IyFH7L.woff2","/assets/PretendardVariable.subset.51-Bxd0gTAs.woff2","/assets/PretendardVariable.subset.52-CNgqKOOJ.woff2","/assets/PretendardVariable.subset.53-BSRnyb-u.woff2","/assets/PretendardVariable.subset.54-Dt2-cQkx.woff2","/assets/PretendardVariable.subset.55-jFgflYjX.woff2","/assets/PretendardVariable.subset.56-BwZdvJZQ.woff2","/assets/PretendardVariable.subset.57-BwFDg-Fs.woff2","/assets/PretendardVariable.subset.58-DlucQts_.woff2","/assets/PretendardVariable.subset.59-CMkWjhdo.woff2","/assets/PretendardVariable.subset.6-Bxhohlcm.woff2","/assets/PretendardVariable.subset.60-CeHezjjf.woff2","/assets/PretendardVariable.subset.61-PUuTnod4.woff2","/assets/PretendardVariable.subset.62-DGSAWCfb.woff2","/assets/PretendardVariable.subset.63-B35xsm4O.woff2","/assets/PretendardVariable.subset.64-CTbrgYF9.woff2","/assets/PretendardVariable.subset.65-B66rjuyf.woff2","/assets/PretendardVariable.subset.66-C3HqaDeY.woff2","/assets/PretendardVariable.subset.67-BmuXdlDy.woff2","/assets/PretendardVariable.subset.68-DS9B48d0.woff2","/assets/PretendardVariable.subset.69-YT16ymcp.woff2","/assets/PretendardVariable.subset.7-E2HaA55t.woff2","/assets/PretendardVariable.subset.70-BUXiAGMT.woff2","/assets/PretendardVariable.subset.71-DuPZj8us.woff2","/assets/PretendardVariable.subset.72-pYYGrEQR.woff2","/assets/PretendardVariable.subset.73-DMrK970F.woff2","/assets/PretendardVariable.subset.74-D4tQnymK.woff2","/assets/PretendardVariable.subset.75-CxKdrRNf.woff2","/assets/PretendardVariable.subset.76-DhPm2b_q.woff2","/assets/PretendardVariable.subset.77-DwaxqOC8.woff2","/assets/PretendardVariable.subset.78-DhqRbBzT.woff2","/assets/PretendardVariable.subset.79-XpoyPP38.woff2","/assets/PretendardVariable.subset.8-CRbJhhyA.woff2","/assets/PretendardVariable.subset.80-DsV9Qp_h.woff2","/assets/PretendardVariable.subset.81-BZzF9Hb3.woff2","/assets/PretendardVariable.subset.82-BgAHe30u.woff2","/assets/PretendardVariable.subset.83-DF-zBLLe.woff2","/assets/PretendardVariable.subset.84-Brb8EsYQ.woff2","/assets/PretendardVariable.subset.85-Byo_x2hf.woff2","/assets/PretendardVariable.subset.86-XG7lTN_6.woff2","/assets/PretendardVariable.subset.87-Lzui2vbK.woff2","/assets/PretendardVariable.subset.88-CqX6JSgh.woff2","/assets/PretendardVariable.subset.89-DOzqWPpX.woff2","/assets/PretendardVariable.subset.9-Btb3bmS6.woff2","/assets/PretendardVariable.subset.90-BF7RiZjm.woff2","/assets/PretendardVariable.subset.91-Csm0YNoH.woff2","/assets/PrivateRoute-4nPEuEKm.js","/assets/abnfDiagram-VCTEODGH-B6A56458.js","/assets/alert-dialog-CC10TJEe.js","/assets/analytics-CMVhLgvl.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-B6H4GDAg.js","/assets/arc-C3loXFXs.js","/assets/architectureDiagram-5GKGNRK7-CcP8Qu6D.js","/assets/avatar-DzGU5YfU.js","/assets/avatar-stack-Bk3lqDof.js","/assets/badge-asa7YokV.js","/assets/band-LSMEoc8B.js","/assets/band-numerics-C_D-rA_E.js","/assets/bar-chart-renderer-CHuOZCkk.js","/assets/blockDiagram-I7D4REHJ-BZ-fHx1H.js","/assets/board-detail-C7WP5-yL.js","/assets/board-document-CsHPkg0U.js","/assets/board-export-yIbbpFqN.js","/assets/board-follow-bridge-k7YCBVki.js","/assets/board-view-Dxax64s2.js","/assets/brand-ground-Cob2sSKQ.js","/assets/brand-notice-B8_Ge84C.js","/assets/c4Diagram-7LVT6UL2-DFEtZToO.js","/assets/channel-DU8HUjSk.js","/assets/chart-B593-mBp.js","/assets/chart-editor-panel-DB7CPNAa.js","/assets/chart-object-layer-CqPYUkh2.js","/assets/chat-BiSVfGjC.js","/assets/chat-anchor-DA9nEUpR.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-live-C0FwVzge.js","/assets/chat-page-DppFAxhQ.js","/assets/chat-panel-B8nDrR1U.js","/assets/chat-panel-context-BzXMyz-a.js","/assets/chat-panel-slot-jTyB8Imp.js","/assets/checkbox-CcPktE4P.js","/assets/chunk-2Q5K7J3B-BAnmqfEu.js","/assets/chunk-5VM5RSS4-BXv33z1n.js","/assets/chunk-F27PBJKO-C-C5gapW.js","/assets/chunk-IMKFNOWR-B2dPxXXC.js","/assets/chunk-JWPE2WC7-DSE8dCkO.js","/assets/chunk-POPQ4Y6H-DXgnDszo.js","/assets/chunk-SVP7TREG-8sOS-efU.js","/assets/chunk-TICWLB2K-BXYx6tna.js","/assets/chunk-XXDRQBXY-DUU7RQr-.js","/assets/classDiagram-ZZMXUADV-DHLYijSk.js","/assets/classDiagram-v2-VYDZK3BY-DIGoNaNZ.js","/assets/code-language-packs-Ck0g_OeD.js","/assets/color-swatch-button-CfFO6AlO.js","/assets/conditional-format-panel-DaHZ_gxz.js","/assets/consent-page-DzjMjYz-.js","/assets/context-menu-C6wH25Zw.js","/assets/copy-demo-page-fFSJRm_O.js","/assets/cose-bilkent-JH36ORCC--nUxN82N.js","/assets/custom-emoji-dialog-0vbBefLd.js","/assets/cynefin-OW5HDTMX-BpXfBR6p.js","/assets/cynefinDiagram-5FMLGOSQ-8gd4oau_.js","/assets/cytoscape.esm-B5hRlaKM.js","/assets/dagre-GXQ25YYZ-ebitRKj2.js","/assets/data-validation-panel-D10t2JBg.js","/assets/datasource-dialog-zdlULyIA.js","/assets/datasource-selector-BYsqr84w.js","/assets/datasource-view-DCqiv1I3.js","/assets/datasource.messages-C4r4n3KR.js","/assets/datasources-C-NxtXIx.js","/assets/date-cell-CKRZLG6i.js","/assets/date-format-preference-DjRWYys-.js","/assets/default-light-BnrpJ8tx.js","/assets/defaultLocale-DgrMWvls.js","/assets/diagram-S7CK7UJ4-CqY5CLUx.js","/assets/diagram-UQ7AKVKN-DGnEoGvo.js","/assets/diagram-VSXAHHWV-Dhw9_pQx.js","/assets/diagram-VX7I27RA-CrtOedAX.js","/assets/diagram-Z3DM3KII-RbG5nbKc.js","/assets/docs-detail-0y1FhoP2.js","/assets/docs-formatting-toolbar-5gP4P4Ug.js","/assets/document-analytics-DmJOBY_O.js","/assets/document-detail-DEhe6-QQ.js","/assets/document-link-4vclBMO7.js","/assets/document-list-Cajk3FIi.js","/assets/document-list-utils-Dj8akI7B.js","/assets/document-thumbnail-BrKipofB.js","/assets/document-type-meta-CwOrYWvT.js","/assets/documents-BuDtdXsO.js","/assets/docx-actions-AknJWDjF.js","/assets/dropdown-menu-BmecoRU2.js","/assets/ebnfDiagram-PWID7BFC-BO8S7pLH.js","/assets/editorial-DETxKE4S.css","/assets/emoji-glyph-B-_tLG5e.js","/assets/emoji-picker-sui7rCSd.js","/assets/emoji.messages--VFg4hfU.js","/assets/en_US-CXU-zV-M.js","/assets/en_US-DPWirPJO.js","/assets/erDiagram-RLTQ6QDP-BR4ZnyeN.js","/assets/export-utils-Dxkb-NuH.js","/assets/file-detail-BczIf40-.js","/assets/file-meta-DvvqSNY5.js","/assets/files-PUYVnxjI.js","/assets/fit-to-content-C3zfS7ED.js","/assets/flowDiagram-HODETNUW-DPduBchr.js","/assets/folders-NJzkgYSj.js","/assets/font-catalog.full-BFIG_3B1.js","/assets/font-files.data-DllK_8W5.js","/assets/font-size-picker-RHKXp2HU.js","/assets/footer-DP-MFz4p.js","/assets/form-detail-902fU2qe.js","/assets/form-renderer-Bdy_bqxo.js","/assets/form-respond-page-CZhs64oq.js","/assets/form-responses-tab-CRTFeekG.js","/assets/format-BBJNt3i0.js","/assets/friendly-BUsWpCOT.css","/assets/ganttDiagram-EL5Y4UJY-CIzeDqLn.js","/assets/generic-file-view-Bwl2ahD6.js","/assets/gitGraphDiagram-WWUBYQGX-Bze42RvO.js","/assets/gowun-batang-korean-400-normal-B01U8-a5.woff2","/assets/gowun-batang-korean-700-normal-CH9Iz3IW.woff2","/assets/gowun-dodum-korean-400-normal-kyfibGs5.woff2","/assets/group-channels-BYZiRzwa.js","/assets/history-panel-D5WneSpR.js","/assets/history-panel-lazy-DXnFKqu8.js","/assets/image-cache-yZdMj7qx.js","/assets/image-object-layer-CPWa5ZCR.js","/assets/image-upload-C9koSet1.js","/assets/index-BWVhftKd.js","/assets/index-BzdlkYEr.js","/assets/index-CEnY7_EY.js","/assets/index-CVIce0V_.js","/assets/index-Cj34arvH.js","/assets/index-DvyvGvoi.css","/assets/infoDiagram-27XIBGKW-DHAeTfWX.js","/assets/init-CPfenWnL.js","/assets/input-ygagB1lx.js","/assets/invite-accept-Cgjv2Ce2.js","/assets/ios-ipad-dark-1100-HkDAWUcW.webp","/assets/ios-ipad-dark-2200-DhF-CgOV.webp","/assets/ios-ipad-light-1100-CvXy2GJA.webp","/assets/ios-ipad-light-2200-B9AVuKCB.webp","/assets/ios-iphone-dark-1200-BiPYy9x8.webp","/assets/ios-iphone-dark-600-t080D6MH.webp","/assets/ios-iphone-light-1200-DLXoMmcq.webp","/assets/ios-iphone-light-600-FOVqf8To.webp","/assets/ios-shell-C41q3TmF.js","/assets/ishikawaDiagram-5VMMS53U-y8_pm-mz.js","/assets/journeyDiagram-3NMN7TZE-CRP76ewP.js","/assets/kanban-definition-UXKFOSKX-CDtFrBPM.js","/assets/katex-DT0IW_7V.js","/assets/label-DKYphTyt.js","/assets/lakehouse-feature-B71WKJgq.js","/assets/last-section-Hu9bg_nT.js","/assets/layout-Dm4d8Jkm.js","/assets/layout-DpOjAGD2.js","/assets/linear-BKp0jDzz.js","/assets/list-empty-state-DmqHR3va.js","/assets/load-error-state-gDhXYhAQ.js","/assets/marketing-page-BkoBxz4G.js","/assets/master-DntNhSD2.js","/assets/memory-s5NWAFVH.js","/assets/mermaid.core-Dmfsy7VT.js","/assets/messages-BoY53DXp.js","/assets/messages-CPabyrJZ.js","/assets/messages-CaHuJP_s.js","/assets/messages-CbjFDB8A.js","/assets/messages-DjRMzvGz.js","/assets/messages-Rl7txO5m.js","/assets/migrate-BTK-syGe.js","/assets/mindmap-definition-YA3MSWOX-DwoMatnW.js","/assets/mobile-slides-view-BR3oqf5p.js","/assets/moderation-_eHUpbl_.js","/assets/modifiers.esm-C-AbNBAn.js","/assets/newsreader-latin-ext-opsz-normal-BQn1nviT.woff2","/assets/newsreader-latin-opsz-normal-s-izfB6B.woff2","/assets/not-found-page-BYtDSQPG.js","/assets/notes-detail-BB375djO.js","/assets/notes-editor-engine-CrSy0cAm.js","/assets/notes-toolbar-BKZmxvKa.js","/assets/notes-zoom-_8fQfAxf.js","/assets/nunito-latin-ext-wght-normal-CXYtwYOx.woff2","/assets/nunito-latin-wght-normal-BzFMHfZw.woff2","/assets/oauth-BZd_fBcZ.js","/assets/ordinal-BMac1Knn.js","/assets/page-7doBkKod.js","/assets/page-BUACwSOp.js","/assets/page-BZ3DtTm5.js","/assets/page-CjuED9XO.js","/assets/page-DJs8THFM.js","/assets/page-VyFRF8Y_.js","/assets/page-title-Do369cHZ.js","/assets/pdf-CWEvWXUR.js","/assets/pdf-DCP1andn.js","/assets/pdf-actions-BbD7U1rc.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-hSV-MBmh.js","/assets/pickers.messages-DX2jj6yF.js","/assets/pieDiagram-E7YTZNPT-C2_UIuxX.js","/assets/pivot-editor-panel-S-NphVvk.js","/assets/platform-Bq3Fyw6w.js","/assets/popover-BGcyP-b7.js","/assets/pptx-actions-Cs_Se9MO.js","/assets/pretendardvariable-dynamic-subset-DLraP7fJ.css","/assets/preview-surface-H2gMmgXH.js","/assets/profile-card-DhIQAypA.js","/assets/public-templates-BGWXH1We.js","/assets/purify.es-DLk4jinj.js","/assets/quadrantDiagram-AXDQQJYC-CwAvdaf1.js","/assets/radio-group-CqcCQHTs.js","/assets/railroadDiagram-O6MQD6OU-DaC35sho.js","/assets/report-CfUlQDOf.js","/assets/report-queue-Btqed1aU.js","/assets/requirementDiagram-BXWQKSXE-Cz_KmxBi.js","/assets/revision-preview-CqkrK7uj.js","/assets/ruler-backdrop-BwSMgRuR.js","/assets/sankeyDiagram-P5KCCOFB-BINo9gem.js","/assets/scroll-behavior-DWXiFXqA.js","/assets/section-D-cv50Bl.js","/assets/section-head-CAMjowx5.js","/assets/select-DD9ccuyD.js","/assets/send-to-chat-Dvtd5X6G.js","/assets/separator-B5xb0HLk.js","/assets/sequenceDiagram-WJ2MYXX4-C9GS6ixG.js","/assets/shape-mMrritwn.js","/assets/shape-object-layer-2rsG2tw7.js","/assets/share-card-sync-e9-xPi9J.js","/assets/share-links-KCYAU5Gx.js","/assets/shared-document-DBfBiy1D.js","/assets/sheet-core-Cwq7o9q1.js","/assets/sheet-formula-eval-A0HHgQqy.js","/assets/sheet-formula-parser-COODFtne.js","/assets/sheet-import-actions-BVKXAdA4.js","/assets/sheet-view-BxqgYwOc.js","/assets/shortcuts-help-dialog-9_IW_6gC.js","/assets/side-panel-layout-DLb6ucVK.js","/assets/site-header-DgfKkgtQ.js","/assets/site-pages-DV4Kx6bW.js","/assets/sizeCapture-INFHLROL-CuTk7a4j.js","/assets/skeleton-DtCLzoeY.js","/assets/slider-BK2oqQSl.js","/assets/slides-detail-Dgv-lEiZ.js","/assets/slides-editor-engine-CuLdnQtX.js","/assets/slides-fit-chip-DFClabPw.js","/assets/slides-image-input-R8NOmzm0.js","/assets/slides-view-EwUMOZWY.js","/assets/slides-view-memory-BW7XhaYg.js","/assets/slides.messages-BckptqWN.js","/assets/stateDiagram-D77RDMKH-CJ5bZuog.js","/assets/stateDiagram-v2-MP3YSRHH-CstFkPFS.js","/assets/string-BF3MuzBP.js","/assets/swimlanes-42K2YHIH-asR8gB_6.js","/assets/swimlanesDiagram-VR7AAH4N-DdG1PmyV.js","/assets/switch-CPLMPiev.js","/assets/table-BzZuw1_I.js","/assets/table-grid-picker-DNtFsZzB.js","/assets/tabs-BjcZMtS7.js","/assets/template-category-items-CNvUK_8H.js","/assets/template-gallery-CdYCSxYJ.js","/assets/template-landing-B6F7Yw_u.js","/assets/template-review-queue-Dq-tyjMj.js","/assets/text-edit-section-D0vHie4H.js","/assets/textarea-CVKXLBBG.js","/assets/theme-panel-CWkpseKO.js","/assets/theme-toggle-C9PlPtWf.js","/assets/thread-view-CiX5AHUQ.js","/assets/thumbhash-DbUuSgLR.js","/assets/thumbnails-CP8sSByT.js","/assets/time-BsJbmj-8.js","/assets/timeline-definition-24CTP7MA-B_1S1QZa.js","/assets/toggle-BmhM76Eq.js","/assets/toolbar-COpopK5z.js","/assets/toolbar.messages-B3do3ltp.js","/assets/trash-page-But71mWD.js","/assets/unread-dot-Cml6vrwg.js","/assets/upload-kind-BXbM9rVj.js","/assets/upload-panel-DgoV4M4X.js","/assets/upload-queue-DMWuT-GS.js","/assets/use-account-settings-DmgvkY6B.js","/assets/use-case-prompt-Dg9EgB3w.js","/assets/use-chat-DG43VO2R.js","/assets/use-chat-badge-CiL7ZkVt.js","/assets/use-chat-stream-Dt7-YqVl.js","/assets/use-coarse-pointer-CyTR7QUx.js","/assets/use-discussion-signal-LTe90fUs.js","/assets/use-mobile-sheet-gestures-BWMUNj-O.js","/assets/use-moderation-BagD1A51.js","/assets/use-object-layer-Djbo4LOz.js","/assets/use-presence-reporter-TP1S07RS.js","/assets/use-presence-updater-DG6RwaXk.js","/assets/use-record-views-Dv0meoAG.js","/assets/use-reveal-CnnIr8Vm.js","/assets/use-revision-history-7zKJ061K.js","/assets/use-send-to-chat-DjW_gVBB.js","/assets/use-thumbnail-auto-capture-KHTO-wIY.js","/assets/use-view-analytics-J-np2n-4.js","/assets/use-workspace-members-CYZx2WY0.js","/assets/use-workspace-nav-items-ChAw91O-.js","/assets/vendor-app-CDIj6PLM.js","/assets/vendor-jszip-CBmduoKo.js","/assets/vendor-react-p41r45KJ.js","/assets/vendor-ui-cv1lxcaV.js","/assets/vendor-ui-history-BypCYaVx.js","/assets/vendor-yorkie-CdrdxM-R.js","/assets/vennDiagram-4TSXK5OY-CeAhW1fz.js","/assets/views-trend-chart-BICUiE5J.js","/assets/wardleyDiagram-VM6X3IG4-D1x6Qo03.js","/assets/wb-button-BZCsimEZ.js","/assets/webhook-copy-CGHsFW-k.js","/assets/webhook-detail-page-EjFSW6aU.js","/assets/webhooks-section-B7ZFgjyz.js","/assets/workspace-analytics-D7OvqtwC.js","/assets/workspace-documents-CuCsQFhL.js","/assets/workspace-home-ExDmmYbu.js","/assets/workspace-settings-DqdZ8OmR.js","/assets/workspace-templates-CEyOC2EO.js","/assets/xlsx-drawing-parser-C1Hbar1_.js","/assets/xychartDiagram-S5SC5T6Z-BxMk12zQ.js","/assets/yield-BWBTy4PO.js","/assets/yorkie-array-remove-Dtg6GLzP.js","/assets/yorkie-board-store-DPxvSevB.js","/assets/yorkie-doc-store-CDloAstE.js","/assets/yorkie-plain-DYP9Oliv.js","/assets/yorkie-slides-store-Cl3KgWhN.js","/assets/zoom-anchor-D_bV9eDG.js","/assets/zoom-control-JaYBo3EZ.js","/assets/zoom-labels-Cx5trqRb.js","/assets/zoom-persistence-DQjnfe_H.js","/assets/zoom-toast-ICvzsmVx.js"]};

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
