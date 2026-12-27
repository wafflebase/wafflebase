import { clone } from '../../model/clone';
import type { Element as SlideElement } from '../../model/element';
import { importedLayoutId, scaleLayoutsToHeight } from '../../model/layout';
import type { Master } from '../../model/master';
import { SLIDE_WIDTH, type Background, type Layout } from '../../model/presentation';
import { backgroundFill } from './background';
import { tagTextPictures } from './text-picture';
import type { ClrMap } from './color';
import { parseDecoration, type DecorationContext } from './decoration';
import type { ImageParseContext } from './image';
import { parseLayout } from './layout';
import { parseClrMapOverride, parseMaster } from './master';
import { resolveRelsTarget } from './rels';
import type { ImportReport } from './report';
import type { LayoutPathToInfo, MasterResolution } from './slide';
import type { ThemePart } from './theme';
import type { PptxArchive } from './unzip';
import { attr, attrBool, child, descendant, parseXml } from './xml';

export interface LoadedMaster {
  master: Master;
  clrMap: ClrMap;
  /** The layouts this master owns. */
  layoutMap: LayoutPathToInfo;
  /** The theme this master names. */
  theme?: ThemePart;
}

interface LoadMasterOptions {
  archive: PptxArchive;
  masterPath: string;
  /** Whether this is the document's own master, the first one. */
  primary: boolean;
  /** Load a theme part; `undefined` when it is missing. */
  loadTheme: (path: string) => Promise<ThemePart | undefined>;
  /** The presentation's theme, for a master that names none. */
  defaultTheme: ThemePart | undefined;
  defaultTextStyle: Element | undefined;
  report: ImportReport;
  /** The context that resolves the images of a part through its own rels. */
  partContext: (partPath: string) => Promise<ImageParseContext>;
  logicalHeight: number;
  /** See `SlideParseContext.ownExport`. */
  ownExport?: boolean;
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
  const { archive, masterPath, report, partContext } = opts;
  const masterXml = await archive.readText(masterPath);
  if (!masterXml) return undefined;

  // The master's rels also name its theme and list the slideLayouts it owns;
  // slides resolve to one via their own rels file.
  const masterCtx = await partContext(masterPath);
  const themeRel = [...masterCtx.rels.values()].find((r) => r.type === 'theme');
  const theme =
    (themeRel && (await opts.loadTheme(resolveRelsTarget(masterPath, themeRel.target)))) ??
    opts.defaultTheme;
  masterCtx.themeColors = theme?.theme.colors;
  const { master, root, bg, inheritance } = await parseMaster(
    masterXml,
    `imported-${masterPath}`,
    theme?.theme.id ?? 'default-light',
    masterCtx,
    theme?.fillStyles,
  );
  const decoration = (
    part: Element,
    imageCtx: ImageParseContext,
    background: Background,
    over: Partial<DecorationContext> = {},
  ): Promise<SlideElement[]> =>
    parseDecoration(part, {
      imageCtx,
      clrMap: inheritance.clrMap,
      inherit: { master: inheritance, defaultTextStyle: opts.defaultTextStyle },
      theme,
      ownExport: opts.ownExport,
      backgroundFill: (frame) =>
        clone(backgroundFill(background, frame, { w: SLIDE_WIDTH, h: opts.logicalHeight }, imageCtx)),
      ...over,
    });
  const decorateMaster = once(async () => {
    const shapes = root ? await decoration(root, masterCtx, master.background) : [];
    if (shapes.length > 0) master.staticElements = shapes;
  });
  const resolution: MasterResolution = {
    id: master.id,
    primary: opts.primary,
    theme,
    decorate: decorateMaster,
    inheritance,
    background: master.background,
    ...(bg ? { bg: { el: bg, imageCtx: masterCtx } } : {}),
  };
  // The deck's master takes every slide added later; another one only matters
  // once a slide uses it.
  if (opts.primary) await decorateMaster();

  const layoutMap: LayoutPathToInfo = new Map();
  for (const rel of masterCtx.rels.values()) {
    if (rel.type !== 'slideLayout') continue;
    const layoutPath = resolveRelsTarget(masterPath, rel.target);
    const layoutXml = await archive.readText(layoutPath);
    if (!layoutXml) continue;
    const layoutCtx = await partContext(layoutPath);
    layoutCtx.themeColors = theme?.theme.colors;
    const layoutRoot = descendant(parseXml(layoutXml), 'sldLayout');
    if (layoutRoot) tagTextPictures(layoutRoot, layoutCtx);
    const clrMapOvr = layoutRoot ? parseClrMapOverride(layoutRoot) : undefined;
    const clrMap = clrMapOvr ?? inheritance.clrMap;
    const imported = await parseLayout(layoutXml, layoutPath, report, {
      imageCtx: layoutCtx,
      clrMap,
      masterBackground: master.background,
      fillStyles: theme?.fillStyles,
    });
    const builtIn = imported.layout;

    const decorated = once(async (): Promise<Layout | undefined> => {
      if (!layoutRoot) return undefined;
      const staticElements = await decoration(
        layoutRoot, layoutCtx, imported.background ?? master.background, { clrMap },
      );
      const hides = attrBool(layoutRoot, 'showMasterSp') === false && !!master.staticElements;
      if (staticElements.length === 0 && !hides) return undefined;
      const cSld = child(layoutRoot, 'cSld');
      const layout: Layout = {
        ...clone(scaleLayoutsToHeight([builtIn], opts.logicalHeight)[0]),
        id: importedLayoutId(builtIn.id, layoutPath),
        masterId: master.id,
        name: (cSld && attr(cSld, 'name')) || builtIn.name,
        staticElements,
        ...(hides && { hideMasterShapes: true as const }),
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

  return { master, clrMap: inheritance.clrMap, layoutMap, theme };
}

/** Run `fn` on the first call only; later calls share its promise. */
function once<T>(fn: () => Promise<T>): () => Promise<T> {
  let result: Promise<T> | undefined;
  return () => (result ??= fn());
}
