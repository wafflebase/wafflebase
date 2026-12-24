import type { Master, PlaceholderStyle } from '../../model/master';
import { DEFAULT_MASTER } from '../../model/master';
import { clone } from '../../model/clone';
import type { ClrMap } from './color';
import { tagBulletPictures } from './bullet-picture';
import type { ImageParseContext } from './image';
import { collectPlaceholders, type MasterInheritance } from './inherit';
import { readBackground } from './background';
import type { FillStyles } from './style-matrix';
import { attr, child, descendant, parseXml } from './xml';

/**
 * OOXML `<p:clrMap>` attributes — translation table from logical
 * scheme tokens (`bg1` / `bg2` / `tx1` / `tx2` / `accent1..6` /
 * `hlink` / `folHlink`) to actual scheme slot names. Real-world decks
 * (including the Yorkie 캐즘 benchmark) emit non-identity mappings
 * — e.g. `bg2="dk2"` swaps `bg2` away from its default `lt2` slot.
 */
const CLR_MAP_KEYS = [
  'bg1', 'tx1', 'bg2', 'tx2',
  'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6',
  'hlink', 'folHlink',
] as const;

/**
 * The placeholder-style table an imported master starts from, in **physical**
 * points.
 *
 * Not `DEFAULT_MASTER.placeholderStyles`: an imported deck carries
 * `pxPerPt` and paints a stored point at the slide's own 2 px/pt, while the
 * default master's sizes are scaled for a native deck, which paints a point
 * at 96 DPI (two thirds of that). Cloning the default here would make a
 * placeholder the file leaves unsized 1.5x larger than PowerPoint draws it.
 * Body text is OOXML's own default run size (`sz` 1800, 18pt).
 */
const PPTX_PLACEHOLDER_STYLES: Record<string, PlaceholderStyle> = {
  title: { fontRole: 'heading', fontSize: 44, colorRole: 'text', align: 'left', lineHeight: 1.2 },
  body: { fontRole: 'body', fontSize: 18, colorRole: 'text', align: 'left', lineHeight: 1.5 },
  subtitle: { fontRole: 'body', fontSize: 24, colorRole: 'textSecondary', align: 'left', lineHeight: 1.4 },
  caption: { fontRole: 'body', fontSize: 14, colorRole: 'textSecondary', align: 'left', lineHeight: 1.4 },
  'big-number': { fontRole: 'heading', fontSize: 96, colorRole: 'text', align: 'center', lineHeight: 1.1 },
};

/**
 * The master an imported deck uses when the file has none: the default
 * master's background and identity, with the physical placeholder table.
 */
export function pptxFallbackMaster(): Master {
  return {
    ...clone(DEFAULT_MASTER),
    placeholderStyles: clone(PPTX_PLACEHOLDER_STYLES) as Master['placeholderStyles'],
  };
}

export interface ImportedMaster {
  master: Master;
  /** The `<p:sldMaster>` root, for its decoration shapes. */
  root?: Element;
  /** The master's `<p:bg>`, for slides that view it through another color map. */
  bg?: Element;
  /** Placeholders, color map and text styles its layouts and slides inherit. */
  inheritance: MasterInheritance;
}

/**
 * Parse a `<p:sldMaster>` part. Its background becomes the model's `Master`;
 * the rest is handed over as XML ({@link MasterInheritance}) because slides
 * resolve it property by property.
 */
export async function parseMaster(
  xml: string,
  id: string,
  themeId: string,
  imageCtx: ImageParseContext,
  fillStyles?: FillStyles,
): Promise<ImportedMaster> {
  const doc = parseXml(xml);
  const sldMaster = descendant(doc, 'sldMaster');
  if (sldMaster) tagBulletPictures(sldMaster, imageCtx);
  const cSld = sldMaster ? child(sldMaster, 'cSld') : undefined;
  const bg = cSld ? child(cSld, 'bg') : undefined;
  const clrMapEl = sldMaster ? child(sldMaster, 'clrMap') : undefined;
  const clrMap: ClrMap = clrMapEl ? parseClrMap(clrMapEl) : new Map();
  const txStyles = sldMaster ? child(sldMaster, 'txStyles') : undefined;

  const parsed = bg ? await readBackground(bg, clrMap, imageCtx, fillStyles) : undefined;
  const fill = parsed?.fill ?? clone(DEFAULT_MASTER.background).fill;

  // `clone()` deep-copies so the imported master can mutate its
  // background / placeholderStyles without leaking back into
  // `DEFAULT_MASTER` (which is read-only by intent — many decks share
  // it via module identity).
  return {
    master: {
      id,
      themeId,
      background: { fill, ...(parsed?.image ? { image: parsed.image } : {}) },
      placeholderStyles: clone(PPTX_PLACEHOLDER_STYLES) as Master['placeholderStyles'],
    },
    ...(sldMaster ? { root: sldMaster } : {}),
    ...(bg ? { bg } : {}),
    inheritance: {
      placeholders: sldMaster ? collectPlaceholders(sldMaster) : [],
      clrMap,
      titleStyle: txStyles && child(txStyles, 'titleStyle'),
      bodyStyle: txStyles && child(txStyles, 'bodyStyle'),
      otherStyle: txStyles && child(txStyles, 'otherStyle'),
    },
  };
}

/**
 * Default OOXML clrMap (the implicit mapping when `<p:clrMap>` is
 * omitted). Identity for accent / hlink slots; aliases bg1/tx1/bg2/tx2
 * to their default scheme slot names.
 */
const DEFAULT_CLR_MAP: Record<string, string> = {
  bg1: 'lt1',
  tx1: 'dk1',
  bg2: 'lt2',
  tx2: 'dk2',
  accent1: 'accent1',
  accent2: 'accent2',
  accent3: 'accent3',
  accent4: 'accent4',
  accent5: 'accent5',
  accent6: 'accent6',
  hlink: 'hlink',
  folHlink: 'folHlink',
};

/** Read a `<p:clrMap>` or `<a:overrideClrMapping>`. */
function parseClrMap(el: Element): ClrMap {
  const map: ClrMap = new Map();
  for (const key of CLR_MAP_KEYS) {
    const value = attr(el, key);
    // Skip identity (matches OOXML default) — keeps the map sparse and
    // makes test assertions clearer. Non-identity entries are what
    // matter at color-resolution time.
    if (value && value !== DEFAULT_CLR_MAP[key]) map.set(key, value);
  }
  return map;
}

/**
 * The color map a slide or layout sets for itself with
 * `<p:clrMapOvr><a:overrideClrMapping>`; `undefined` when it keeps the
 * inherited one.
 */
export function parseClrMapOverride(root: Element): ClrMap | undefined {
  const ovr = child(root, 'clrMapOvr');
  const mapping = ovr ? child(ovr, 'overrideClrMapping') : undefined;
  return mapping ? parseClrMap(mapping) : undefined;
}
