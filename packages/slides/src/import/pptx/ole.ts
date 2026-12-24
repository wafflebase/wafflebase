import type { Element as SlideElement, ImageElement } from '../../model/element';
import { generateId } from '../../model/element';
import { graphicFramePlaceholder } from './chart';
import { readAltText } from './effects';
import { parseXfrm } from './geometry';
import type { GroupTransform } from './group';
import { parsePic, pictureSrc } from './image';
import { parseRels, relsPathFor, resolveRelsTarget } from './rels';
import { imageContext, type SlideParseContext } from './shape';
import { attr, child, descendant, NS, parseXml } from './xml';

export const OLE_URI = 'http://schemas.openxmlformats.org/presentationml/2006/ole';

/**
 * Parse an embedded object (`<p:oleObj>`, an Excel sheet most often) as the
 * picture PowerPoint shows until it is opened. The object itself is dropped,
 * which the report says.
 */
export async function parseOleFrame(
  graphicFrame: Element,
  ctx: SlideParseContext,
  transform: GroupTransform,
): Promise<SlideElement[]> {
  const image = await preview(graphicFrame, ctx, transform);
  if (!image) {
    ctx.report.unsupportedCharts += 1;
    return [graphicFramePlaceholder(graphicFrame, ctx)];
  }
  ctx.report.objectsAsPictures += 1;
  const alt = readAltText(graphicFrame);
  if (alt) image.data.alt = alt;
  return [image];
}

async function preview(
  graphicFrame: Element,
  ctx: SlideParseContext,
  transform: GroupTransform,
): Promise<ImageElement | undefined> {
  const images = imageContext(ctx, transform);
  const frame = parseXfrm(child(graphicFrame, 'xfrm'), ctx.scale);
  // `<mc:Fallback>` has it for readers that do not know the VML of `<mc:Choice>`.
  const pic = descendant(graphicFrame, 'pic');
  if (pic) return parsePic(pic, images, frame);

  const path = await vmlPicture(graphicFrame, ctx);
  const src = path && (await pictureSrc(path, images, frame));
  return src ? { id: generateId(), type: 'image', frame, data: { src } } : undefined;
}

/** PowerPoint 2007 has the picture only in the slide's VML drawing, by shape id. */
async function vmlPicture(graphicFrame: Element, ctx: SlideParseContext): Promise<string | undefined> {
  const object = descendant(graphicFrame, 'oleObj');
  const spid = object && attr(object, 'spid');
  const rel = [...ctx.rels.values()].find((r) => r.type === 'vmlDrawing');
  if (!spid || !rel) return undefined;
  const part = resolveRelsTarget(ctx.slidePartPath, rel.target);
  try {
    const [xml, relsXml] = await Promise.all(
      [part, relsPathFor(part)].map((path) => ctx.archive.readText(path)),
    );
    if (!xml || !relsXml) return undefined;
    const shapes = Array.from(parseXml(xml).getElementsByTagName('*'));
    const shape = shapes.find((el) => attr(el, 'id') === spid || attr(el, 'o:spid') === spid);
    const data = shape && descendant(shape, 'imagedata');
    const id = data && (attr(data, 'o:relid') || attr(data, 'r:id') || data.getAttributeNS(NS.R, 'id'));
    const target = id ? parseRels(relsXml).get(id)?.target : undefined;
    return target && resolveRelsTarget(part, target);
  } catch {
    // VML need not be well-formed XML.
    return undefined;
  }
}
