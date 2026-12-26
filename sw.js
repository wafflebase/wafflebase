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
const MANIFEST = {"version":"d40fbaef820cd897","base":"/","precache":["/assets/PrivateRoute-tbDFK56F.js","/assets/analytics-DP1zMaVB.js","/assets/chat-CnQD4NLl.js","/assets/chat-live-C6K076yb.js","/assets/index-Bl7X5gtW.css","/assets/index-RBlbpqCu.js","/assets/ios-shell-DYrYjL52.js","/assets/messages-BH-2g2Lw.js","/assets/page-title-DDuq1K_n.js","/assets/use-account-settings-D_PUh5en.js","/assets/use-chat-badge-D7qQc-0b.js","/assets/use-chat-stream-Dd_XhJUO.js","/assets/use-presence-reporter-LdVyq5lW.js","/assets/use-record-views-WEkF6mXT.js","/assets/use-view-analytics-DjRHBOe2.js","/assets/vendor-app-B8ZYjbvw.js","/assets/vendor-react-C9SfMMXz.js","/assets/vendor-ui-CCFbh7Vy.js","/assets/vendor-yorkie-hZ4HuBYc.js"],"assets":["/assets/AuthorAvatar-CY4lkkxi.js","/assets/CommentSidePanel-Dpl7ajuh.js","/assets/CommentThreadCard-CybRcPxt.js","/assets/CommentThreadPanel-CDEtIusi.js","/assets/IconAdjustmentsHorizontal-D4pWE8ax.js","/assets/IconAlertTriangle-D9uN2T0L.js","/assets/IconAlignJustified-C-LotD_X.js","/assets/IconArrowDown-Qbava-UK.js","/assets/IconArrowUp-CCAl0pDw.js","/assets/IconBorderAll-CEiDxucf.js","/assets/IconBrush-DTWQydC2.js","/assets/IconCalendar-BTVtDTtT.js","/assets/IconChevronRight-D3OSomcu.js","/assets/IconChevronUp-CoJefLHC.js","/assets/IconCopy-CSh1gSSK.js","/assets/IconDots-C_T0Vfaz.js","/assets/IconDotsVertical-C748yIiS.js","/assets/IconDownload-JtuDKedg.js","/assets/IconExternalLink-BKqZ-dEN.js","/assets/IconEye-11_CDn7b.js","/assets/IconEyeOff-jfxgsRJq.js","/assets/IconHash-Cj1yvIkG.js","/assets/IconKeyboard-DbjHvZkb.js","/assets/IconLetterT-CaLJFx6K.js","/assets/IconLink-CR_Px99t.js","/assets/IconList-CtTYIxxq.js","/assets/IconListCheck-CFzoo56Y.js","/assets/IconListNumbers-BDPxFRNs.js","/assets/IconLock-BJ5WECBL.js","/assets/IconMessagePlus-YBb8z5pr.js","/assets/IconPalette-GUii9FYI.js","/assets/IconPencil-CWaH-Vmw.js","/assets/IconPhoto-BEwJbZJB.js","/assets/IconPlayerPlay-v-YgQXNk.js","/assets/IconPlus-BnYZvJWZ.js","/assets/IconRowInsertTop-_5rImEx8.js","/assets/IconStrikethrough-DAlXmvLx.js","/assets/IconTable-DYRjDeTM.js","/assets/IconTrash-BDRK4hwX.js","/assets/IconUser-BgeBvXTT.js","/assets/IconUserPlus-DgS0z-bG.js","/assets/IconUsers-D9ZM5v_-.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-DNVWkaHr.js","/assets/PretendardVariable.subset.0-BHUkWNFR.woff2","/assets/PretendardVariable.subset.1-C-__qv6_.woff2","/assets/PretendardVariable.subset.10-DzSWztS8.woff2","/assets/PretendardVariable.subset.11-CqVmlKJn.woff2","/assets/PretendardVariable.subset.12-BHuZSgT0.woff2","/assets/PretendardVariable.subset.13-C42mj_j2.woff2","/assets/PretendardVariable.subset.14-Bl512uUX.woff2","/assets/PretendardVariable.subset.15-D04iXIE3.woff2","/assets/PretendardVariable.subset.16-BQUnS2GX.woff2","/assets/PretendardVariable.subset.17-BfZSA-Xc.woff2","/assets/PretendardVariable.subset.18-CwAxMC3C.woff2","/assets/PretendardVariable.subset.19-CJu4Zcdo.woff2","/assets/PretendardVariable.subset.2-dCZkyKLw.woff2","/assets/PretendardVariable.subset.20-Ig1-z3n5.woff2","/assets/PretendardVariable.subset.21-yKPEdLXC.woff2","/assets/PretendardVariable.subset.22-CSqxKoOs.woff2","/assets/PretendardVariable.subset.23-DK80wi0t.woff2","/assets/PretendardVariable.subset.24-CmkE8Q8D.woff2","/assets/PretendardVariable.subset.25-CsoWBIZB.woff2","/assets/PretendardVariable.subset.26-Sozl8dw8.woff2","/assets/PretendardVariable.subset.27-CT6nuW9L.woff2","/assets/PretendardVariable.subset.28-CpO0Y96p.woff2","/assets/PretendardVariable.subset.29-D6hjrUWm.woff2","/assets/PretendardVariable.subset.3-Dqw33sf4.woff2","/assets/PretendardVariable.subset.30-CWDM1c0J.woff2","/assets/PretendardVariable.subset.31-CdmyZ5mm.woff2","/assets/PretendardVariable.subset.32-CGnFWD2i.woff2","/assets/PretendardVariable.subset.33--0OT__YQ.woff2","/assets/PretendardVariable.subset.34-CaCS33Md.woff2","/assets/PretendardVariable.subset.35-DWFYRGLp.woff2","/assets/PretendardVariable.subset.36-Dn5IBRQB.woff2","/assets/PretendardVariable.subset.37-BD6FyOtY.woff2","/assets/PretendardVariable.subset.38-D4hu443z.woff2","/assets/PretendardVariable.subset.39-B_7wfth9.woff2","/assets/PretendardVariable.subset.4-Bvh2YGoc.woff2","/assets/PretendardVariable.subset.40-BDaOfdUe.woff2","/assets/PretendardVariable.subset.41-BUACvzZC.woff2","/assets/PretendardVariable.subset.42-Dp-5mnyL.woff2","/assets/PretendardVariable.subset.43-DHdpry7N.woff2","/assets/PretendardVariable.subset.44-qHopVhdd.woff2","/assets/PretendardVariable.subset.45-BniyRFfm.woff2","/assets/PretendardVariable.subset.46-BMRq7xC-.woff2","/assets/PretendardVariable.subset.47-B-cWO2pw.woff2","/assets/PretendardVariable.subset.48-Ct-fWrPO.woff2","/assets/PretendardVariable.subset.49-BblQVys9.woff2","/assets/PretendardVariable.subset.5-K_MNGNCe.woff2","/assets/PretendardVariable.subset.50-C8IyFH7L.woff2","/assets/PretendardVariable.subset.51-Bxd0gTAs.woff2","/assets/PretendardVariable.subset.52-CNgqKOOJ.woff2","/assets/PretendardVariable.subset.53-BSRnyb-u.woff2","/assets/PretendardVariable.subset.54-Dt2-cQkx.woff2","/assets/PretendardVariable.subset.55-jFgflYjX.woff2","/assets/PretendardVariable.subset.56-BwZdvJZQ.woff2","/assets/PretendardVariable.subset.57-BwFDg-Fs.woff2","/assets/PretendardVariable.subset.58-DlucQts_.woff2","/assets/PretendardVariable.subset.59-CMkWjhdo.woff2","/assets/PretendardVariable.subset.6-Bxhohlcm.woff2","/assets/PretendardVariable.subset.60-CeHezjjf.woff2","/assets/PretendardVariable.subset.61-PUuTnod4.woff2","/assets/PretendardVariable.subset.62-DGSAWCfb.woff2","/assets/PretendardVariable.subset.63-B35xsm4O.woff2","/assets/PretendardVariable.subset.64-CTbrgYF9.woff2","/assets/PretendardVariable.subset.65-B66rjuyf.woff2","/assets/PretendardVariable.subset.66-C3HqaDeY.woff2","/assets/PretendardVariable.subset.67-BmuXdlDy.woff2","/assets/PretendardVariable.subset.68-DS9B48d0.woff2","/assets/PretendardVariable.subset.69-YT16ymcp.woff2","/assets/PretendardVariable.subset.7-E2HaA55t.woff2","/assets/PretendardVariable.subset.70-BUXiAGMT.woff2","/assets/PretendardVariable.subset.71-DuPZj8us.woff2","/assets/PretendardVariable.subset.72-pYYGrEQR.woff2","/assets/PretendardVariable.subset.73-DMrK970F.woff2","/assets/PretendardVariable.subset.74-D4tQnymK.woff2","/assets/PretendardVariable.subset.75-CxKdrRNf.woff2","/assets/PretendardVariable.subset.76-DhPm2b_q.woff2","/assets/PretendardVariable.subset.77-DwaxqOC8.woff2","/assets/PretendardVariable.subset.78-DhqRbBzT.woff2","/assets/PretendardVariable.subset.79-XpoyPP38.woff2","/assets/PretendardVariable.subset.8-CRbJhhyA.woff2","/assets/PretendardVariable.subset.80-DsV9Qp_h.woff2","/assets/PretendardVariable.subset.81-BZzF9Hb3.woff2","/assets/PretendardVariable.subset.82-BgAHe30u.woff2","/assets/PretendardVariable.subset.83-DF-zBLLe.woff2","/assets/PretendardVariable.subset.84-Brb8EsYQ.woff2","/assets/PretendardVariable.subset.85-Byo_x2hf.woff2","/assets/PretendardVariable.subset.86-XG7lTN_6.woff2","/assets/PretendardVariable.subset.87-Lzui2vbK.woff2","/assets/PretendardVariable.subset.88-CqX6JSgh.woff2","/assets/PretendardVariable.subset.89-DOzqWPpX.woff2","/assets/PretendardVariable.subset.9-Btb3bmS6.woff2","/assets/PretendardVariable.subset.90-BF7RiZjm.woff2","/assets/PretendardVariable.subset.91-Csm0YNoH.woff2","/assets/PrivateRoute-tbDFK56F.js","/assets/abnfDiagram-VCTEODGH-D_zaupmO.js","/assets/actions-source-D9gsrD8o.js","/assets/admin-BK66qzT3.js","/assets/alert-dialog-DEVRTYUv.js","/assets/analytics-DP1zMaVB.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-VsY-8zwH.js","/assets/arc-Dn566JDv.js","/assets/architectureDiagram-5GKGNRK7-HcsZizCM.js","/assets/avatar-D5QH1TZ1.js","/assets/avatar-stack-BGTv61b9.js","/assets/badge-CFOs0QJt.js","/assets/band-CXIQYg3C.js","/assets/blockDiagram-I7D4REHJ-DJ3Ve0sl.js","/assets/board-detail-DNllzauR.js","/assets/board-document-DkM9lHL3.js","/assets/board-export-1y9fD0A9.js","/assets/board-follow-bridge-DgKS3prv.js","/assets/board-view-C0BgR12R.js","/assets/brand-ground-C2DAOU3j.js","/assets/brand-notice-DoG5IKIO.js","/assets/c4Diagram-7LVT6UL2-Dj5n6i8R.js","/assets/channel-CeUZazVN.js","/assets/chart-canvas-C7Xg--gh.js","/assets/chart-editor-panel-DGKsUcHE.js","/assets/chart-object-layer-DDS6kx6p.js","/assets/chart-scene-Bn-4l_Z0.js","/assets/chart-utils-EBIISxor.js","/assets/chat-CnQD4NLl.js","/assets/chat-anchor-Bepo-2Dz.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-live-C6K076yb.js","/assets/chat-page-X5ZQNczZ.js","/assets/chat-panel-Cop3Mk_v.js","/assets/chat-panel-slot-D_q_D9HB.js","/assets/chat-shortcuts-c25gCy4n.js","/assets/checkbox-DrMbISNM.js","/assets/chunk-2Q5K7J3B-gM_0G8c6.js","/assets/chunk-5VM5RSS4-BxRIZu6N.js","/assets/chunk-F27PBJKO-Ch1anENA.js","/assets/chunk-IMKFNOWR-C4fA2_Q0.js","/assets/chunk-JWPE2WC7-CiGn-QtG.js","/assets/chunk-POPQ4Y6H-Bdm3Xrfx.js","/assets/chunk-SVP7TREG-B0y54XgF.js","/assets/chunk-TICWLB2K-ZDcIYH63.js","/assets/chunk-XXDRQBXY-Da5oJeSz.js","/assets/classDiagram-ZZMXUADV-CVuNXWjR.js","/assets/classDiagram-v2-VYDZK3BY-CxkYUV_X.js","/assets/code-language-packs-DZmLy308.js","/assets/color-swatch-button-C0mJEt02.js","/assets/comments-DAXwuvlo.js","/assets/compare-page-DbRj7zEV.js","/assets/conditional-format-panel-C2kS4Vwx.js","/assets/consent-page-DRW8m5ID.js","/assets/context-menu-CVgfbUTU.js","/assets/copy-demo-page-Dp_9tYAj.js","/assets/cose-bilkent-JH36ORCC-BRDhEo9n.js","/assets/create-items-CBtcg_6H.js","/assets/custom-emoji-dialog-D8npP2ZV.js","/assets/cynefin-OW5HDTMX-riCJ8XXQ.js","/assets/cynefinDiagram-5FMLGOSQ-CSzTG4Pf.js","/assets/cytoscape.esm-BRp4dY1k.js","/assets/dagre-GXQ25YYZ-DQzMv4-s.js","/assets/data-validation-panel-BzfEKXlY.js","/assets/datasource-dialog-MZPnBk5Y.js","/assets/datasource-selector-mUh_8nx_.js","/assets/datasource-view-CcBGvk87.js","/assets/datasource.messages-CEIGTrdr.js","/assets/datasources-BYsCMFuZ.js","/assets/date-cell-ESn-61F1.js","/assets/date-format-preference-Bnsx3GO8.js","/assets/deck-fonts-DnWIZU3R.js","/assets/defaultLocale-DinT7CW2.js","/assets/diagram-S7CK7UJ4-BZ2d3I1_.js","/assets/diagram-UQ7AKVKN-DzR9DIbV.js","/assets/diagram-VSXAHHWV-Bz57CeAg.js","/assets/diagram-VX7I27RA-BFkMiaPx.js","/assets/diagram-Z3DM3KII-C_E8DZHc.js","/assets/docs-detail-CXDrkrGY.js","/assets/docs-formatting-toolbar-Dv6IcM0L.js","/assets/docs-text-base-CPbHuJvB.js","/assets/document-analytics-BoCAVlFR.js","/assets/document-detail-DmPslBMM.js","/assets/document-link-Byoivbd6.js","/assets/document-list-BIlcc1TB.js","/assets/document-list-utils-3dA9LIY9.js","/assets/document-thumbnail-BcAoMYb4.js","/assets/document-type-meta-CbDIvvqg.js","/assets/documents-DPrZb2gg.js","/assets/docx-actions-B4RtIqSR.js","/assets/dropdown-menu-C61_OUfN.js","/assets/ebnfDiagram-PWID7BFC-Dr-Ryh7w.js","/assets/editorial-DETxKE4S.css","/assets/emoji-glyph-CERes0il.js","/assets/emoji-picker-BkWrkyUI.js","/assets/emoji.messages-VeZEGcMn.js","/assets/en_US-7vUm0dDz.js","/assets/en_US-C2-cXF9D.js","/assets/erDiagram-RLTQ6QDP-Z4kmA_4e.js","/assets/export-utils-BYEMat5a.js","/assets/file-detail-eJm1BP7h.js","/assets/file-meta-Cb20l8ig.js","/assets/files-eT_X7K6l.js","/assets/fit-to-content-Dc4ME1SQ.js","/assets/flowDiagram-HODETNUW-qIvjAQjy.js","/assets/folders-BfBDN7jv.js","/assets/font-catalog-DchLvRSa.js","/assets/font-catalog.full-Cjd5D0BG.js","/assets/font-family-picker-w_9KCnbF.js","/assets/font-files.data-CdSx2pB6.js","/assets/font-picker-De6Fq_Vn.js","/assets/font-size-picker-DkYhOELG.js","/assets/font-stack-DMqq6E1c.js","/assets/fonts-oD-h3rG-.js","/assets/footer-DEIml6GR.js","/assets/form-detail-BuZEA4Qq.js","/assets/form-renderer-DCvUR_0B.js","/assets/form-respond-page-_VHSrW9p.js","/assets/form-responses-tab-Cjg47thp.js","/assets/format-g3G7q6l-.js","/assets/friendly-BUsWpCOT.css","/assets/ganttDiagram-EL5Y4UJY-BcI9rMIo.js","/assets/generic-file-view-DH4SQt8q.js","/assets/gitGraphDiagram-WWUBYQGX-D2DebJyG.js","/assets/gowun-batang-korean-400-normal-B01U8-a5.woff2","/assets/gowun-batang-korean-700-normal-CH9Iz3IW.woff2","/assets/gowun-dodum-korean-400-normal-kyfibGs5.woff2","/assets/group-channels-K1aaPJP7.js","/assets/history-panel-DkFYhT9V.js","/assets/history-panel-lazy-DDYjFWlm.js","/assets/hwp-actions-BPT9gMd1.js","/assets/image-cache-BjwdqK60.js","/assets/image-object-layer-Bid7_H5D.js","/assets/image-upload-B6waKstN.js","/assets/index-88HoGtym.js","/assets/index-BXuhSZFF.js","/assets/index-Bl7X5gtW.css","/assets/index-CcZwBQiM.js","/assets/index-Cmvg8zrQ.js","/assets/index-RBlbpqCu.js","/assets/infoDiagram-27XIBGKW-DYH4TNEF.js","/assets/init-B1D9XXQE.js","/assets/input-40-zIlvO.js","/assets/invite-accept-Bnb6jISI.js","/assets/ios-shell-DYrYjL52.js","/assets/ishikawaDiagram-5VMMS53U-CTEN--mu.js","/assets/journeyDiagram-3NMN7TZE-Bx_NbO78.js","/assets/kanban-definition-UXKFOSKX-DslzmE_d.js","/assets/katex-_AeMFwZU.js","/assets/label-D2sMeQFQ.js","/assets/lakehouse-feature-BbPvIdw5.js","/assets/last-section-CUPwJj-3.js","/assets/layout-CscTCw4n.js","/assets/layout-DNKSmj7T.js","/assets/linear-C2XyS3Fo.js","/assets/list-empty-state-CnuknEXe.js","/assets/load-error-state-jeaH_ti_.js","/assets/map-comment-store-C4y3wOKU.js","/assets/marketing-page-7C8COCDz.js","/assets/memory-BwMEMnCX.js","/assets/mentions-Ba_TY0pb.js","/assets/mermaid.core-CAjjguUt.js","/assets/messages-BH-2g2Lw.js","/assets/messages-BfNQ_K0W.js","/assets/messages-Bvj8Q2X8.js","/assets/messages-CE_GW9UF.js","/assets/messages-CI2Of0lN.js","/assets/messages-DcF_Dzkr.js","/assets/messages-DvW95VpH.js","/assets/mindmap-definition-YA3MSWOX-D2X2JD4j.js","/assets/mobile-slides-view-BnHZkwDj.js","/assets/mod-k-Ccnp5VCd.js","/assets/moderation-DOgaJV76.js","/assets/newsreader-latin-ext-opsz-normal-BQn1nviT.woff2","/assets/newsreader-latin-opsz-normal-s-izfB6B.woff2","/assets/not-found-page-LAbHli4w.js","/assets/notes-detail-B1iZgCUJ.js","/assets/notes-editor-engine-D9q1SD9X.js","/assets/notes-toolbar-CLBqJEOL.js","/assets/notes-zoom-CGeJKYTS.js","/assets/notifications-Xyo5RTmN.js","/assets/notify-CC4Rpy-b.js","/assets/nunito-latin-ext-wght-normal-CXYtwYOx.woff2","/assets/nunito-latin-wght-normal-BzFMHfZw.woff2","/assets/oauth-BTwDvrgW.js","/assets/object-layer-utils-CODlNhlb.js","/assets/ordinal-CJy_E-bG.js","/assets/page-C7ZyUw8J.js","/assets/page-CG599bTk.js","/assets/page-CbFEiHIu.js","/assets/page-DA47dRi6.js","/assets/page-DbBVxnhx.js","/assets/page-ZhwTYKDX.js","/assets/page-title-DDuq1K_n.js","/assets/pdf-JJW6UtwR.js","/assets/pdf-engine-CFeh69gY.js","/assets/pdf-painter-DQJw2JN-.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-Dh2SDOfU.js","/assets/pickers.messages-BETVCZmA.js","/assets/pieDiagram-E7YTZNPT-BK3EvNg2.js","/assets/pivot-editor-panel-DFty7Zpk.js","/assets/popover-B7CizMFB.js","/assets/pptx-actions-yBT19L1E.js","/assets/pretendardvariable-dynamic-subset-DLraP7fJ.css","/assets/preview-surface-sMcU5zPQ.js","/assets/public-templates-B-I2GMVv.js","/assets/purify.es-BcXyFzu6.js","/assets/quadrantDiagram-AXDQQJYC-gi6GbmFN.js","/assets/radio-group-nNbqy1Qr.js","/assets/railroadDiagram-O6MQD6OU-CzBQ3SL1.js","/assets/rare-D0nHTVOh.js","/assets/report-queue-DrWUeeaN.js","/assets/requirementDiagram-BXWQKSXE-D1XzUVG1.js","/assets/revision-preview-CsFujmim.js","/assets/ruler-backdrop-Cct_1nG1.js","/assets/sankeyDiagram-P5KCCOFB-ChD6P7Wa.js","/assets/scroll-behavior-CJO9S06P.js","/assets/search-params-CqioRaot.js","/assets/section-Cq_VhkjW.js","/assets/section-head-DG2IBS1N.js","/assets/select-B0_VOGqz.js","/assets/send-to-chat-BZDhT1c_.js","/assets/separator-DiY1phLG.js","/assets/sequenceDiagram-WJ2MYXX4-Dv1uJGyC.js","/assets/setting-switch-row-BVQpq-kr.js","/assets/shape-object-layer-HXpLIYmv.js","/assets/share-card-sync-Cdpn0jz_.js","/assets/share-links-DMGVUH62.js","/assets/shared-document-CFw5xe5f.js","/assets/sheet-core-CNdPc4xE.js","/assets/sheet-formula-eval-1ZIPt2KP.js","/assets/sheet-formula-parser-D7k5UXcT.js","/assets/sheet-import-actions-V5ur4SwV.js","/assets/sheet-view-CrE9qLJl.js","/assets/shortcuts-help-dialog-PawDL2VU.js","/assets/side-panel-layout-DhAnQ-PF.js","/assets/site-header-CtGdW8dl.js","/assets/site-pages-B7pSSpuE.js","/assets/sizeCapture-INFHLROL-DqqR4nxn.js","/assets/skeleton-BSw8uFUq.js","/assets/slider-Bn30JnBU.js","/assets/slides-chart-engine-DzC4Iamy.js","/assets/slides-comment-store-DJak-eH5.js","/assets/slides-comments-panel-CkgpjUWv.js","/assets/slides-detail-DlnWiCX8.js","/assets/slides-editor-engine-43mqPEB-.js","/assets/slides-fit-chip-BN8XDeJ4.js","/assets/slides-image-input-D2_i1MfZ.js","/assets/slides-view-CkexGtdI.js","/assets/slides.messages-DZsFGCxk.js","/assets/stateDiagram-D77RDMKH-QeEVRtmf.js","/assets/stateDiagram-v2-MP3YSRHH-DKTvAc_M.js","/assets/string-DRLWP7hL.js","/assets/swimlanes-42K2YHIH-BUXq_ayy.js","/assets/swimlanesDiagram-VR7AAH4N-D86ftomX.js","/assets/switch-BbYZYAjE.js","/assets/table-0KHl63Ws.js","/assets/table-grid-picker-r34-4Lru.js","/assets/tabs-BVpgqjZH.js","/assets/template-category-items-8r5U5w9s.js","/assets/template-gallery-DSoM-wxy.js","/assets/template-landing-cgcUYCgd.js","/assets/template-review-queue-BfcjXMWF.js","/assets/text-edit-section-BpRQmp3G.js","/assets/textarea-Cvd80HoH.js","/assets/theme-CbDdbPHH.js","/assets/theme-panel-B3xK8Z-8.js","/assets/theme-toggle-Bb7driZC.js","/assets/thumbhash-BXID9I4o.js","/assets/thumbnails-4pjejXw6.js","/assets/time-BugOQ-DT.js","/assets/timeline-definition-24CTP7MA-1IPfeLSE.js","/assets/toggle-BwgsffVK.js","/assets/toolbar-QF9AOuGB.js","/assets/toolbar-overflow-hO5zFLdK.js","/assets/toolbar.messages-yqIVoBYU.js","/assets/trash-page-CZcTkDJF.js","/assets/upload-kind-B5OKqpjX.js","/assets/upload-panel-CgMaFkOn.js","/assets/upload-queue-roZlyrOq.js","/assets/use-account-settings-D_PUh5en.js","/assets/use-case-prompt-Wv0nRSx1.js","/assets/use-chat-4mB_VbeW.js","/assets/use-chat-badge-D7qQc-0b.js","/assets/use-chat-stream-Dd_XhJUO.js","/assets/use-coarse-pointer-CT5-3QAT.js","/assets/use-discussion-signal-BvV0e8Gl.js","/assets/use-document-search-De2XYNch.js","/assets/use-long-press-BsLcxkx5.js","/assets/use-mobile-sheet-gestures-e80TKHgx.js","/assets/use-moderation-xO_OV3VU.js","/assets/use-object-layer-weYcHgGu.js","/assets/use-overflow-edges-C3YbbIbl.js","/assets/use-presence-reporter-LdVyq5lW.js","/assets/use-presence-updater-CHFFiqz_.js","/assets/use-quick-switcher-DV5lkl1K.js","/assets/use-record-views-WEkF6mXT.js","/assets/use-reveal-B_ipLuPH.js","/assets/use-revision-history-aCk3zmAM.js","/assets/use-send-to-chat-Dzq29kUF.js","/assets/use-template-tab-veV15xnk.js","/assets/use-thumbnail-auto-capture-Ca-kJ79_.js","/assets/use-view-analytics-DjRHBOe2.js","/assets/use-workspace-chat-enabled-M-fcY6S8.js","/assets/use-workspace-members-CgXgfS0R.js","/assets/use-workspace-nav-items-DZIoRCbe.js","/assets/use-zoom-shortcuts-BMW3HGzJ.js","/assets/vendor-app-B8ZYjbvw.js","/assets/vendor-jszip-DY-heUyw.js","/assets/vendor-react-C9SfMMXz.js","/assets/vendor-ui-CCFbh7Vy.js","/assets/vendor-ui-history-Boht99NS.js","/assets/vendor-yorkie-hZ4HuBYc.js","/assets/vennDiagram-4TSXK5OY-CvX-oz8j.js","/assets/views-trend-chart-DbjOAA8X.js","/assets/wardleyDiagram-VM6X3IG4-CKatptwX.js","/assets/wb-button-3mOvXTEe.js","/assets/webhook-copy-64ZYsSX3.js","/assets/webhook-detail-page-CfczMOg4.js","/assets/webhooks-section-Dnv_mLzA.js","/assets/workspace-analytics-CgcCGDwf.js","/assets/workspace-documents-DmOjPW-u.js","/assets/workspace-home-B2yeNzPh.js","/assets/workspace-settings-oR1PkLVB.js","/assets/workspace-templates-CaB6rURo.js","/assets/xlsx-drawing-parser-C7UDDmLs.js","/assets/xychartDiagram-S5SC5T6Z-B43ybVap.js","/assets/yorkie-array-remove-DJGG6yEa.js","/assets/yorkie-board-store-CwynA_lx.js","/assets/yorkie-doc-store-DJ6WPRq1.js","/assets/yorkie-plain-BlpFcnzy.js","/assets/yorkie-slides-store-BU-d9fKy.js","/assets/zoom-control-C02U_OCu.js","/assets/zoom-persistence-BwSX08dq.js","/assets/zoom-toast-BS3oO-M3.js"]};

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
