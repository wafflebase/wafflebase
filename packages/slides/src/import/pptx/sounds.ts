import { MEDIA_TYPES, readSound, soundText } from '../../model/media';
import { extensionOf, uploadMediaPart } from './media';
import type { UploadMedia } from './index';
import { resolveRelsTarget, type PptxRel } from './rels';
import type { ImportReport } from './report';
import type { PptxArchive } from './unzip';
import { attr, child, NS } from './xml';

interface PartContext {
  archive: PptxArchive;
  slidePartPath: string;
  rels: Map<string, PptxRel>;
  uploadMedia?: UploadMedia;
}

/**
 * On `<a:snd>`, `<p:snd>` and `<p:sndTgt>`: the sound as we store it. The
 * properties of runs are merged into copies, which an attribute goes along with.
 */
const SOUND_ATTR = 'wafflebase-sound';

/**
 * Store the sound effects named below `root`. Links, transitions and timing are
 * read without waiting for anything, and only the part knows what an `r:embed`
 * in it means. One that cannot be had is counted where it is read.
 */
export async function uploadSounds(root: Element, ctx: PartContext): Promise<void> {
  for (const el of Array.from(root.getElementsByTagName('*'))) {
    if (el.localName !== 'snd' && el.localName !== 'sndTgt') continue;
    // Never what the file itself has there.
    el.removeAttribute(SOUND_ATTR);
    if (!ctx.uploadMedia) continue;
    const rel = ctx.rels.get(el.getAttributeNS(NS.R, 'embed') || el.getAttribute('r:embed') || '');
    if (!rel || rel.external) continue;
    const path = resolveRelsTarget(ctx.slidePartPath, rel.target);
    const mime = MEDIA_TYPES.get(extensionOf(path));
    if (!mime?.startsWith('audio/')) continue;
    try {
      const src = await uploadMediaPart(ctx.archive, path, mime, ctx.uploadMedia);
      const sound = src && soundText({ src, name: attr(el, 'name') });
      if (sound && readSound(sound)) el.setAttribute(SOUND_ATTR, sound);
    } catch (err) {
      console.warn(`pptx import: sound upload failed for ${path}:`, err);
    }
  }
}

/** The stored sound of such an element; one that is lost is counted. */
export function soundOf(el: Element, report: ImportReport): string | undefined {
  const sound = el.getAttribute(SOUND_ATTR) ?? undefined;
  if (!readSound(sound)) {
    report.animationMediaDropped += 1;
    return undefined;
  }
  return sound;
}

/** What is heard with a link, which may be all that a click on it does. */
export function linkSound(hlink: Element | undefined, report: ImportReport): string | undefined {
  const snd = hlink && child(hlink, 'snd');
  if (snd) return soundOf(snd, report);
  return hlink && ['1', 'true'].includes(attr(hlink, 'endSnd') ?? '') ? 'stop' : undefined;
}
