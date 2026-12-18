/**
 * Share cards (docs/design/share-link-previews.md § Share cards): the
 * 1200×630 picture a link-preview crawler shows for a document's share link.
 *
 * Two layouts, one family with the site's own `og-image.png`:
 *
 * - **A** (the document has a thumbnail): logo, type chip and title on the
 *   left; the `lg` thumbnail in a window frame bleeding off the right edge.
 * - **D** (no thumbnail): logo, "SHARED <TYPE>", title and a one-line
 *   invitation on the left; the type's icon on a tinted panel on the right.
 *
 * The backend has no renderer: the browser draws the card and the backend
 * stores the bytes, like thumbnails (docs/design/document-thumbnails.md).
 *
 * The layout helpers ({@link breakLines}, {@link fitTitle}, ...) take a
 * `measure` function instead of a canvas, so they are unit-tested without one.
 */
import { brandFontsReady } from "@/lib/brand-fonts";
import type { DocumentType } from "@/types/documents";

export const SHARE_CARD_WIDTH = 1200;
export const SHARE_CARD_HEIGHT = 630;
/** The backend's upload limit. */
export const SHARE_CARD_MAX_BYTES = 400 * 1024;

/**
 * Bumped when the drawing changes, so every stored card's key goes stale and
 * the next Share dialog redraws it in the new design.
 */
export const SHARE_CARD_LAYOUT_VERSION = 1;

/** JPEG qualities tried in turn until the card fits its byte limit. */
const JPEG_QUALITIES = [0.9, 0.82, 0.72, 0.6, 0.45];

/** How long the brand faces may take before the card draws in fallbacks. */
const FONT_TIMEOUT_MS = 5000;

const INK = "#1C1B19";
const SUB = "#5F5B55";
const PAPER = "#FAF9F6";
const MARK = "#B8651A";
const RULE = "#E7E3DB";

const TITLE_FAMILY =
  'Inter, system-ui, "Apple SD Gothic Neo", "Noto Sans KR", "Noto Sans CJK KR", "Malgun Gothic", "PingFang SC", "Hiragino Sans", "Microsoft YaHei", sans-serif';
const BODY_FAMILY = "Inter, system-ui, sans-serif";
const MONO_FAMILY = '"JetBrains Mono", ui-monospace, Menlo, monospace';
const WORDMARK_FAMILY = "Fraunces, Georgia, serif";

/**
 * Per-type label, colors and icon. Icons are 24-unit stroke paths: the same
 * glyphs the documents list uses (`document-type-meta.tsx`, lucide / tabler),
 * except sheet and note, which keep the approved mock's drawings.
 */
export const SHARE_CARD_TYPES: Record<
  DocumentType,
  { label: string; fg: string; bg: string; icon: readonly string[] }
> = {
  sheet: {
    label: "SPREADSHEET",
    fg: "#1F6B3A",
    bg: "#E3F1E6",
    icon: [
      "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",
      "M3 9h18M3 15h18M9 3v18M15 3v18",
    ],
  },
  doc: {
    label: "DOCUMENT",
    fg: "#2456A6",
    bg: "#E3ECF8",
    icon: [
      "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z",
      "M14 2v4a2 2 0 0 0 2 2h4",
      "M10 9H8M16 13H8M16 17H8",
    ],
  },
  slides: {
    label: "PRESENTATION",
    fg: "#A3520F",
    bg: "#FBEBDB",
    icon: [
      "M2 3h20",
      "M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3",
      "m7 21 5-5 5 5",
    ],
  },
  note: {
    label: "NOTE",
    fg: "#7A4FB0",
    bg: "#EFE7F8",
    icon: ["M5 3h10l4 4v14H5z", "M15 3v4h4", "M8.5 11h7M8.5 14.5h7M8.5 18h4"],
  },
  board: {
    label: "BOARD",
    fg: "#6B6212",
    bg: "#F2EED3",
    icon: ["M22 6H2M22 18H2M6 2v20M18 2v20"],
  },
  form: {
    label: "FORM",
    fg: "#1D6A8F",
    bg: "#E2F0F7",
    icon: [
      "M9 2h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z",
      "M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2",
      "M12 11h4M12 16h4M8 11h.01M8 16h.01",
    ],
  },
  pdf: {
    label: "PDF",
    fg: "#B03A3E",
    bg: "#F8E4E3",
    icon: [
      "M14 3v4a1 1 0 0 0 1 1h4",
      "M5 12v-7a2 2 0 0 1 2 -2h7l5 5v4",
      "M5 18h1.5a1.5 1.5 0 0 0 0 -3h-1.5v6",
      "M17 18h2M20 15h-3v6",
      "M11 15v6h1a2 2 0 0 0 2 -2v-2a2 2 0 0 0 -2 -2h-1z",
    ],
  },
  image: {
    label: "IMAGE",
    fg: "#A63A6E",
    bg: "#F7E4EE",
    icon: [
      "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",
      "M7 9a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
      "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21",
    ],
  },
  file: {
    label: "FILE",
    fg: "#55524C",
    bg: "#ECEAE5",
    icon: [
      "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z",
      "M14 2v4a2 2 0 0 0 2 2h4",
    ],
  },
};

