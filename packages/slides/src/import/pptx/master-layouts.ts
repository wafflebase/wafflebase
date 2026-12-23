import { clone } from '../../model/clone';
import type { Element as SlideElement } from '../../model/element';
import { importedLayoutId, scaleLayoutsToHeight } from '../../model/layout';
import type { Master } from '../../model/master';
import type { Layout } from '../../model/presentation';
import type { Theme } from '../../model/theme';
import type { ClrMap } from './color';
import { parseDecoration, type DecorationContext } from './decoration';
import type { EmuScale } from './geometry';
import type { ImageParseContext } from './image';
import type { UploadImage } from './index';
import type { RasterizeSvg } from './media';
import { parseLayout } from './layout';
import { parseClrMapOverride, parseMaster } from './master';
import { parseRels, resolveRelsTarget } from './rels';
import type { ImportReport } from './report';
import type { LayoutPathToInfo, MasterResolution } from './slide';
import type { PptxArchive } from './unzip';
import { attr, attrBool, child, descendant, parseXml } from './xml';

export interface LoadedMaster {
  master: Master;
  clrMap: ClrMap;
  /** The layouts this master owns. */
  layoutMap: LayoutPathToInfo;
}

interface LoadMasterOptions {
  archive: PptxArchive;
  masterPath: string;
  /** The master already chosen for the document; absent for the first one. */
  primaryMaster: Master | undefined;
  theme: Theme | undefined;
  lineStyleWidths: ReadonlyArray<number | undefined> | undefined;
  defaultTextStyle: Element | undefined;
  report: ImportReport;
  uploadImage: UploadImage | undefined;
  rasterizeSvg: RasterizeSvg | undefined;
  scale: EmuScale;
  logicalHeight: number;
  /** Receives each decorated layout the first time a slide uses it. */
  decoratedLayouts: Layout[];
}

/**
 * Load a slide master and the layouts it owns, with everything their slides
 * inherit. `undefined` when the part is missing.
 */
export async function loadMasterAndLayouts(
  opts: LoadMasterOptions,
): Promise<LoadedMaster | undefined> {
  const { archive, masterPath, report, uploadImage, scale } = opts;
  const masterXml = await archive.readText(masterPath);
  if (!masterXml) return undefined;

  // A part's own rels resolve its images. The master's also list the
  // slideLayouts it owns; slides resolve to one via their own rels file.
  const partContext = async (partPath: string): Promise<ImageParseContext> => {
    const relsXml = await archive.readText(relsSiblingFor(partPath));
    return {
      archive,
      slidePartPath: partPath,
      rels: relsXml ? parseRels(relsXml) : new Map(),
      uploadImage,
      rasterizeSvg: opts.rasterizeSvg,
      scale,
      report,
    };
  };

  const masterCtx = await partContext(masterPath);
  const { master, root, bg, inheritance } = await parseMaster(
    masterXml,
    `imported-${masterPath}`,
    opts.theme?.id ?? 'default-light',
    masterCtx,
  );
  const masterId = (opts.primaryMaster ?? master).id;
  const resolution: MasterResolution = {
    inheritance,
    background: master.background,
    ...(bg ? { bg: { el: bg, imageCtx: masterCtx } } : {}),
    primary: opts.primaryMaster === undefined,
  };
  const decoration = (
    part: Element,
    imageCtx: ImageParseContext,
    over: Partial<DecorationContext> = {},
  ): Promise<SlideElement[]> =>
    parseDecoration(part, {
      imageCtx,
      clrMap: inheritance.clrMap,
      inherit: { master: inheritance, defaultTextStyle: opts.defaultTextStyle },
      themeFonts: opts.theme?.fonts,
      themeColors: opts.theme?.colors,
      lineStyleWidths: opts.lineStyleWidths,
      ...over,
    });
  const masterDecoration = once(async () => (root ? decoration(root, masterCtx) : []));

  const layoutMap: LayoutPathToInfo = new Map();
  for (const rel of masterCtx.rels.values()) {
    if (rel.type !== 'slideLayout') continue;
    const layoutPath = resolveRelsTarget(masterPath, rel.target);
    const layoutXml = await archive.readText(layoutPath);
    if (!layoutXml) continue;
    const layoutCtx = await partContext(layoutPath);
    const layoutRoot = descendant(parseXml(layoutXml), 'sldLayout');
    const clrMapOvr = layoutRoot ? parseClrMapOverride(layoutRoot) : undefined;
    const clrMap = clrMapOvr ?? inheritance.clrMap;
    const imported = await parseLayout(layoutXml, layoutPath, report, {
      imageCtx: layoutCtx,
      clrMap,
      masterBackground: master.background,
    });
    const builtIn = imported.layout;

    const decorated = once(async (): Promise<Layout | undefined> => {
      if (!layoutRoot) return undefined;
      const staticElements = [
        ...(attrBool(layoutRoot, 'showMasterSp') !== false
          ? clone(await masterDecoration())
          : []),
        ...(await decoration(layoutRoot, layoutCtx, { clrMap })),
      ];
      if (staticElements.length === 0) return undefined;
      const cSld = child(layoutRoot, 'cSld');
      const layout: Layout = {
        ...clone(scaleLayoutsToHeight([builtIn], opts.logicalHeight)[0]),
        id: importedLayoutId(builtIn.id, layoutPath),
        masterId,
        name: (cSld && attr(cSld, 'name')) || builtIn.name,
        staticElements,
      };
      opts.decoratedLayouts.push(layout);
      return layout;
    });

    // Key the layout's background on its exact part path so the slide that
    // references it can bake the right background (the collapsed built-in id
    // is shared by several layouts and would be ambiguous).
    layoutMap.set(layoutPath, {
      builtInId: builtIn.id,
      placeholders: imported.placeholders,
      master: resolution,
      decorated,
      ...(clrMapOvr && { clrMap: clrMapOvr }),
      ...(imported.bg && { bg: { el: imported.bg, imageCtx: layoutCtx } }),
      ...(imported.background && { background: imported.background }),
    });
  }

  return { master, clrMap: inheritance.clrMap, layoutMap };
}

/** Run `fn` on the first call only; later calls share its promise. */
function once<T>(fn: () => Promise<T>): () => Promise<T> {
  let result: Promise<T> | undefined;
  return () => (result ??= fn());
}

/** `ppt/slideMasters/slideMaster1.xml` → `ppt/slideMasters/_rels/slideMaster1.xml.rels`. */
function relsSiblingFor(partPath: string): string {
  const slash = partPath.lastIndexOf('/');
  const dir = slash >= 0 ? partPath.slice(0, slash) : '';
  const file = slash >= 0 ? partPath.slice(slash + 1) : partPath;
  return (dir ? dir + '/' : '') + '_rels/' + file + '.rels';
}
