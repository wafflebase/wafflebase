import type { Block, Inline } from '@wafflebase/docs';
import type { AnimLook, Recolor } from '../../anim/state';
import type { Element } from '../../model/element';
import { parseHex, representativeColor, resolveColor, toHex, type Fill, type Theme, type ThemeColor } from '../../model/theme';

type Color = Fill | string | undefined;

/** `color` as the animations of `part` have it by now; its opacity stays. */
export function recolored(
  color: Color,
  colors: readonly Recolor[] | undefined,
  part: Recolor['part'],
  theme: Theme,
): ThemeColor | undefined {
  const mixes = colors?.filter((c) => c.part === part || c.part === 'all') ?? [];
  if (mixes.length === 0) return undefined;
  const base: ThemeColor =
    color === undefined || (typeof color === 'string' && color.toLowerCase() === '#000000')
      ? { kind: 'role', role: 'text' }
      : typeof color === 'string' ? { kind: 'srgb', value: color } : representativeColor(color);
  const start = parseHex(resolveColor({ ...base, alpha: undefined }, theme));
  if (!start.every(Number.isFinite)) return undefined;
  const value = toHex(...mixes.reduce((rgb, { mix }) => mix(rgb, theme), start));
  return { kind: 'srgb', value, ...(base.alpha !== undefined && { alpha: base.alpha }) };
}

/** A paragraph with the colors and the style an animation gives its text. */
export function blockWithLook(block: Block, look: AnimLook, theme: Theme): Block {
  const styled = (inline: Inline): Inline => {
    const { style } = inline;
    const color = recolored(style.color as Color, look.colors, 'text', theme);
    return {
      ...inline,
      style: {
        ...style,
        ...(color && { color }),
        ...(look.bold !== undefined && { bold: look.bold }),
        ...(look.italic !== undefined && { italic: look.italic }),
        ...(look.underline !== undefined && { underline: look.underline }),
        ...(look.fontSize !== undefined && style.fontSize !== undefined && { fontSize: style.fontSize * look.fontSize }),
      },
    };
  };
  return { ...block, inlines: block.inlines.map(styled) };
}

/** `element` as an animation has it drawn. Tables, charts, pictures and groups keep their colors. */
export function withLook<T extends Element>(element: T, look: AnimLook, theme: Theme): T {
  if (element.type !== 'shape' && element.type !== 'text') return element;
  const { data } = element;
  const fill = data.fill && look.fill !== false
    ? (recolored(data.fill, look.colors, 'fill', theme) ?? data.fill)
    : undefined;
  const lineColor = data.stroke && recolored(data.stroke.color, look.colors, 'line', theme);
  const stroke = look.line === false ? undefined : data.stroke && lineColor ? { ...data.stroke, color: lineColor } : data.stroke;
  const withBlocks = (blocks: Block[]): Block[] => blocks.map((b) => blockWithLook(b, look, theme));
  const text = element.type === 'shape' && element.data.text
    ? { text: { ...element.data.text, blocks: withBlocks(element.data.text.blocks) } }
    : {};
  const blocks = element.type === 'text' ? { blocks: withBlocks(element.data.blocks) } : {};
  return { ...element, data: { ...data, ...text, ...blocks, fill, stroke } } as T;
}