/** `SHARE_CARD_TYPES` for a type string off the wire; unknown → file. */
export function shareCardType(type: string) {
  return Object.prototype.hasOwnProperty.call(SHARE_CARD_TYPES, type)
    ? SHARE_CARD_TYPES[type as DocumentType]
    : SHARE_CARD_TYPES.file;
}

// ---------------------------------------------------------------------------
// Key
// ---------------------------------------------------------------------------

/** The title as the card draws it: whitespace runs collapsed, trimmed. */
export function normalizeTitle(title: string): string {
  return title.replace(/\s+/g, " ").trim() || "Untitled";
}

/**
 * A short stable key for what the card shows (≤ 64 chars). The client sends
 * it with the upload and redraws only when the document's stored key differs.
 *
 * cyrb53, a 53-bit non-cryptographic string hash, rather than SHA-256 via
 * `crypto.subtle`: subtle is missing on insecure origins (a self-hosted
 * install on plain http over a LAN address) and is async. The key only
 * detects change; a collision would cost one skipped redraw, nothing more.
 */
export function shareCardKey(
  title: string,
  type: string,
  thumbnailVersion: string | null | undefined,
): string {
  const input = [
    SHARE_CARD_LAYOUT_VERSION,
    type,
    thumbnailVersion ?? "",
    normalizeTitle(title),
  ].join("\n");
  return `v${SHARE_CARD_LAYOUT_VERSION}-${cyrb53(input).toString(16).padStart(14, "0")}`;
}

