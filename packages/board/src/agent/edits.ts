import {
  buildElementWorldLookup,
  computeConnectorFrame,
  resolveEndpoint,
  type ConnectorElement,
  type Element,
} from '@wafflebase/slides';
import { STICKY_COLORS } from '../model/sticky';
import { SECTION_COLORS, sectionColorData } from '../model/section';
import { createSectionMembership } from './membership';
import { lockedIds } from './moves';
import { elementKind } from './summary';
import { recolorBlocks, textBlocks } from './shapes';

/**
 * Content edits and deletes of top-level board elements, planned on plain
 * data so a writer can land them as granular field writes inside one
 * `doc.update` and refuse a bad batch before touching the document (the
 * `/api/v1` board endpoints; the move half is `planMoves`).
 */

/**
 * One field write: assign `value` at `path` under the element (or delete
 * the field when `value` is `undefined`). Paths are short and name whole
 * sub-objects (`data.text.blocks`, `data.fill`), so a peer's concurrent
 * edit to any sibling field survives.
 */
export interface FieldWrite {
  path: string[];
  value: unknown;
}

export interface ContentEdit {
  id: string;
  /** New text: a sticky / shape / text body, a section title, a connector label. */
  text?: string;
  /**
   * New colour. A sticky or shape fill (a sticky palette name or
   * `#RRGGBB`), a section's palette tint (a section palette name), a
   * text box's run colour or a connector's line (`#RRGGBB`).
   */
  color?: string;
}

export type EditPlan =
  | { ok: true; writes: Map<string, FieldWrite[]> }
  | {
      ok: false;
      /**
       * `not_found` — no top-level element has the id; `duplicate` — an id
       * appears twice; `locked` — a locked section or inside one;
       * `unsupported` — the element kind carries no text / colour;
       * `bad_color` — the colour is not one the kind accepts.
       */
      reason: 'not_found' | 'duplicate' | 'locked' | 'unsupported' | 'bad_color';
      ids: string[];
      message?: string;
    };

const HEX = /^#[0-9a-f]{6}$/i;

function hex(value: string): string | undefined {
  const v = value.trim();
  return HEX.test(v) ? v.toUpperCase() : undefined;
}

/** A sticky palette name (`yellow`) or `#RRGGBB`, as upper-case hex. */
export function resolveFillColor(value: string): string | undefined {
  const named = STICKY_COLORS.find((c) => c.name.toLowerCase() === value.trim().toLowerCase());
  return named ? named.value : hex(value);
}

type Body = { blocks?: Parameters<typeof textBlocks>[1] };

function findDuplicates(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) dup.add(id);
    seen.add(id);
  }
  return [...dup];
}

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Plan text / colour edits. All-or-nothing: any refusal names the ids and
 * nothing is written.
 */
