import { MEDIA_TYPES, type SlideMedia } from '../../model/media';
import type { ImageParseContext } from './image';
import { extensionOf, uploadMediaPart } from './media';
import { resolveRelsTarget, type PptxRel } from './rels';
import { attr, child, children, descendant, NS } from './xml';

const KINDS = new Map<string, SlideMedia['kind']>([
  ['videoFile', 'video'],
  ['quickTimeFile', 'video'],
  ['audioFile', 'audio'],
  ['wavAudioFile', 'audio'],
]);

const msOf = (el: Element | undefined, name: string): number | undefined => {
  const v = Number((el && attr(el, name)) ?? NaN);
  return Number.isFinite(v) && v > 0 ? v : undefined;
};

/**
 * The video or sound a `<p:pic>` is the poster of. PowerPoint 2010+ embeds the
 * file through `<p14:media r:embed>`; `<a:videoFile r:link>` beside it names the
 * same part for older versions, or an outside address. One that is not in the
 * file is never fetched: the poster stays, and the report counts the medium.
 */
export async function parseSlideMedia(pic: Element, ctx: ImageParseContext): Promise<SlideMedia | undefined> {
  const nvPicPr = child(pic, 'nvPicPr');
  const nvPr = nvPicPr && child(nvPicPr, 'nvPr');
  const file = nvPr && children(nvPr).find((el) => KINDS.has(el.localName));
  const kind = file && KINDS.get(file.localName);
  if (!file || !kind) return undefined;
  const extension = child(nvPr, 'extLst') && descendant(child(nvPr, 'extLst')!, 'media');
  const relOf = (el: Element | undefined, name: string): PptxRel | undefined => {
    const id = el && (el.getAttributeNS(NS.R, name) || el.getAttribute(`r:${name}`));
    return id ? ctx.rels.get(id) : undefined;
  };
  const rel = [relOf(extension, 'embed'), relOf(file, 'embed'), relOf(file, 'link')].find((r) => r && !r.external);
  const path = rel && resolveRelsTarget(ctx.slidePartPath, rel.target);
  const mime = path && MEDIA_TYPES.get(extensionOf(path));
  let src: string | undefined;
  if (path && mime && ctx.uploadMedia) {
    try {
      src = await uploadMediaPart(ctx.archive, path, mime, ctx.uploadMedia);
    } catch (err) {
      console.warn(`pptx import: media upload failed for ${path}:`, err);
    }
  }
  if (!src) {
    ctx.report.animationMediaDropped += 1;
    return undefined;
  }
  const trim = extension && child(extension, 'trim');
  const fade = extension && child(extension, 'fade');
  const times = {
    trimStartMs: msOf(trim, 'st'),
    trimEndMs: msOf(trim, 'end'),
    fadeInMs: msOf(fade, 'in'),
    fadeOutMs: msOf(fade, 'out'),
  };
  return { kind, src, ...Object.fromEntries(Object.entries(times).filter(([, v]) => v !== undefined)) };
}
