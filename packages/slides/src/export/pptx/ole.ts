import type { Frame, ImageElement } from '../../model/element.js';
import type { EmbeddedObjectFile } from '../../model/embedded-object.js';
import { readTile } from '../../model/picture.js';
import { pxToEmuX, pxToEmuY } from './units.js';
import { attr } from './xml.js';

/**
 * The frame of an embedded object, with the picture that stands for it
 * (`pic`) inside; `rId` is its part.
 */
export function objectFrameXml(
  { id, data }: ImageElement,
  frame: Frame,
  pic: string,
  { progId }: EmbeddedObjectFile,
  rId: string,
): string {
  return (
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="0"${attr('name', id)}${attr('descr', data.alt)}/>` +
    `<p:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>` +
    `<p:xfrm><a:off x="${pxToEmuX(frame.x)}" y="${pxToEmuY(frame.y)}"/>` +
    `<a:ext cx="${pxToEmuX(frame.w)}" cy="${pxToEmuY(frame.h)}"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/presentationml/2006/ole">` +
    `<p:oleObj${attr('name', progId)} r:id="${rId}" imgW="${pxToEmuX(frame.w)}" imgH="${pxToEmuY(frame.h)}"${attr('progId', progId)}>` +
    // One name per element, or an animation would find this one.
    `<p:embed/>${pic.replace(/(<p:cNvPr id="0" name=")[^"]*/, '$1')}</p:oleObj></a:graphicData></a:graphic></p:graphicFrame>`
  );
}

/**
 * Whether an object's frame can show the picture, which is what people see and
 * so wins over the object: a frame has no turn, no tiles and nothing to play.
 */
export function canFrameObject({ frame, data }: ImageElement): boolean {
  return !frame.rotation && !frame.flipH && !frame.flipV && !readTile(data.tile) && !data.media;
}
