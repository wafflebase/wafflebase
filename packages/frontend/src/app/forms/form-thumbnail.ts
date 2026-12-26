/**
 * A form's picture for the template gallery and the document list
 * (docs/design/template-gallery.md).
 *
 * The respondent page is DOM (`FormRenderer` inside `FormFrame`), and a DOM
 * tree cannot be read back into a canvas without tainting it (see
 * `notes-thumbnail.ts`), so this **draws** the first page the way the
 * respondent page lays it out: the themed header band with the title, the
 * description card, then question cards with their controls, until the card
 * runs out of room. Colors and fonts come from the same resolved theme the
 * page uses (`resolveFormTheme` → `lightPalette`, `formFonts`), always the
 * light appearance: a thumbnail is the form's picture for every visitor.
 * The faces are the page's bundled webfonts; a canvas never waits for a
 * font, so a caller awaits `loadFormThumbnailFonts` before drawing, or the
 * card falls back to whatever the machine has installed.
 *
 * Model-driven, so the offline renderer (`scripts/render-slides-entry.ts`)
 * and the builder's registered source draw the same picture. A header image
 * is not drawn: it would be a network fetch, and an image from another
 * origin taints the canvas.
 */
import {
  formPages,
  resolveFormTheme,
  type FormDefinition,
  type FormQuestion,
} from "@wafflebase/core/forms";
import { loadFormFonts } from "./fonts";
import { formFonts, lightPalette } from "./renderer/form-theme-style";

/** The encoder's ceiling at 16:10, like every other thumbnail. */
const WIDTH = 1280;
const HEIGHT = 800;
/** The page column, centered like the respondent page on a wide screen. */
const COLUMN = 880;
const LEFT = (WIDTH - COLUMN) / 2;
const TOP = 48;
const RADIUS = 12;
const CARD_PAD = 32;
const GAP = 16;
/** Options drawn per choice question before an ellipsis row. */
const MAX_OPTIONS = 3;

/** `rgba()` of a `#RRGGBB` color, for the page's ink-mixed rules and sub text. */
function alpha(hex: string, a: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** `text` broken into at most `maxLines` lines of `maxWidth`, the last ellipsized. */
function wrap(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let line = "";
  for (let i = 0; i < words.length; i++) {
    const next = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(next).width <= maxWidth || !line) {
      line = next;
      continue;
    }
    if (lines.length === maxLines - 1) {
      lines.push(ellipsize(ctx, `${line} ${words.slice(i).join(" ")}`, maxWidth));
      return lines;
    }
    lines.push(line);
    line = words[i];
  }
  if (line) lines.push(ellipsize(ctx, line, maxWidth));
  return lines;
}