export function planContentEdits(
  elements: readonly Element[],
  edits: readonly ContentEdit[],
): EditPlan {
  const byId = new Map(elements.map((el) => [el.id, el]));
  const missing = edits.map((e) => e.id).filter((id) => !byId.has(id));
  if (missing.length > 0) return { ok: false, reason: 'not_found', ids: missing };
  const dup = findDuplicates(edits.map((e) => e.id));
  if (dup.length > 0) return { ok: false, reason: 'duplicate', ids: dup };
  const locked = lockedIds(elements);
  const frozen = edits.map((e) => e.id).filter((id) => locked.has(id));
  if (frozen.length > 0) return { ok: false, reason: 'locked', ids: frozen };

  const writes = new Map<string, FieldWrite[]>();
  for (const edit of edits) {
    const el = byId.get(edit.id)!;
    const kind = elementKind(el);
    const out: FieldWrite[] = [];
    const unsupported = (what: string): EditPlan => ({
      ok: false,
      reason: 'unsupported',
      ids: [el.id],
      message: `A ${kind} has no ${what}: ${el.id}`,
    });
    const badColor = (accepted: string): EditPlan => ({
      ok: false,
      reason: 'bad_color',
      ids: [el.id],
      message: `'color' for a ${kind} must be ${accepted}: ${el.id}`,
    });

    if (kind === 'section') {
      if (edit.text !== undefined) out.push({ path: ['data', 'section', 'title'], value: edit.text.trim() });
      if (edit.color !== undefined) {
        const v = edit.color.trim().toLowerCase();
        const color = SECTION_COLORS.find((c) => c.name.toLowerCase() === v || c.fill.toLowerCase() === v);
        if (!color) return badColor(SECTION_COLORS.map((c) => c.name.toLowerCase()).join(' / '));
        const data = sectionColorData(color) as { fill: unknown; stroke: unknown };
        out.push({ path: ['data', 'fill'], value: data.fill }, { path: ['data', 'stroke'], value: data.stroke });
      }
    } else if (kind === 'sticky' || kind === 'shape') {
      const data = (el as { data: { text?: Body } }).data;
      if (edit.text !== undefined) {
        const blocks = textBlocks(edit.text, data.text?.blocks);
        if (data.text) out.push({ path: ['data', 'text', 'blocks'], value: blocks });
        else
          out.push({
            path: ['data', 'text'],
            value: { blocks, verticalAnchor: 'middle', autofit: 'shrink' },
          });
      }
      if (edit.color !== undefined) {
        const value = resolveFillColor(edit.color);
        if (!value) return badColor(`${STICKY_COLORS.map((c) => c.name.toLowerCase()).join(' / ')} or #RRGGBB`);
        out.push({ path: ['data', 'fill'], value: { kind: 'srgb', value } });
      }
    } else if (kind === 'text') {
      const data = (el as { data: Body }).data;
      let blocks = edit.text !== undefined ? textBlocks(edit.text, data.blocks) : undefined;
      if (edit.color !== undefined) {
        const value = hex(edit.color);
        if (!value) return badColor('#RRGGBB');
        blocks = recolorBlocks(blocks ?? plain(data.blocks ?? []), value);
      }
      if (blocks) out.push({ path: ['data', 'blocks'], value: blocks });
    } else if (kind === 'connector') {
      const c = el as ConnectorElement;
      if (edit.text !== undefined) {
        const label = edit.text.trim().length > 0
          ? { blocks: textBlocks(edit.text, c.label?.blocks as Body['blocks'], { alignment: 'center' }) }
          : undefined;
        out.push({ path: ['label'], value: label });
      }
      if (edit.color !== undefined) {
        const value = hex(edit.color);
        if (!value) return badColor('#RRGGBB');
        out.push({ path: ['stroke'], value: { width: 2, ...plain(c.stroke ?? {}), color: value } });
      }
    } else {
      if (edit.text !== undefined) return unsupported('editable text');
      if (edit.color !== undefined) return unsupported('colour');
    }
    if (out.length > 0) writes.set(el.id, out);
  }
  return { ok: true, writes };
}

export type DeletePlan =
  | {
      ok: true;
      /** Ids to remove. */
      removed: string[];
      /**
       * Connectors that stay but lose an end: in their new plain form, the
       * lost end turned `free` at the point it was glued to, with a fresh
       * cached frame — what the canvas's delete does
       * (`detachConnectorsTargeting`), so the line stays where it was drawn.
       */
      detached: ConnectorElement[];
    }
  | { ok: false; reason: 'not_found' | 'duplicate' | 'locked'; ids: string[] };

/**
 * Plan deleting top-level elements. A section is deleted alone (its
 * contents stay, as on the canvas); a locked section, or anything inside
 * one, is refused.
 */
export function planDelete(elements: readonly Element[], ids: readonly string[]): DeletePlan {
  const byId = new Map(elements.map((el) => [el.id, el]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) return { ok: false, reason: 'not_found', ids: missing };
  const dup = findDuplicates(ids);
  if (dup.length > 0) return { ok: false, reason: 'duplicate', ids: dup };
  const locked = lockedIds(elements, createSectionMembership(elements));
  const frozen = ids.filter((id) => locked.has(id));
  if (frozen.length > 0) return { ok: false, reason: 'locked', ids: frozen };

  const gone = new Set(ids);
  const lookup = buildElementWorldLookup(elements);
  const detached: ConnectorElement[] = [];
  for (const el of elements) {
    if (el.type !== 'connector' || gone.has(el.id)) continue;
    const loose = (ep: ConnectorElement['start']): ConnectorElement['start'] => {
      if (ep.kind !== 'attached' || !gone.has(ep.elementId)) return ep;
      const p = resolveEndpoint(ep, lookup);
      return { kind: 'free', x: p.x, y: p.y };
    };
    const start = loose(el.start);
    const end = loose(el.end);
    if (start === el.start && end === el.end) continue;
    const next = { ...el, start, end } as ConnectorElement;
    next.frame = computeConnectorFrame(next, lookup);
    detached.push(next);
  }
  return { ok: true, removed: [...ids], detached };
}
