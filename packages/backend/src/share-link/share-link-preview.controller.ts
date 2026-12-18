import {
  Controller,
  Get,
  GoneException,
  NotFoundException,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ShareLinkService } from './share-link.service';
import { FileService } from '../file/file.service';
import { frontendUrl } from '../oauth/oauth-config';
import {
  thumbnailBlobId,
  thumbnailContentType,
} from '../document/document-thumbnail';
import { shareCardBlobId } from '../document/document-share-card';
import {
  PREVIEW_PAGE_CSP,
  documentCard,
  genericCard,
  previewApiBase,
  renderPreviewPage,
  servesPreviewPage,
} from './share-link-preview';
import { shareLinkBase } from './share-host';
import { isShareToken } from './share-token';

type LiveLink = Awaited<ReturnType<ShareLinkService['findByToken']>>;

/**
 * Link-preview cards for share links (docs/design/share-link-previews.md).
 *
 * The frontend is a static SPA, so `/shared/:token` cannot carry per-document
 * Open Graph tags. The Share dialog hands out `GET /s/:token` instead: a
 * browser is redirected straight to `/shared/:token`; a crawler gets a tiny
 * page with the card. No JWT on either route, and both stay in the global
 * throttler bucket — the same limit as `GET /share-links/:token/resolve`, so
 * the card is never a cheaper token-validity oracle than that route.
 */
@Controller()
export class ShareLinkPreviewController {
  constructor(
    private readonly shareLinkService: ShareLinkService,
    private readonly fileService: FileService,
  ) {}

  @Get('s/:token')
  async preview(
    @Param('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const encoded = encodeURIComponent(token);
    const openUrl = `${frontendUrl()}/shared/${encoded}`;

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'User-Agent');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');

    // A browser never costs a lookup, and gets the same redirect whether the
    // token is live or not; the SPA says "Link unavailable" as it does today.
    if (!servesPreviewPage(req.get('user-agent'))) {
      res.redirect(302, openUrl);
      return;
    }

    // The card's own URL is the one the Share dialog handed out: the share
    // host's `/<token>` when configured and the token has the shape that host
    // serves, else this API's `/s/<token>`. With neither, it points at the
    // SPA link and uses the fallback picture: the image route needs an
    // absolute URL.
    const shareBase = isShareToken(token) ? shareLinkBase() : null;
    const apiBase = previewApiBase();
    const routeUrl = shareBase
      ? `${shareBase}/${encoded}`
      : apiBase
        ? `${apiBase}/s/${encoded}`
        : null;
    const url = routeUrl ?? openUrl;
    const fallbackImage = `${frontendUrl()}/og-image.png`;

    const link = await this.findLiveLink(token);
    const card = link
      ? documentCard({
          title: link.document.title,
          type: link.document.type,
          imageUrl: (() => {
            const image = routeUrl ? cardImage(link.document) : null;
            return image ? `${url}/image?v=${image.version}` : fallbackImage;
          })(),
          url,
          openUrl,
        })
      : genericCard({ imageUrl: fallbackImage, url, openUrl });

    res.setHeader('Content-Security-Policy', PREVIEW_PAGE_CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).type('html').send(renderPreviewPage(card));
  }

  /**
   * The card image while the link is live: the document's share card, or
   * its `lg` thumbnail for a document shared before it had a card; else a
   * redirect to the site's fallback image — never an error, so a card
   * a crawler cached before a revocation degrades to the generic picture
   * rather than to a broken one.
   */
  @Get('s/:token/image')
  async image(
    @Param('token') token: string,
    @Res() res: Response,
  ): Promise<void> {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');

    const link = await this.findLiveLink(token);
    const image = link ? cardImage(link.document) : null;
    if (image) {
      const { blobId, contentType } = image;
      const body = await this.fileService
        .getObject(blobId)
        .then((object) => object.body)
        .catch((err: unknown) => {
          // Replaced by a concurrent upload since the row was read.
          if (err instanceof NotFoundException) return null;
          throw err;
        });
      if (body) {
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.end(Buffer.from(body));
        return;
      }
    }

    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, `${frontendUrl()}/og-image.png`);
  }

  /**
   * The link, or null for the server's verdict that there is none (never
   * existed, revoked, document trashed: 404; expired: 410). Anything else —
   * a database outage — propagates, so a crawler does not cache a transient
   * failure as the generic card.
   */
  private async findLiveLink(token: string): Promise<LiveLink | null> {
    try {
      return await this.shareLinkService.findByToken(token);
    } catch (err) {
      if (err instanceof NotFoundException || err instanceof GoneException) {
        return null;
      }
      throw err;
    }
  }
}

/**
 * The type a stored card is served as, from the extension of the blob id the
 * upload minted after checking its magic bytes — PNG or JPEG, else null.
 */
function shareCardContentType(blobId: string): string | null {
  const type = thumbnailContentType(blobId);
  return type === 'image/png' || type === 'image/jpeg' ? type : null;
}

/**
 * What `/s/:token/image` serves for a live link: the share card, else the
 * `lg` thumbnail, so a document shared before cards existed keeps its
 * picture until a member opens the Share dialog and draws one. `version`
 * busts unfurler caches when either changes; the prefix keeps a card and a
 * thumbnail stamped in the same millisecond apart.
 */
function cardImage(
  doc: LiveLink['document'],
): { blobId: string; contentType: string; version: string } | null {
  const cardId = shareCardBlobId(doc);
  const cardType = cardId ? shareCardContentType(cardId) : null;
  if (cardId && cardType && doc.shareCardAt) {
    return {
      blobId: cardId,
      contentType: cardType,
      version: `c${doc.shareCardAt.getTime()}`,
    };
  }
  const thumbId = thumbnailBlobId(doc, 'lg');
  const thumbType = thumbId ? thumbnailContentType(thumbId) : null;
  if (thumbId && thumbType) {
    return {
      blobId: thumbId,
      contentType: thumbType,
      version: `t${doc.thumbnailAt?.getTime() ?? 0}`,
    };
  }
  return null;
}