function ellipsize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return `${text.slice(0, lo).trimEnd()}…`;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number | [number, number, number, number],
): void {
  ctx.beginPath();
  // Safari before 16.4 has no `roundRect`; a throw would lose the thumbnail.
  if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

type Paint = {
  ctx: CanvasRenderingContext2D;
  ink: string;
  sub: string;
  rule: string;
  edge: string;
  error: string;
  surface: string;
  bodyFont: string;
};

/** Height a question card needs, and a painter for it at `y`. */
function questionCard(
  p: Paint,
  question: FormQuestion,
): { height: number; draw: (y: number) => void } {
  const { ctx } = p;
  const inner = COLUMN - CARD_PAD * 2;
  ctx.font = `600 24px ${p.bodyFont}`;
  const titleLines = wrap(ctx, question.title.trim() || " ", inner - 24, 2);
  const titleHeight = titleLines.length * 32;
  const descHeight = question.description?.trim() ? 30 : 0;

  const options = (question.options ?? []).slice(0, MAX_OPTIONS);
  const more = (question.options?.length ?? 0) > MAX_OPTIONS;
  let control: number;
  switch (question.type) {
    case "choice":
    case "checkboxes":
      control = (options.length + (more ? 1 : 0)) * 40;
      break;
    case "paragraph":
      control = 88;
      break;
    case "scale":
      control = 58;
      break;
    default:
      control = 52;
  }
  const height = CARD_PAD * 2 + titleHeight + descHeight + 16 + control;

  const draw = (top: number) => {
    roundRect(ctx, LEFT, top, COLUMN, height, RADIUS);
    ctx.fillStyle = p.surface;
    ctx.fill();
    ctx.strokeStyle = p.rule;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const x = LEFT + CARD_PAD;
    let y = top + CARD_PAD;
    ctx.textBaseline = "top";
    ctx.font = `600 24px ${p.bodyFont}`;
    ctx.fillStyle = p.ink;
    titleLines.forEach((line, i) => {
      ctx.fillText(line, x, y + i * 32);
      if (question.required && i === titleLines.length - 1) {
        ctx.fillStyle = p.error;
        ctx.fillText(" *", x + ctx.measureText(line).width, y + i * 32);
        ctx.fillStyle = p.ink;
      }
    });
    y += titleHeight;
    if (descHeight) {
      ctx.font = `18px ${p.bodyFont}`;
      ctx.fillStyle = p.sub;
      ctx.fillText(ellipsize(ctx, question.description!.trim(), inner), x, y + 4);
      y += descHeight;
    }
    y += 16;

    ctx.strokeStyle = p.edge;
    ctx.lineWidth = 2;
    switch (question.type) {
      case "choice":
      case "checkboxes": {
        ctx.font = `20px ${p.bodyFont}`;
        options.forEach((option, i) => {
          const cy = y + i * 40 + 14;
          if (question.type === "choice") {
            ctx.beginPath();
            ctx.arc(x + 11, cy, 11, 0, Math.PI * 2);
          } else {
            roundRect(ctx, x, cy - 11, 22, 22, 4);
          }
          ctx.stroke();
          ctx.fillStyle = p.ink;
          ctx.fillText(ellipsize(ctx, option.label, inner - 40), x + 38, cy - 12);
        });
        if (more) {
          ctx.fillStyle = p.sub;
          ctx.fillText("…", x + 38, y + options.length * 40 + 2);
        }
        break;
      }
      case "scale": {
        const scale = question.scale ?? { min: 1, max: 5 };
        const count = scale.max - scale.min + 1;
        const step = Math.min(64, inner / count);
        ctx.font = `18px ${p.bodyFont}`;
        ctx.textAlign = "center";
        for (let i = 0; i < count; i++) {
          const cx = x + step * i + step / 2;
          ctx.fillStyle = p.sub;
          ctx.fillText(String(scale.min + i), cx, y);
          ctx.beginPath();
          ctx.arc(cx, y + 44, 11, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.textAlign = "left";
        break;
      }
      case "rating": {
        const max = question.rating?.max ?? 5;
        for (let i = 0; i < max; i++) star(ctx, x + 20 + i * 52, y + 24, 20);
        break;
      }
      default: {
        // Short, paragraph, dropdown, date, time and datetime all read as a field.
        const h = question.type === "paragraph" ? 88 : 52;
        roundRect(ctx, x, y, inner, h, 8);
        ctx.strokeStyle = p.rule;
        ctx.stroke();
        if (question.type === "dropdown") {
          ctx.strokeStyle = p.edge;
          ctx.beginPath();
          ctx.moveTo(x + inner - 32, y + 22);
          ctx.lineTo(x + inner - 24, y + 30);
          ctx.lineTo(x + inner - 16, y + 22);
          ctx.stroke();
        }
      }
    }
  };
  return { height, draw };
}

function star(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? r : r * 0.45;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const px = cx + radius * Math.cos(angle);
    const py = cy + radius * Math.sin(angle);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.stroke();
}

/** What the thumbnail draws: the first page's titled questions. */
function firstPage(definition: FormDefinition): FormQuestion[] {
  return (formPages(definition)[0]?.questions ?? []).filter((q) => q.title.trim());
}

/**
 * Loads the faces `renderFormThumbnail` draws `definition` in, for the text
 * it draws, so the Hangul slices it needs are in before the canvas paints.
 */
export function loadFormThumbnailFonts(definition: FormDefinition): Promise<void> {
  const text = [
    definition.title,
    definition.description,
    ...firstPage(definition).flatMap((q) => [
      q.title,
      q.description ?? "",
      ...(q.options ?? []).map((o) => o.label),
    ]),
    "0123456789 *…",
  ].join(" ");
  return loadFormFonts(resolveFormTheme(definition.theme).fonts, text);
}

/**
 * Draw `definition`'s first page as a 1280×800 card, or `null` for a form
 * with no title and no titled question — a blank form has nothing to show,
 * and the document-type icon says more than an empty frame.
 */
export function renderFormThumbnail(
  definition: FormDefinition,
): HTMLCanvasElement | null {
  const title = definition.title.trim();
  const questions = firstPage(definition);
  if (!title && questions.length === 0) return null;

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const resolved = resolveFormTheme(definition.theme);
  const palette = lightPalette(resolved);
  const fonts = formFonts(resolved.fonts);
  const p: Paint = {
    ctx,
    ink: palette.ink,
    sub: alpha(palette.ink, 0.72),
    rule: alpha(palette.ink, 0.14),
    edge: alpha(palette.ink, 0.45),
    error: palette.error,
    surface: palette.surface,
    bodyFont: fonts.body,
  };

  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.textBaseline = "top";

  // Header band: the theme's color with the title on it.
  ctx.font = `700 44px ${fonts.title}`;
  const titleLines = wrap(ctx, title || " ", COLUMN - 96, 2);
  const bandHeight = 48 * 2 + titleLines.length * 54;
  roundRect(ctx, LEFT, TOP, COLUMN, bandHeight, [RADIUS, RADIUS, 0, 0]);
  ctx.fillStyle = palette.header;
  ctx.fill();
  ctx.fillStyle = palette.onHeader;
  titleLines.forEach((line, i) => ctx.fillText(line, LEFT + 48, TOP + 48 + i * 54));

  let y = TOP + bandHeight + GAP;

  // The description card, as the respondent page shows it on the first page.
  const description = definition.description.trim();
  if (description) {
    ctx.font = `20px ${fonts.body}`;
    const lines = wrap(ctx, description, COLUMN - CARD_PAD * 2, 2);
    const h = CARD_PAD * 2 + lines.length * 30 - 2;
    roundRect(ctx, LEFT, y, COLUMN, h, RADIUS);
    ctx.fillStyle = palette.surface;
    ctx.fill();
    ctx.strokeStyle = p.rule;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = palette.ink;
    lines.forEach((line, i) => ctx.fillText(line, LEFT + CARD_PAD, y + CARD_PAD + i * 30));
    y += h + GAP;
  }

  // Questions until the card is full; the last one may run off the bottom,
  // which reads as "the form continues" rather than as a cut.
  for (const question of questions) {
    if (y >= HEIGHT - 40) break;
    const card = questionCard(p, question);
    card.draw(y);
    y += card.height + GAP;
  }
  return canvas;
}
