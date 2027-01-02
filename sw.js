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
const MANIFEST = {"version":"2909e79c55aaae00","base":"/","precache":["/assets/PrivateRoute-BE2cgj4X.js","/assets/analytics-D-3r0X54.js","/assets/chat-D9M4LBfJ.js","/assets/chat-live-HwlUvT8K.js","/assets/index-DXdAZC2s.js","/assets/index-fqveURo7.css","/assets/messages--cuyFsAw.js","/assets/page-title-D4c8xqTC.js","/assets/use-account-settings-BiwvpSvA.js","/assets/use-chat-badge-CB2C0Vi-.js","/assets/use-chat-stream-D1qykRcm.js","/assets/use-presence-reporter-BsgkQc3r.js","/assets/use-record-views-CgIW9sJr.js","/assets/use-view-analytics-CQT32nS3.js","/assets/vendor-app-D52M2Xgk.js","/assets/vendor-react-BjTZa6RI.js","/assets/vendor-ui-Dy7ZSVlq.js","/assets/vendor-yorkie-BnXmoShf.js"],"assets":["/assets/AuthorAvatar-L-qh0CJX.js","/assets/CommentSheet-LKJNWSa2.js","/assets/CommentSidePanel-BIaI2y7J.js","/assets/CommentThreadCard-BTc79z_z.js","/assets/CommentThreadPanel-BfzMiZGU.js","/assets/IconAdjustmentsHorizontal-HJd911V0.js","/assets/IconAlertTriangle-t3OoQh5h.js","/assets/IconAlignJustified-DVrfLVhF.js","/assets/IconArrowDown-D-cE-RNc.js","/assets/IconArrowUp-B78-QkXl.js","/assets/IconBorderAll-GJM7soCT.js","/assets/IconBrush-BGDdUfNC.js","/assets/IconCalendar-BSJBSRRQ.js","/assets/IconChevronRight-Bdc9xm8M.js","/assets/IconChevronUp-ZuKDu9Np.js","/assets/IconCopy-CNCvryaM.js","/assets/IconDots-CX6MIFCY.js","/assets/IconDotsVertical-DZTvWJTl.js","/assets/IconDownload-BOmmmMBW.js","/assets/IconExternalLink-BXLx2zwn.js","/assets/IconEye-CVwp93mR.js","/assets/IconEyeOff-C2idPde-.js","/assets/IconFileDownload-C8798QoB.js","/assets/IconForms-Dahe1Jv2.js","/assets/IconHash-eRG4rZtr.js","/assets/IconKeyboard-DCUK2rAL.js","/assets/IconLetterT-DU92V3Pi.js","/assets/IconLink-Dzsk3mDF.js","/assets/IconList-CIu_6j-Y.js","/assets/IconListCheck-BNfT2yEQ.js","/assets/IconListNumbers-DfE1-1dm.js","/assets/IconLock-CwLWsjBp.js","/assets/IconMessagePlus-BkbAVRK6.js","/assets/IconPalette-CAcTOnfo.js","/assets/IconPencil-CnXHuR16.js","/assets/IconPhoto-CB7dwoDZ.js","/assets/IconPlayerPlay-AadZQpGd.js","/assets/IconPlus-DID8P03b.js","/assets/IconRowInsertTop-GgcxNHLY.js","/assets/IconStrikethrough-DaG5vgBx.js","/assets/IconTable-BH9XPgs6.js","/assets/IconTrash-DaznhjFj.js","/assets/IconUser-Cfrp9Tbi.js","/assets/IconUserPlus-BkFGdto8.js","/assets/IconUsers-DIl5Eh9Z.js","/assets/KaTeX_AMS-Regular-BQhdFMY1.woff2","/assets/KaTeX_AMS-Regular-DMm9YOAa.woff","/assets/KaTeX_AMS-Regular-DRggAlZN.ttf","/assets/KaTeX_Caligraphic-Bold-ATXxdsX0.ttf","/assets/KaTeX_Caligraphic-Bold-BEiXGLvX.woff","/assets/KaTeX_Caligraphic-Bold-Dq_IR9rO.woff2","/assets/KaTeX_Caligraphic-Regular-CTRA-rTL.woff","/assets/KaTeX_Caligraphic-Regular-Di6jR-x-.woff2","/assets/KaTeX_Caligraphic-Regular-wX97UBjC.ttf","/assets/KaTeX_Fraktur-Bold-BdnERNNW.ttf","/assets/KaTeX_Fraktur-Bold-BsDP51OF.woff","/assets/KaTeX_Fraktur-Bold-CL6g_b3V.woff2","/assets/KaTeX_Fraktur-Regular-CB_wures.ttf","/assets/KaTeX_Fraktur-Regular-CTYiF6lA.woff2","/assets/KaTeX_Fraktur-Regular-Dxdc4cR9.woff","/assets/KaTeX_Main-Bold-Cx986IdX.woff2","/assets/KaTeX_Main-Bold-Jm3AIy58.woff","/assets/KaTeX_Main-Bold-waoOVXN0.ttf","/assets/KaTeX_Main-BoldItalic-DxDJ3AOS.woff2","/assets/KaTeX_Main-BoldItalic-DzxPMmG6.ttf","/assets/KaTeX_Main-BoldItalic-SpSLRI95.woff","/assets/KaTeX_Main-Italic-3WenGoN9.ttf","/assets/KaTeX_Main-Italic-BMLOBm91.woff","/assets/KaTeX_Main-Italic-NWA7e6Wa.woff2","/assets/KaTeX_Main-Regular-B22Nviop.woff2","/assets/KaTeX_Main-Regular-Dr94JaBh.woff","/assets/KaTeX_Main-Regular-ypZvNtVU.ttf","/assets/KaTeX_Math-BoldItalic-B3XSjfu4.ttf","/assets/KaTeX_Math-BoldItalic-CZnvNsCZ.woff2","/assets/KaTeX_Math-BoldItalic-iY-2wyZ7.woff","/assets/KaTeX_Math-Italic-DA0__PXp.woff","/assets/KaTeX_Math-Italic-flOr_0UB.ttf","/assets/KaTeX_Math-Italic-t53AETM-.woff2","/assets/KaTeX_SansSerif-Bold-CFMepnvq.ttf","/assets/KaTeX_SansSerif-Bold-D1sUS0GD.woff2","/assets/KaTeX_SansSerif-Bold-DbIhKOiC.woff","/assets/KaTeX_SansSerif-Italic-C3H0VqGB.woff2","/assets/KaTeX_SansSerif-Italic-DN2j7dab.woff","/assets/KaTeX_SansSerif-Italic-YYjJ1zSn.ttf","/assets/KaTeX_SansSerif-Regular-BNo7hRIc.ttf","/assets/KaTeX_SansSerif-Regular-CS6fqUqJ.woff","/assets/KaTeX_SansSerif-Regular-DDBCnlJ7.woff2","/assets/KaTeX_Script-Regular-C5JkGWo-.ttf","/assets/KaTeX_Script-Regular-D3wIWfF6.woff2","/assets/KaTeX_Script-Regular-D5yQViql.woff","/assets/KaTeX_Size1-Regular-C195tn64.woff","/assets/KaTeX_Size1-Regular-Dbsnue_I.ttf","/assets/KaTeX_Size1-Regular-mCD8mA8B.woff2","/assets/KaTeX_Size2-Regular-B7gKUWhC.ttf","/assets/KaTeX_Size2-Regular-Dy4dx90m.woff2","/assets/KaTeX_Size2-Regular-oD1tc_U0.woff","/assets/KaTeX_Size3-Regular-CTq5MqoE.woff","/assets/KaTeX_Size3-Regular-DgpXs0kz.ttf","/assets/KaTeX_Size4-Regular-BF-4gkZK.woff","/assets/KaTeX_Size4-Regular-DWFBv043.ttf","/assets/KaTeX_Size4-Regular-Dl5lxZxV.woff2","/assets/KaTeX_Typewriter-Regular-C0xS9mPB.woff","/assets/KaTeX_Typewriter-Regular-CO6r4hn1.woff2","/assets/KaTeX_Typewriter-Regular-D3Ib7_Hf.ttf","/assets/Layout-W7LJapYR.js","/assets/PretendardVariable.subset.0-BHUkWNFR.woff2","/assets/PretendardVariable.subset.1-C-__qv6_.woff2","/assets/PretendardVariable.subset.10-DzSWztS8.woff2","/assets/PretendardVariable.subset.11-CqVmlKJn.woff2","/assets/PretendardVariable.subset.12-BHuZSgT0.woff2","/assets/PretendardVariable.subset.13-C42mj_j2.woff2","/assets/PretendardVariable.subset.14-Bl512uUX.woff2","/assets/PretendardVariable.subset.15-D04iXIE3.woff2","/assets/PretendardVariable.subset.16-BQUnS2GX.woff2","/assets/PretendardVariable.subset.17-BfZSA-Xc.woff2","/assets/PretendardVariable.subset.18-CwAxMC3C.woff2","/assets/PretendardVariable.subset.19-CJu4Zcdo.woff2","/assets/PretendardVariable.subset.2-dCZkyKLw.woff2","/assets/PretendardVariable.subset.20-Ig1-z3n5.woff2","/assets/PretendardVariable.subset.21-yKPEdLXC.woff2","/assets/PretendardVariable.subset.22-CSqxKoOs.woff2","/assets/PretendardVariable.subset.23-DK80wi0t.woff2","/assets/PretendardVariable.subset.24-CmkE8Q8D.woff2","/assets/PretendardVariable.subset.25-CsoWBIZB.woff2","/assets/PretendardVariable.subset.26-Sozl8dw8.woff2","/assets/PretendardVariable.subset.27-CT6nuW9L.woff2","/assets/PretendardVariable.subset.28-CpO0Y96p.woff2","/assets/PretendardVariable.subset.29-D6hjrUWm.woff2","/assets/PretendardVariable.subset.3-Dqw33sf4.woff2","/assets/PretendardVariable.subset.30-CWDM1c0J.woff2","/assets/PretendardVariable.subset.31-CdmyZ5mm.woff2","/assets/PretendardVariable.subset.32-CGnFWD2i.woff2","/assets/PretendardVariable.subset.33--0OT__YQ.woff2","/assets/PretendardVariable.subset.34-CaCS33Md.woff2","/assets/PretendardVariable.subset.35-DWFYRGLp.woff2","/assets/PretendardVariable.subset.36-Dn5IBRQB.woff2","/assets/PretendardVariable.subset.37-BD6FyOtY.woff2","/assets/PretendardVariable.subset.38-D4hu443z.woff2","/assets/PretendardVariable.subset.39-B_7wfth9.woff2","/assets/PretendardVariable.subset.4-Bvh2YGoc.woff2","/assets/PretendardVariable.subset.40-BDaOfdUe.woff2","/assets/PretendardVariable.subset.41-BUACvzZC.woff2","/assets/PretendardVariable.subset.42-Dp-5mnyL.woff2","/assets/PretendardVariable.subset.43-DHdpry7N.woff2","/assets/PretendardVariable.subset.44-qHopVhdd.woff2","/assets/PretendardVariable.subset.45-BniyRFfm.woff2","/assets/PretendardVariable.subset.46-BMRq7xC-.woff2","/assets/PretendardVariable.subset.47-B-cWO2pw.woff2","/assets/PretendardVariable.subset.48-Ct-fWrPO.woff2","/assets/PretendardVariable.subset.49-BblQVys9.woff2","/assets/PretendardVariable.subset.5-K_MNGNCe.woff2","/assets/PretendardVariable.subset.50-C8IyFH7L.woff2","/assets/PretendardVariable.subset.51-Bxd0gTAs.woff2","/assets/PretendardVariable.subset.52-CNgqKOOJ.woff2","/assets/PretendardVariable.subset.53-BSRnyb-u.woff2","/assets/PretendardVariable.subset.54-Dt2-cQkx.woff2","/assets/PretendardVariable.subset.55-jFgflYjX.woff2","/assets/PretendardVariable.subset.56-BwZdvJZQ.woff2","/assets/PretendardVariable.subset.57-BwFDg-Fs.woff2","/assets/PretendardVariable.subset.58-DlucQts_.woff2","/assets/PretendardVariable.subset.59-CMkWjhdo.woff2","/assets/PretendardVariable.subset.6-Bxhohlcm.woff2","/assets/PretendardVariable.subset.60-CeHezjjf.woff2","/assets/PretendardVariable.subset.61-PUuTnod4.woff2","/assets/PretendardVariable.subset.62-DGSAWCfb.woff2","/assets/PretendardVariable.subset.63-B35xsm4O.woff2","/assets/PretendardVariable.subset.64-CTbrgYF9.woff2","/assets/PretendardVariable.subset.65-B66rjuyf.woff2","/assets/PretendardVariable.subset.66-C3HqaDeY.woff2","/assets/PretendardVariable.subset.67-BmuXdlDy.woff2","/assets/PretendardVariable.subset.68-DS9B48d0.woff2","/assets/PretendardVariable.subset.69-YT16ymcp.woff2","/assets/PretendardVariable.subset.7-E2HaA55t.woff2","/assets/PretendardVariable.subset.70-BUXiAGMT.woff2","/assets/PretendardVariable.subset.71-DuPZj8us.woff2","/assets/PretendardVariable.subset.72-pYYGrEQR.woff2","/assets/PretendardVariable.subset.73-DMrK970F.woff2","/assets/PretendardVariable.subset.74-D4tQnymK.woff2","/assets/PretendardVariable.subset.75-CxKdrRNf.woff2","/assets/PretendardVariable.subset.76-DhPm2b_q.woff2","/assets/PretendardVariable.subset.77-DwaxqOC8.woff2","/assets/PretendardVariable.subset.78-DhqRbBzT.woff2","/assets/PretendardVariable.subset.79-XpoyPP38.woff2","/assets/PretendardVariable.subset.8-CRbJhhyA.woff2","/assets/PretendardVariable.subset.80-DsV9Qp_h.woff2","/assets/PretendardVariable.subset.81-BZzF9Hb3.woff2","/assets/PretendardVariable.subset.82-BgAHe30u.woff2","/assets/PretendardVariable.subset.83-DF-zBLLe.woff2","/assets/PretendardVariable.subset.84-Brb8EsYQ.woff2","/assets/PretendardVariable.subset.85-Byo_x2hf.woff2","/assets/PretendardVariable.subset.86-XG7lTN_6.woff2","/assets/PretendardVariable.subset.87-Lzui2vbK.woff2","/assets/PretendardVariable.subset.88-CqX6JSgh.woff2","/assets/PretendardVariable.subset.89-DOzqWPpX.woff2","/assets/PretendardVariable.subset.9-Btb3bmS6.woff2","/assets/PretendardVariable.subset.90-BF7RiZjm.woff2","/assets/PretendardVariable.subset.91-Csm0YNoH.woff2","/assets/PrivateRoute-BE2cgj4X.js","/assets/abnfDiagram-VCTEODGH-CoUk966K.js","/assets/accounts-page-Dbv2n9PB.js","/assets/actions-source-gzbo3wMp.js","/assets/admin-DkUBFxLT.js","/assets/alert-dialog-CDq-l5vq.js","/assets/analytics-D-3r0X54.js","/assets/app-store-badge-CVyK0T4N.svg","/assets/apply-imported-content-CC_D81EY.js","/assets/arc-LLsAzQvJ.js","/assets/architectureDiagram-5GKGNRK7-BVRLRmfx.js","/assets/audit-log-page-C7dRQuP-.js","/assets/audit-paths-JaySlNOa.js","/assets/avatar-CofCJbkp.js","/assets/avatar-stack-CG5iF2Az.js","/assets/badge-tghvpCRY.js","/assets/band-DdC7j_eB.js","/assets/blockDiagram-I7D4REHJ-DJGPk9vb.js","/assets/board-detail-BdWiFZkh.js","/assets/board-document-DVNVqCoq.js","/assets/board-export-B3CxDhtz.js","/assets/board-follow-bridge-DErlY9Vj.js","/assets/board-view-DEVj7UH5.js","/assets/brand-ground-IVNjWQzg.js","/assets/brand-notice-CaQJgGca.js","/assets/c4Diagram-7LVT6UL2-DQxB0JAO.js","/assets/channel-C0dDPbQQ.js","/assets/chart-CQNtifKe.js","/assets/chart-canvas-CpOyBwHH.js","/assets/chart-editor-panel-CY96cW53.js","/assets/chart-object-layer-CQAyY9FL.js","/assets/chart-scene-DG_JBkiM.js","/assets/chart-utils-DAtE-ZiQ.js","/assets/chat-D9M4LBfJ.js","/assets/chat-anchor-EDVlbRV1.js","/assets/chat-beside-dark-1280-Cmh_Re5v.webp","/assets/chat-beside-dark-2560-CAV1Knc-.webp","/assets/chat-beside-light-1280-1WpdpDCr.webp","/assets/chat-beside-light-2560-BV4QtAYA.webp","/assets/chat-bot-dark-1280-DDBlLqqG.webp","/assets/chat-bot-dark-2560-KLAzMIZ4.webp","/assets/chat-bot-light-1280-3vTAxZAN.webp","/assets/chat-bot-light-2560-BRzLYH22.webp","/assets/chat-channel-dark-1280-CrbMtQ0c.webp","/assets/chat-channel-dark-2560-rSV2Wo_j.webp","/assets/chat-channel-light-1280-D0SWXDz7.webp","/assets/chat-channel-light-2560-B7tC9w51.webp","/assets/chat-live-HwlUvT8K.js","/assets/chat-page-B4zBWLHJ.js","/assets/chat-panel-P8aDRLDd.js","/assets/chat-panel-slot-D5V_d8y7.js","/assets/chat-shortcuts-Df_Td8lM.js","/assets/checkbox-BXHkjntM.js","/assets/chunk-2Q5K7J3B-jocpz1zx.js","/assets/chunk-5VM5RSS4-DylNtdFA.js","/assets/chunk-F27PBJKO-DvjlvRYZ.js","/assets/chunk-IMKFNOWR-BcqreT4e.js","/assets/chunk-JWPE2WC7-BQGjJrtH.js","/assets/chunk-POPQ4Y6H-DX0AvkQh.js","/assets/chunk-SVP7TREG-8Vqz5Ukt.js","/assets/chunk-TICWLB2K-Cjy8ljR0.js","/assets/chunk-XXDRQBXY-BB-WvQ4F.js","/assets/classDiagram-ZZMXUADV-c4om2VQS.js","/assets/classDiagram-v2-VYDZK3BY-IO8Z0eJy.js","/assets/code-language-packs-DgYamu3S.js","/assets/color-swatch-button-BjWkUnRa.js","/assets/comments-B-v-1nog.js","/assets/compare-page-CtzfavUA.js","/assets/conditional-format-panel-BLIlBW8H.js","/assets/consent-page-xmse9U-T.js","/assets/context-menu-C3fofMC7.js","/assets/copy-demo-page-BOEXfs4z.js","/assets/cose-bilkent-JH36ORCC-Daw888Mv.js","/assets/custom-emoji-dialog-DX8lzKkk.js","/assets/cynefin-OW5HDTMX-Bbf3MbOh.js","/assets/cynefinDiagram-5FMLGOSQ-DMvRKxjF.js","/assets/cytoscape.esm-zPJPooSR.js","/assets/dagre-GXQ25YYZ-BK_NMePK.js","/assets/data-validation-panel-DeFhlaKa.js","/assets/datasource-dialog-BTckbXbx.js","/assets/datasource-selector-CCs9BvEN.js","/assets/datasource-view-BbQWuEH1.js","/assets/datasource.messages-DDQjdCzl.js","/assets/datasources-Cx5WtcBz.js","/assets/date-cell-rsTY6hAt.js","/assets/date-format-preference-MAiNxYZD.js","/assets/deck-fonts-CwOUpgko.js","/assets/defaultLocale-BkMx25FT.js","/assets/diagram-S7CK7UJ4-CR3gz4Qg.js","/assets/diagram-UQ7AKVKN-q87regOs.js","/assets/diagram-VSXAHHWV-JtYArXw-.js","/assets/diagram-VX7I27RA-CMqSqbKz.js","/assets/diagram-Z3DM3KII-C6LIk1fU.js","/assets/docs-detail-C1ckIvrJ.js","/assets/docs-fields-panel-CzA26dU8.js","/assets/docs-formatting-toolbar-DLayctMt.js","/assets/docs-text-base-CNZe-bGy.js","/assets/docs-zoom-8Ki8maEK.js","/assets/document-analytics-BntvQqvf.js","/assets/document-detail-CiJasFa8.js","/assets/document-link-CEJzdUxg.js","/assets/document-list-utils-BL-7swcv.js","/assets/document-thumbnail-CLlJEycc.js","/assets/document-type-meta-CO5SZA_0.js","/assets/documents-aSc4T-6N.js","/assets/docx-actions-2oEBDs35.js","/assets/download-file-BhdpdiwC.js","/assets/dropdown-menu-D_iy7Wne.js","/assets/ebnfDiagram-PWID7BFC-BcJjJCvr.js","/assets/editorial-DETxKE4S.css","/assets/emoji-glyph-CSuGZjVc.js","/assets/emoji-picker-CkzfmMgx.js","/assets/emoji.messages-D8TMfEWL.js","/assets/en_US-CMtGIHCy.js","/assets/en_US-D-8boCMd.js","/assets/erDiagram-RLTQ6QDP-CNIZwiNR.js","/assets/export-utils-f-3nspPI.js","/assets/file-detail-BBQguNf4.js","/assets/file-meta-QwjYez2z.js","/assets/files-DE4kgYwF.js","/assets/fit-to-content-JQaTzgiB.js","/assets/flowDiagram-HODETNUW-Dsztme8F.js","/assets/focus-surface-BsQc4xuP.js","/assets/folders-DSoVfcji.js","/assets/font-catalog-BMYLMul8.js","/assets/font-catalog.full-Dd0L4MYw.js","/assets/font-family-picker-D4uoCjxI.js","/assets/font-files.data-Dt8axc-r.js","/assets/font-picker-nIC34ZGC.js","/assets/font-size-picker-CC0NYKhy.js","/assets/font-stack-CwiVoIAU.js","/assets/fonts-BlAk8Qx9.js","/assets/footer-O3RKqdf1.js","/assets/form-detail-CsMVaF7A.js","/assets/form-renderer-BbWfyc2U.js","/assets/form-respond-page-B_dqvx34.js","/assets/form-responses-tab-CLjISA9i.js","/assets/format-B3p1gtST.js","/assets/friendly-BUsWpCOT.css","/assets/ganttDiagram-EL5Y4UJY-MqqFcofz.js","/assets/generic-file-view-DvQF4DHn.js","/assets/gitGraphDiagram-WWUBYQGX-C2fSuk7v.js","/assets/gowun-batang-korean-400-normal-B01U8-a5.woff2","/assets/gowun-batang-korean-700-normal-CH9Iz3IW.woff2","/assets/gowun-dodum-korean-400-normal-kyfibGs5.woff2","/assets/group-channels-DipXlQPF.js","/assets/history-panel-C7BnXN61.js","/assets/history-panel-lazy-PgJPrv8a.js","/assets/hwp-actions-COK6VsIJ.js","/assets/hwpx-actions-WrK-R_re.js","/assets/image-cache-DSIlJ5Am.js","/assets/image-downscale-BmQ8uuK_.js","/assets/image-lightbox-stage-DHyJZaA4.js","/assets/image-object-layer-Cmt5_Ymj.js","/assets/image-upload-BspwMYh9.js","/assets/index-BChRmE9h.js","/assets/index-DXdAZC2s.js","/assets/index-Dr0F6do_.js","/assets/index-_ZudyDAU.js","/assets/index-fqveURo7.css","/assets/index-tgDa2VG5.js","/assets/infoDiagram-27XIBGKW-D6q4Q0xO.js","/assets/init-5iwKCpPR.js","/assets/input-CYR4r9xh.js","/assets/invite-accept-DTn_34DU.js","/assets/ishikawaDiagram-5VMMS53U-CPOUtyFz.js","/assets/journeyDiagram-3NMN7TZE-LFqKKw8A.js","/assets/kanban-definition-UXKFOSKX-DVHEYkFZ.js","/assets/katex-HKYuN9S0.js","/assets/label-Hzyh-V-v.js","/assets/lakehouse-feature-Dhde2oH-.js","/assets/last-section-D7E_WoaK.js","/assets/layout-eGyToInx.js","/assets/layout-thERIpjl.js","/assets/linear-BBzh4vGx.js","/assets/list-empty-state-CbUvQ_tB.js","/assets/load-error-state-CWwjqYnk.js","/assets/map-comment-store-mZv0MSGh.js","/assets/marketing-page-tFKRqOck.js","/assets/memory-wrjb8LYD.js","/assets/mentions-DF7sl9fC.js","/assets/mermaid.core-Dj9CjM1N.js","/assets/messages--cuyFsAw.js","/assets/messages-1gInXrM0.js","/assets/messages-BiDhtN_u.js","/assets/messages-Bz3mcB1Z.js","/assets/messages-CK7j7DEV.js","/assets/messages-etqFvNrG.js","/assets/mindmap-definition-YA3MSWOX-CrX8sF_s.js","/assets/mobile-shell.messages-CSNoL_ES.js","/assets/mobile-slides-view-CH2EIMnR.js","/assets/mod-k-BlejgmkJ.js","/assets/moderation-BiJI4vIe.js","/assets/newsreader-latin-ext-opsz-normal-BQn1nviT.woff2","/assets/newsreader-latin-opsz-normal-s-izfB6B.woff2","/assets/not-found-page-BIZ8hU9i.js","/assets/notes-detail-tIYqf--g.js","/assets/notes-editor-engine-DNp7u3Pt.js","/assets/notes-toolbar-Ckc4sVFB.js","/assets/notes-zoom-Do3Tuxmw.js","/assets/notifications-BPGmJTsf.js","/assets/notify-C_MlVVF6.js","/assets/nunito-latin-ext-wght-normal-CXYtwYOx.woff2","/assets/nunito-latin-wght-normal-BzFMHfZw.woff2","/assets/oauth-ZaaNa8ch.js","/assets/object-layer-utils-BxZTp7nx.js","/assets/ordinal-Dznfukkv.js","/assets/page-5t51-4XG.js","/assets/page-9ZtzGqU_.js","/assets/page-B39Hfuw4.js","/assets/page-B8tBne2P.js","/assets/page-Ba8U0uZZ.js","/assets/page-VeD_xGvv.js","/assets/page-title-D4c8xqTC.js","/assets/pdf-6fAjajYJ.js","/assets/pdf-engine-DL-oyRIx.js","/assets/pdf-painter-Dn2poy5X.js","/assets/pdf.worker.min-BmVo14Nb.mjs","/assets/pegDiagram-XKGWAZYB-CVWxMCAD.js","/assets/person-fill-CuNP0L1f.js","/assets/pickers.messages-DQdGTokM.js","/assets/pieDiagram-E7YTZNPT-CunFlyXT.js","/assets/pivot-editor-panel-BJ1VMFQD.js","/assets/popover-nP4Xrd6c.js","/assets/pptx-actions-BSV8Rlto.js","/assets/pretendardvariable-dynamic-subset-DLraP7fJ.css","/assets/preview-surface-DRlagm8v.js","/assets/public-templates-BWOwC7AT.js","/assets/pull-to-refresh--DqScSZg.js","/assets/purify.es-Dx0BQ4uo.js","/assets/quadrantDiagram-AXDQQJYC-DVELPZAe.js","/assets/radio-group-BaIR05qm.js","/assets/railroadDiagram-O6MQD6OU-CAhNUkHt.js","/assets/rare-KwXZK3X7.js","/assets/report-queue-BQdh8eLw.js","/assets/requirementDiagram-BXWQKSXE-D79dURQP.js","/assets/revision-preview-Vi7-IwT0.js","/assets/ruler-backdrop-cg9GxOr3.js","/assets/sankeyDiagram-P5KCCOFB-55wrbJc7.js","/assets/scroll-behavior-Cvk2dCka.js","/assets/search-params--3OjAFek.js","/assets/section-DTg0yj_8.js","/assets/section-head-cnHxTfjL.js","/assets/select-Cqy6nzPX.js","/assets/send-to-chat-UmTrC5dQ.js","/assets/separator-fWE0_OP5.js","/assets/sequenceDiagram-WJ2MYXX4-pZL-HKTB.js","/assets/setting-switch-row-ByKoLQCZ.js","/assets/settings-section-ZhE-mqUw.js","/assets/shape-WncUSAGt.js","/assets/shape-object-layer-C0m1Jfym.js","/assets/shape-object-utils-BG8wwUlM.js","/assets/share-card-sync-BleGvEYI.js","/assets/share-links-DWjhBHwf.js","/assets/shared-document-BzJ7zK3P.js","/assets/sheet-core-pe_H5K1T.js","/assets/sheet-export-actions-DfCAi7G1.js","/assets/sheet-font-control-Dbll0Ipd.js","/assets/sheet-fonts-ZRBe4ZLq.js","/assets/sheet-formula-eval-gyflGT7l.js","/assets/sheet-formula-parser-DhHYgfts.js","/assets/sheet-import-actions-2Kirjfo7.js","/assets/sheet-panel-layout-pynzV2Cw.js","/assets/sheet-view-CsAde-UX.js","/assets/shortcuts-help-dialog-2xxmcOo8.js","/assets/side-panel-layout-B1wJv9pL.js","/assets/site-header-D5H9z5Kr.js","/assets/site-pages-Cjm1aMHj.js","/assets/sizeCapture-INFHLROL-CjtWcY62.js","/assets/slider-DA1Q50ps.js","/assets/slides-chart-engine-BqyxBcSi.js","/assets/slides-comment-store-CWl3CNs8.js","/assets/slides-comments-panel-CBP9gSpV.js","/assets/slides-detail-BTjWDGvZ.js","/assets/slides-editor-engine-CdCRM_4m.js","/assets/slides-image-input-BQTz5u6I.js","/assets/slides-phone-BIYMmFr3.js","/assets/slides-typing-view-z8_9D3uL.js","/assets/slides-view-VZoMTlx6.js","/assets/slides.messages-CrgSsQTk.js","/assets/stateDiagram-D77RDMKH-CD_7R8v8.js","/assets/stateDiagram-v2-MP3YSRHH-CeaIemkb.js","/assets/string-DQQTYNp2.js","/assets/swimlanes-42K2YHIH-BsQh2OGM.js","/assets/swimlanesDiagram-VR7AAH4N-BDsWRuJX.js","/assets/switch-DpaZ2IiP.js","/assets/table-DH10qdkP.js","/assets/table-grid-picker-Ch1aVL79.js","/assets/tabs-H8z4-7UP.js","/assets/template-category-items-CSku8raf.js","/assets/template-gallery-BxJQWe2U.js","/assets/template-landing-Bb__TDfm.js","/assets/template-review-queue-COurtJCK.js","/assets/text-edit-section-BAaYZlT-.js","/assets/text-paragraph-group-o_2irx2v.js","/assets/textarea-BZmMw7PE.js","/assets/theme-CC6dTZba.js","/assets/theme-panel-Cl4mCkPJ.js","/assets/theme-toggle-Y77VR3HO.js","/assets/thumbhash-CHR23xt6.js","/assets/thumbnails-9EjnRBgz.js","/assets/time-CuEcPc1Q.js","/assets/timeline-definition-24CTP7MA-bPehpVhr.js","/assets/toggle-Dr0zC5j6.js","/assets/toolbar-DLghCzTx.js","/assets/toolbar-overflow-DUpI71xZ.js","/assets/toolbar.messages-BTCJl2_7.js","/assets/trash-page-aZYUQLCU.js","/assets/upload-kind-DbiF6Zz_.js","/assets/upload-panel-CxmqgHKw.js","/assets/upload-queue-DrPgpAID.js","/assets/use-account-settings-BiwvpSvA.js","/assets/use-case-prompt-BYjSxNUB.js","/assets/use-chat-Bk1rFKhs.js","/assets/use-chat-badge-CB2C0Vi-.js","/assets/use-chat-stream-D1qykRcm.js","/assets/use-coarse-pointer-BxBrjg1z.js","/assets/use-discussion-signal-Dt2OQdij.js","/assets/use-document-search-C3UhLdtp.js","/assets/use-long-press-GBDzHlA0.js","/assets/use-mobile-sheet-gestures-B0SyrtaS.js","/assets/use-moderation-BPwOP5Oq.js","/assets/use-object-layer-CQi4-KPv.js","/assets/use-overflow-edges-Xm6WHEKN.js","/assets/use-pinch-zoom-G7OAVcVa.js","/assets/use-presence-reporter-BsgkQc3r.js","/assets/use-presence-updater-C-jvQLKm.js","/assets/use-quick-switcher-DzCmUzsc.js","/assets/use-record-views-CgIW9sJr.js","/assets/use-ref-attachment-D1n4g1Lt.js","/assets/use-reveal-CjrBynHY.js","/assets/use-revision-history-DzgwMQCc.js","/assets/use-template-tab-Crt2IewR.js","/assets/use-thumbnail-auto-capture-C3aSL__d.js","/assets/use-view-analytics-CQT32nS3.js","/assets/use-wheel-zoom-Cjjzb8ID.js","/assets/use-workspace-chat-enabled-BJTQ2Mmy.js","/assets/use-workspace-members-CqQQ5kun.js","/assets/use-workspace-nav-items-37nkZ530.js","/assets/use-zoom-shortcuts-u_pQF2-Q.js","/assets/vendor-app-D52M2Xgk.js","/assets/vendor-jszip-ilH8IEKH.js","/assets/vendor-react-BjTZa6RI.js","/assets/vendor-ui-Dy7ZSVlq.js","/assets/vendor-ui-history-Dd4X9AF8.js","/assets/vendor-yorkie-BnXmoShf.js","/assets/vennDiagram-4TSXK5OY-B6GnIma4.js","/assets/views-trend-chart-oN7QU7Bt.js","/assets/wardleyDiagram-VM6X3IG4-Cg45JUOT.js","/assets/wb-button-DETTjpBW.js","/assets/webhook-copy-CGL49lx9.js","/assets/webhook-detail-page-BDnpYD7Q.js","/assets/webhooks-section-CRqMefU1.js","/assets/workspace-analytics-BjTef3V6.js","/assets/workspace-documents-XyQ3p1oK.js","/assets/workspace-home-g6Uqk7va.js","/assets/workspace-settings-CFq_hIQ_.js","/assets/workspace-templates-CHKhLQ58.js","/assets/xlsx-auto-filter-DuhIm8ui.js","/assets/xlsx-chart-colors-BuHvvphs.js","/assets/xlsx-drawing-parser-C-8rqPAy.js","/assets/xlsx-shape-serializer-DhTZ4OXT.js","/assets/xychartDiagram-S5SC5T6Z-BDvmHWDU.js","/assets/yorkie-array-remove-DFUzkrk1.js","/assets/yorkie-board-store-DrWFW9EZ.js","/assets/yorkie-doc-store-Du2-XtNz.js","/assets/yorkie-plain-D-ivfF1Q.js","/assets/yorkie-slides-store-4zyuznag.js","/assets/zoom-control-qKY7Kcoy.js","/assets/zoom-persistence-BADIZ27s.js","/assets/zoom-toast-S2VXApNI.js"]};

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
// The server addresses of a `VITE_SAME_ORIGIN` build (`same-origin/`). Its
// shell cannot start without this file, so it is kept beside the shell.
const CONFIG_KEY = MANIFEST.base + "config.js";

