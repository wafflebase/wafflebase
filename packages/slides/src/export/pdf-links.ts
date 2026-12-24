import type { PDFDocument, PDFPage } from 'pdf-lib';
import { linkedSlideIndex } from '../model/links';
import type { Slide } from '../model/presentation';
import type { LinkArea } from '../view/canvas/link-recorder';

/**
 * Put a link annotation over every area of `areas[i]` on `pages[i]`. A link to
 * a slide goes to its page. Called once all pages exist.
 */
export function addPdfLinks(
  { PDFName, PDFString }: Pick<typeof import('pdf-lib'), 'PDFName' | 'PDFString'>,
  pdf: PDFDocument,
  pages: readonly PDFPage[],
  slides: readonly Slide[],
  areas: ReadonlyArray<readonly LinkArea[]>,
  /** Points per slide unit. */
  scale: number,
): void {
  pages.forEach((page, i) => {
    for (const { target, quad } of areas[i]) {
      if (!target) continue;
      let action: Record<string, unknown>;
      if (target.kind === 'url') {
        const uri = absoluteUri(target.url);
        if (!uri) continue;
        // `URL` has percent-encoded all but these.
        action = { S: 'URI', URI: PDFString.of(uri.replace(/[\\()]/g, '\\$&')) };
      } else {
        const to = pages[linkedSlideIndex(target, slides, i)];
        if (!to) continue;
        action = { S: 'GoTo', D: [to.ref, PDFName.of('Fit')] };
      }
      const xs = quad.map((p) => p.x * scale);
      const ys = quad.map((p) => page.getHeight() - p.y * scale);
      const annotation = pdf.context.obj({
        Type: 'Annot',
        Subtype: 'Link',
        Rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
        Border: [0, 0, 0],
        A: action as never,
      });
      page.node.addAnnot(pdf.context.register(annotation));
    }
  });
}

/** A link relative to the app means nothing in a file. */
function absoluteUri(url: string): string | undefined {
  try {
    return new URL(url).href;
  } catch {
    return undefined;
  }
}