function cyrb53(text: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

// ---------------------------------------------------------------------------
// Layout helpers (pure)
// ---------------------------------------------------------------------------

export type Measure = (text: string) => number;

/**
 * Scripts written without spaces between words, so a line may break between
 * any two of their characters: Han, Hiragana, Katakana, Bopomofo and CJK
 * punctuation / fullwidth forms. Hangul is not among them: Korean puts spaces
 * between words, so it wraps at those like Latin (CSS `word-break: keep-all`)
 * and splits inside a word only when the word alone overflows a line.
 */
const CJK =
  "\\u2E80-\\u2FDF\\u3000-\\u303F\\u3040-\\u30FF\\u3100-\\u312F\\u31A0-\\u31FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFFEF";
/**
 * Punctuation, small kana and the long-vowel mark, which must not start a
 * line; each sticks to the token before.
 */
const CLOSING =
  "、。，．,.!?！？:;：；)）」』】〉》”’%ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶー";
/** Punctuation that must not end a line; it sticks to the token after. */
const OPENING_RE = /^[(（「『【〈《“‘]+$/u;
const TOKEN_RE = new RegExp(
  `\\s+|[${CJK}][${CLOSING}]*|[^\\s${CJK}]+`,
  "gu",
);

/**
 * Words (Latin, Hangul, ...), single Han/Kana characters (with any closing
 * punctuation after them, and opening punctuation before) and runs of spaces.
 */
export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  let opening = "";
  for (const token of text.match(TOKEN_RE) ?? []) {
    if (OPENING_RE.test(token)) {
      opening += token;
    } else if (opening && !/^\s/.test(token)) {
      tokens.push(opening + token);
      opening = "";
    } else {
      if (opening) tokens.push(opening);
      opening = "";
      tokens.push(token);
    }
  }
  if (opening) tokens.push(opening);
  return tokens;
}

/**
 * Greedy line breaking of `text` into lines no wider than `maxWidth`: between
 * words for Latin and Hangul, between characters for Han and Kana, and
 * inside a word only when the word alone is wider than a line. Spaces at a
 * break are dropped.
 */
export function breakLines(
  text: string,
  maxWidth: number,
  measure: Measure,
): string[] {
  const lines: string[] = [];
  let line = "";
  const push = () => {
    const trimmed = line.trimEnd();
    if (trimmed) lines.push(trimmed);
    line = "";
  };
  for (const token of tokenize(text)) {
    if (/^\s+$/.test(token)) {
      if (line) line += " ";
      continue;
    }
    if (measure(line + token) <= maxWidth) {
      line += token;
      continue;
    }
    if (line.trim()) push();
    if (measure(token) <= maxWidth) {
      line = token;
      continue;
    }
    // A word wider than a line on its own: break it between characters.
    for (const ch of Array.from(token)) {
      if (line && measure(line + ch) > maxWidth) push();
      line += ch;
    }
  }
  push();
  return lines;
}

/**
 * `line` cut short with an ellipsis so it fits `maxWidth`. Trailing spaces
 * before the ellipsis are dropped.
 */
export function ellipsize(
  line: string,
  maxWidth: number,
  measure: Measure,
): string {
  const chars = Array.from(line.trimEnd());
  while (chars.length > 0 && measure(chars.join("") + "…") > maxWidth) {
    chars.pop();
  }
  return chars.join("").trimEnd() + "…";
}

/**
 * The first of `sizes` (largest first) at which `title` breaks into at most
 * `maxLines` lines. When none does, the smallest size with its last line
 * ellipsized.
 */
export function fitTitle(
  title: string,
  sizes: readonly number[],
  maxLines: number,
  maxWidth: number,
  measureAt: (size: number) => Measure,
): { size: number; lines: string[]; truncated: boolean } {
  let size = sizes[sizes.length - 1];
  let lines: string[] = [];
  for (const candidate of sizes) {
    size = candidate;
    lines = breakLines(title, maxWidth, measureAt(candidate));
    if (lines.length <= maxLines) return { size, lines, truncated: false };
  }
  const measure = measureAt(size);
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = ellipsize(kept[maxLines - 1], maxWidth, measure);
  return { size, lines: kept, truncated: true };
}

/**
 * The alphabetic baseline of text centred in a CSS line box: the half-leading
 * above, then the font's ascent.
 */
export function baselineIn(
  lineTop: number,
  lineHeight: number,
  ascent: number,
  descent: number,
): number {
  return lineTop + (lineHeight - (ascent + descent)) / 2 + ascent;
}

/**
 * Top of the middle item of a `justify-content: space-between` column of
 * three: the free space splits evenly between the two gaps.
 */
export function spaceBetweenMiddleTop(
  top: number,
  height: number,
  headHeight: number,
  middleHeight: number,
  footHeight: number,
): number {
  const gap = Math.max(0, (height - headHeight - middleHeight - footHeight) / 2);
  return top + headHeight + gap;
}

/**
 * Where `object-fit: cover` puts an image in a box, anchored top-left: scaled
 * to cover the box, overflow cropped from the right and bottom.
 */
export function coverTopLeft(
  imageWidth: number,
  imageHeight: number,
  boxWidth: number,
  boxHeight: number,
): { width: number; height: number } {
  const scale = Math.max(boxWidth / imageWidth, boxHeight / imageHeight);
  return { width: imageWidth * scale, height: imageHeight * scale };
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

export type ShareCardInput = {
  title: string;
  type: string;
  thumbnail?: CanvasImageSource & { width: number; height: number };
  /** The host printed on layout D; defaults to this page's host. */
  host?: string;
};

type Ctx = CanvasRenderingContext2D;

/**
 * Whether this environment can draw a card: a DOM with a working 2D canvas,
 * `createImageBitmap` for the thumbnail and the Font Loading API. jsdom and
 * old WebViews answer false.
 */
export function canRenderShareCard(): boolean {
  try {
    if (typeof document === "undefined") return false;
    if (typeof createImageBitmap !== "function") return false;
    if (!document.fonts) return false;
    const canvas = document.createElement("canvas");
    return typeof canvas.toBlob === "function" && !!canvas.getContext("2d");
  } catch {
    return false;
  }
}

/**
 * Connects the brand faces and loads the ones the card uses, with the glyph
 * subsets its text needs (Google Fonts splits a family by unicode range).
 * Bounded and never rejects: a face that does not arrive draws in the
 * fallback, which beats no card.
 */
async function loadCardFonts(texts: {
  title: string;
  footer: string;
  label: string;
}): Promise<void> {
  const loads = async () => {
    await brandFontsReady(document, FONT_TIMEOUT_MS);
    await Promise.all(
      [
        ["600 36px Fraunces", "Wafflebase"],
        ["700 68px Inter", texts.title],
        ["400 22px Inter", texts.footer],
        ["500 18px \"JetBrains Mono\"", texts.label],
        ["400 18px \"JetBrains Mono\"", texts.footer],
      ].map(([font, text]) => document.fonts.load(font, text).catch(() => [])),
    );
  };
  await Promise.race([
    loads(),
    new Promise((resolve) => setTimeout(resolve, FONT_TIMEOUT_MS)),
  ]);
}

/** Draw the share card and encode it as a JPEG within {@link SHARE_CARD_MAX_BYTES}. */
export async function renderShareCard(input: ShareCardInput): Promise<Blob> {
  const title = normalizeTitle(input.title);
  const style = shareCardType(input.type);
  const host = input.host ?? window.location.host;
  const hasThumbnail =
    !!input.thumbnail && input.thumbnail.width > 0 && input.thumbnail.height > 0;

  await loadCardFonts({
    title,
    footer: hasThumbnail ? FOOTER_A : `${INVITATION_D} ${host}`,
    label: `SHARED ${style.label}`,
  });

  const canvas = document.createElement("canvas");
  canvas.width = SHARE_CARD_WIDTH;
  canvas.height = SHARE_CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  drawPaper(ctx);
  if (hasThumbnail) {
    drawLayoutA(ctx, title, style, input.thumbnail!);
  } else {
    drawLayoutD(ctx, title, style, host);
  }
  return encode(canvas);
}

const FOOTER_A = "Shared on Wafflebase · Open without signing in";
const INVITATION_D = "Open it in your browser, no account needed.";

type TypeStyle = (typeof SHARE_CARD_TYPES)[DocumentType];

function setFont(ctx: Ctx, font: string, letterSpacing = 0): void {
  ctx.font = font;
  // Chrome / Firefox / Safari 18+; older engines draw without the tracking
  // and measure without it too, so layout stays consistent.
  if ("letterSpacing" in ctx) {
    (ctx as Ctx & { letterSpacing: string }).letterSpacing = `${letterSpacing}px`;
  }
}

/** Ascent and descent of the current font, falling back to `fallback` em ratios. */
function fontMetrics(
  ctx: Ctx,
  size: number,
  fallback: [number, number],
): { ascent: number; descent: number } {
  const m = ctx.measureText("Hg");
  const ascent = m.fontBoundingBoxAscent;
  const descent = m.fontBoundingBoxDescent;
  if (ascent > 0 && descent > 0) return { ascent, descent };
  return { ascent: fallback[0] * size, descent: fallback[1] * size };
}

const measureWith =
  (ctx: Ctx): Measure =>
  (text) =>
    ctx.measureText(text).width;

/** Cream paper with faint ruled lines every 24px, from the bottom up. */
function drawPaper(ctx: Ctx): void {
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT);
  ctx.fillStyle = "rgba(184,101,26,0.07)";
  for (let y = SHARE_CARD_HEIGHT - 1; y >= 0; y -= 24) {
    ctx.fillRect(0, y, SHARE_CARD_WIDTH, 1);
  }
}

function roundRectPath(
  ctx: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  r: { tl: number; tr: number; br: number; bl: number } | number,
): void {
  const { tl, tr, br, bl } =
    typeof r === "number" ? { tl: r, tr: r, br: r, bl: r } : r;
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

/**
 * A CSS `box-shadow` for a rounded box. Canvas has no spread, so a negative
 * spread shrinks the shadow's shape; the shape is drawn off-canvas and only
 * its offset shadow lands, so nothing but the shadow is painted.
 */
function boxShadow(
  ctx: Ctx,
  box: { x: number; y: number; w: number; h: number },
  radius: Parameters<typeof roundRectPath>[5],
  shadow: { y: number; blur: number; spread: number; color: string },
): void {
  const far = 4 * SHARE_CARD_WIDTH;
  ctx.save();
  ctx.shadowColor = shadow.color;
  ctx.shadowBlur = shadow.blur;
  ctx.shadowOffsetX = far;
  ctx.shadowOffsetY = shadow.y;
  ctx.fillStyle = "#000";
  const s = shadow.spread;
  roundRectPath(ctx, box.x - s - far, box.y - s, box.w + 2 * s, box.h + 2 * s, radius);
  ctx.fill();
  ctx.restore();
}

/** The "Facet" mark (public/icon.svg): nine rounded squares turned 45°. */
function drawLogo(ctx: Ctx, x: number, y: number, size: number): void {
  const cells: Array<[number, number]> = [
    [13.2, 3.3], [8.25, 8.25], [3.3, 13.2],
    [18.15, 8.25], [13.2, 13.2], [8.25, 18.15],
    [23.1, 13.2], [18.15, 18.15], [13.2, 23.1],
  ];
  const k = size / 32;
  ctx.save();
  ctx.fillStyle = MARK;
  for (const [cx, cy] of cells) {
    ctx.save();
    ctx.translate(x + (cx + 2.8) * k, y + (cy + 2.8) * k);
    ctx.rotate(Math.PI / 4);
    roundRectPath(ctx, -2.8 * k, -2.8 * k, 5.6 * k, 5.6 * k, k);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

/** Logo plus the Fraunces wordmark, vertically centred on the mark. */
function drawBrand(
  ctx: Ctx,
  x: number,
  y: number,
  markSize: number,
  fontSize: number,
): void {
  drawLogo(ctx, x, y, markSize);
  setFont(ctx, `600 ${fontSize}px ${WORDMARK_FAMILY}`, -0.5);
  const { ascent, descent } = fontMetrics(ctx, fontSize, [0.98, 0.26]);
  ctx.fillStyle = INK;
  ctx.textBaseline = "alphabetic";
  const center = y + markSize / 2;
  ctx.fillText("Wafflebase", x + markSize + 14, center - (ascent + descent) / 2 + ascent);
}

function drawIcon(
  ctx: Ctx,
  paths: readonly string[],
  x: number,
  y: number,
  size: number,
  strokeWidth: number,
  color: string,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const d of paths) ctx.stroke(new Path2D(d));
  ctx.restore();
}

/** Draw `lines` top-down from `top`, one CSS line box of `lineHeight` each. */
function drawLines(
  ctx: Ctx,
  lines: string[],
  x: number,
  top: number,
  lineHeight: number,
  size: number,
): void {
  const { ascent, descent } = fontMetrics(ctx, size, [0.97, 0.24]);
  ctx.textBaseline = "alphabetic";
  lines.forEach((line, i) => {
    ctx.fillText(line, x, baselineIn(top + i * lineHeight, lineHeight, ascent, descent));
  });
}

/** The largest size ≤ `size` (down to `min`) at which `text` fits `maxWidth`. */
function fitOneLine(
  ctx: Ctx,
  text: string,
  font: (size: number) => string,
  size: number,
  min: number,
  maxWidth: number,
  letterSpacing = 0,
): number {
  for (let s = size; s > min; s -= 1) {
    setFont(ctx, font(s), letterSpacing);
    if (ctx.measureText(text).width <= maxWidth) return s;
  }
  setFont(ctx, font(min), letterSpacing);
  return min;
}

const TITLE_SIZES_A = [68, 62, 56, 52, 48] as const;
const TITLE_SIZES_D = [76, 68, 62, 56, 52, 48] as const;
const TITLE_MAX_LINES = 3;

function titleFont(size: number): string {
  return `700 ${size}px ${TITLE_FAMILY}`;
}

/** Tracking scales with the size, as the mocks' -1.5px at 68 / -2px at 76. */
function titleTracking(size: number): number {
  return -Math.round((size / 34) * 0.75 * 10) / 10;
}

function fitCardTitle(
  ctx: Ctx,
  title: string,
  sizes: readonly number[],
  maxWidth: number,
) {
  return fitTitle(title, sizes, TITLE_MAX_LINES, maxWidth, (size) => {
    setFont(ctx, titleFont(size), titleTracking(size));
    return measureWith(ctx);
  });
}

/** Layout A: text left, the thumbnail in a window frame on the right. */
function drawLayoutA(
  ctx: Ctx,
  title: string,
  style: TypeStyle,
  thumbnail: CanvasImageSource & { width: number; height: number },
): void {
  const left = 88;
  const columnWidth = 520;
  const top = 72;
  const height = SHARE_CARD_HEIGHT - 2 * top;

  // Footer first: its size is fixed unless a long host forces it down.
  const footSize = fitOneLine(
    ctx,
    FOOTER_A,
    (s) => `400 ${s}px ${BODY_FAMILY}`,
    22,
    16,
    columnWidth,
  );
  const footHeight = Math.round(footSize * 1.21);

  const fit = fitCardTitle(ctx, title, TITLE_SIZES_A, columnWidth);
  const lineHeight = Math.round(fit.size * 1.18);
  const chipHeight = 38;
  const middleHeight = chipHeight + 22 + fit.lines.length * lineHeight;
  const headHeight = 44;
  const middleTop = spaceBetweenMiddleTop(top, height, headHeight, middleHeight, footHeight);

  drawBrand(ctx, left, top, 44, 36);

  // Type chip: icon + mono label in a pill.
  setFont(ctx, `500 18px ${MONO_FAMILY}`, 1.5);
  const labelWidth = ctx.measureText(style.label).width;
  const chipWidth = 12 + 22 + 10 + labelWidth + 16;
  ctx.fillStyle = style.bg;
  roundRectPath(ctx, left, middleTop, chipWidth, chipHeight, chipHeight / 2);
  ctx.fill();
  drawIcon(ctx, style.icon, left + 12, middleTop + 8, 22, 2, style.fg);
  const mono = fontMetrics(ctx, 18, [1.02, 0.3]);
  ctx.fillStyle = style.fg;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(
    style.label,
    left + 12 + 22 + 10,
    baselineIn(middleTop, chipHeight, mono.ascent, mono.descent),
  );

  // Title.
  setFont(ctx, titleFont(fit.size), titleTracking(fit.size));
  ctx.fillStyle = INK;
  drawLines(ctx, fit.lines, left, middleTop + chipHeight + 22, lineHeight, fit.size);

  // Footer.
  setFont(ctx, `400 ${footSize}px ${BODY_FAMILY}`);
  ctx.fillStyle = SUB;
  drawLines(ctx, [FOOTER_A], left, top + height - footHeight, footHeight, footSize);

  // Window frame bleeding off the right edge.
  const frame = { x: left + columnWidth + 64, y: 80, w: 640, h: 470 };
  const radius = { tl: 18, tr: 0, br: 0, bl: 18 };
  boxShadow(ctx, frame, radius, {
    y: 24,
    blur: 60,
    spread: -20,
    color: "rgba(60,40,10,0.28)",
  });
  ctx.save();
  roundRectPath(ctx, frame.x, frame.y, frame.w, frame.h, radius);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.clip();

  // Title bar with three dots.
  const inner = { x: frame.x + 1, y: frame.y + 1 };
  const barHeight = 44;
  ctx.fillStyle = "#F4F2EE";
  ctx.fillRect(inner.x, inner.y, frame.w, barHeight);
  ctx.fillStyle = RULE;
  ctx.fillRect(inner.x, inner.y + barHeight, frame.w, 1);
  ctx.fillStyle = "#E2DED6";
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(inner.x + 18 + 6 + i * 20, inner.y + barHeight / 2, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  // The thumbnail, covering the frame's body from its top-left corner.
  const body = {
    x: inner.x,
    y: inner.y + barHeight + 1,
    w: frame.w - 1,
    h: frame.y + frame.h - 1 - (inner.y + barHeight + 1),
  };
  ctx.save();
  ctx.beginPath();
  ctx.rect(body.x, body.y, body.w, body.h);
  ctx.clip();
  const size = coverTopLeft(thumbnail.width, thumbnail.height, body.w, body.h);
  ctx.drawImage(thumbnail, body.x, body.y, size.width, size.height);
  ctx.restore();
  ctx.restore();

  // Frame border on top, so the thumbnail never covers it.
  ctx.strokeStyle = RULE;
  ctx.lineWidth = 1;
  roundRectPath(ctx, frame.x + 0.5, frame.y + 0.5, frame.w, frame.h - 1, {
    tl: 17.5,
    tr: 0,
    br: 0,
    bl: 17.5,
  });
  ctx.stroke();
}

/** Layout D: text left, the type's icon on a tinted dotted panel on the right. */
function drawLayoutD(ctx: Ctx, title: string, style: TypeStyle, host: string): void {
  const panelWidth = 420;
  const panelX = SHARE_CARD_WIDTH - panelWidth;

  // Notebook margin rule.
  ctx.save();
  ctx.strokeStyle = "rgba(194,72,76,0.25)";
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(64.5, 0);
  ctx.lineTo(64.5, SHARE_CARD_HEIGHT);
  ctx.stroke();
  ctx.restore();

  const left = 96;
  const columnWidth = panelX - left - 40;
  const top = 72;
  const height = SHARE_CARD_HEIGHT - 2 * top;

  const footSize = fitOneLine(
    ctx,
    host,
    (s) => `400 ${s}px ${MONO_FAMILY}`,
    18,
    12,
    columnWidth,
    1,
  );
  const footHeight = Math.round(footSize * 1.32);
  const label = `SHARED ${style.label}`;
  const labelHeight = Math.round(19 * 1.32);
  const inviteHeight = 36;

  const fit = fitCardTitle(ctx, title, TITLE_SIZES_D, columnWidth);
  const lineHeight = Math.round(fit.size * 1.15);
  const titleHeight = fit.lines.length * lineHeight;
  const middleHeight = labelHeight + 20 + titleHeight + 20 + inviteHeight;
  const headHeight = 42;
  const middleTop = spaceBetweenMiddleTop(top, height, headHeight, middleHeight, footHeight);

  drawBrand(ctx, left, top, 42, 34);

  setFont(ctx, `500 19px ${MONO_FAMILY}`, 2);
  ctx.fillStyle = style.fg;
  drawLines(ctx, [label], left, middleTop, labelHeight, 19);

  const titleTop = middleTop + labelHeight + 20;
  setFont(ctx, titleFont(fit.size), titleTracking(fit.size));
  ctx.fillStyle = INK;
  drawLines(ctx, fit.lines, left, titleTop, lineHeight, fit.size);

  setFont(ctx, `400 24px ${BODY_FAMILY}`);
  ctx.fillStyle = SUB;
  drawLines(ctx, [INVITATION_D], left, titleTop + titleHeight + 20, inviteHeight, 24);

  setFont(ctx, `400 ${footSize}px ${MONO_FAMILY}`, 1);
  ctx.fillStyle = "#9E5614";
  drawLines(ctx, [host], left, top + height - footHeight, footHeight, footSize);

  // Tinted panel with a dot grid.
  ctx.fillStyle = style.bg;
  ctx.fillRect(panelX, 0, panelWidth, SHARE_CARD_HEIGHT);
  ctx.save();
  ctx.fillStyle = style.fg;
  ctx.globalAlpha = 0.18;
  for (let y = 14; y < SHARE_CARD_HEIGHT; y += 28) {
    for (let x = panelX + 14; x < SHARE_CARD_WIDTH; x += 28) {
      ctx.beginPath();
      ctx.arc(x, y, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // White tile with the type icon.
  const tile = 220;
  const box = {
    x: panelX + (panelWidth - tile) / 2,
    y: (SHARE_CARD_HEIGHT - tile) / 2,
    w: tile,
    h: tile,
  };
  boxShadow(ctx, box, 48, {
    y: 24,
    blur: 50,
    spread: -20,
    color: withAlpha(style.fg, 0.45),
  });
  ctx.fillStyle = "#FFFFFF";
  roundRectPath(ctx, box.x, box.y, box.w, box.h, 48);
  ctx.fill();
  drawIcon(ctx, style.icon, box.x + 50, box.y + 50, 120, 1.6, style.fg);
}

/** `#RRGGBB` as `rgba(r,g,b,alpha)`. */
function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

async function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  for (const quality of JPEG_QUALITIES) {
    const blob = await new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob(resolve, "image/jpeg", quality);
      } catch {
        resolve(null);
      }
    });
    if (blob && blob.size <= SHARE_CARD_MAX_BYTES) return blob;
  }
  throw new Error("Share card does not fit its byte limit");
}