// Same-origin paths that are never the app: the VitePress site published
// under /docs, and backend routes on a deployment that serves the API from
// the frontend's own origin. Passed through, so a sign-in redirect or a
// cookie-setting response never runs through this worker's fetch.
const PASSTHROUGH_PREFIXES = [
  "docs/",
  "backend/",
  "auth/",
  "api/",
  "internal/",
].map((p) => MANIFEST.base + p);

function isPassthroughPath(pathname) {
  if (pathname === MANIFEST.base + "docs") return true;
  return PASSTHROUGH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * What to do with a request: "navigate" (network-first, cached shell when
 * offline), "config" (the same for `config.js`), "asset" (cache-first), or
 * null (do not touch it at all).
 */
function classify(request) {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return null;
  if (isPassthroughPath(url.pathname)) return null;
  if (request.mode === "navigate") return "navigate";
  if (url.pathname === CONFIG_KEY) return "config";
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
  if (html.includes(`"${CONFIG_KEY}"`)) await shell.add(CONFIG_KEY);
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

async function networkFirst(request, key) {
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
    const cached = await shell.match(key);
    // Nothing cached: nothing better than waiting for the network.
    return cached ?? (await network);
  } catch (error) {
    const cached = await shell.match(key);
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
  if (kind === "navigate") {
    event.respondWith(networkFirst(event.request, SHELL_KEY));
  } else if (kind === "config") {
    event.respondWith(networkFirst(event.request, CONFIG_KEY));
  } else if (kind === "asset") {
    event.respondWith(handleAsset(event.request));
  }
});
