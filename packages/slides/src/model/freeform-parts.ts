import type { ConnectionSite } from './connection-site';
import type { FreeformCommand, FreeformPart, FreeformPath } from './element';

/** One `<a:path>` of a freeform, as it is painted. */
export type PaintedPart = {
  commands: readonly FreeformCommand[];
  fill: boolean;
  /** Lighter (> 0) or darker than the shape's fill, as `applyShade` takes it. */
  shade: number;
  stroke: boolean;
};

/**
 * How much the path fill modes change the color. ECMA-376 names the modes
 * without amounts; these are LibreOffice's (`EnhancedCustomShape2d.cxx`).
 */
const SHADES = new Map<unknown, number>([
  ['darken', -0.4],
  ['darkenLess', -0.2],
  ['lightenLess', 0.2],
  ['lighten', 0.4],
]);

/**
 * The parts of a stored freeform. One that fills and strokes everything when
 * it names none, or when they do not add up to its commands.
 */
export function freeformParts(path: FreeformPath): PaintedPart[] {
  const { commands } = path;
  const parts: unknown = path.parts;
  const whole = [{ commands, fill: true, shade: 0, stroke: true }];
  if (!Array.isArray(parts) || parts.length === 0) return whole;
  const out: PaintedPart[] = [];
  let at = 0;
  for (const part of parts as Array<Partial<FreeformPart> | null>) {
    const count = part?.count;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) return whole;
    out.push({
      commands: commands.slice(at, at + count),
      fill: part!.fill !== 'none',
      shade: SHADES.get(part!.fill) ?? 0,
      stroke: part!.stroke !== false,
    });
    at += count;
    if (at > commands.length) return whole;
  }
  return at === commands.length ? out : whole;
}

/** The stored text box of a freeform, checked, in fractions of its frame. */
export function freeformTextRect(
  path: FreeformPath | undefined,
): { l: number; t: number; r: number; b: number } | undefined {
  const rect = path?.textRect;
  if (!rect) return undefined;
  const { l, t, r, b } = rect;
  const valid = [l, t, r, b].every((v) => typeof v === 'number' && Math.abs(v) <= 100);
  return valid && l <= r && t <= b ? { l, t, r, b } : undefined;
}

/** The stored connection sites of a freeform; none unless all are valid, as their order counts. */
export function freeformSites(path: FreeformPath | undefined): readonly ConnectionSite[] {
  const sites: unknown = path?.sites;
  const valid = (s: Partial<ConnectionSite> | null) =>
    [s?.x, s?.y, s?.angle].every((v) => typeof v === 'number' && Math.abs(v) <= 100);
  return Array.isArray(sites) && sites.every(valid) ? (sites as ConnectionSite[]) : [];
}

/** The commands of each subpath, and whether it ends where it began. */
export function freeformSubpaths(
  commands: readonly FreeformCommand[],
): Array<{ commands: FreeformCommand[]; closed: boolean }> {
  const out: Array<{ commands: FreeformCommand[]; closed: boolean }> = [];
  let last: (typeof out)[number] | undefined;
  for (const cmd of commands) {
    if (cmd.c === 'Z') {
      if (last) last.closed = true;
      last = undefined;
    } else if (cmd.c === 'M' || !last) {
      last = { commands: [cmd], closed: false };
      out.push(last);
    } else {
      last.commands.push(cmd);
    }
  }
  return out.filter((s) => s.commands.length > 1);
}
