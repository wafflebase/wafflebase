import {
  buildElementWorldLookup,
  computeConnectorFrame,
  connectionSitesForKind,
  type ArrowheadKind,
  type ConnectorElement,
  type Element,
  type ElementInit,
  type Frame,
} from '@wafflebase/slides';
import { textBlocks } from './shapes';

/**
 * Connectors an agent draws between two board elements
 * (`POST .../board/connectors`). Both ends are GLUED (`attached`) to a
 * connection site, so the line follows either element when someone drags
 * it, exactly like a connector drawn with the canvas tool.
 */

export type ConnectorArrows = 'none' | 'end' | 'both';
export type ConnectorRoutingKind = ConnectorElement['routing'];

export const ARROWHEAD_KINDS: readonly ArrowheadKind[] = [
  'triangle',
  'triangle-open',
  'diamond',
  'diamond-open',
  'circle',
  'circle-open',
  'square',
  'square-open',
];

export interface AgentConnectorOptions {
  /** Text drawn on the line's midpoint. */
  label?: string;
  /** Which ends carry an arrowhead; `end` (the target) by default. */
  arrows?: ConnectorArrows;
  arrowhead?: ArrowheadKind;
  routing?: ConnectorRoutingKind;
  /** Line colour as `#RRGGBB`; absent follows the theme's text colour. */
  color?: string;
  dashed?: boolean;
}

export type ConnectorPlan =
  | { ok: true; init: ElementInit }
  | {
      ok: false;
      /**
       * `not_found` — no top-level element has the id; `self` — both ends
       * name the same element; `connector` — an end names a connector,
       * which has no connection sites.
       */
      reason: 'not_found' | 'self' | 'connector';
      ids: string[];
    };

function centre(f: Frame): { x: number; y: number } {
  return { x: f.x + f.w / 2, y: f.y + f.h / 2 };
}

/**
 * The connection site on `el` that faces `other`: the cardinal side along
 * the dominant axis between the two centres (ties go horizontal), resolved
 * to the nearest outward normal in `el`'s own site list, so an ellipse's
 * eight sites or a diamond's tips are addressed correctly. Two boxes side
 * by side join right-to-left; stacked ones bottom-to-top.
 */
export function facingSiteIndex(el: Element, other: Frame): number {
  const a = centre(el.frame);
  const b = centre(other);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let direction = 0; // east
  if (dx === 0 && dy === 0) direction = 0;
  else if (Math.abs(dx) >= Math.abs(dy)) direction = dx > 0 ? 0 : Math.PI;
  else direction = dy > 0 ? Math.PI / 2 : -Math.PI / 2;

  const sites = connectionSitesForKind(el.type === 'shape' ? el.data.kind : undefined);
  let best = 0;
  let bestDelta = Infinity;
  for (let i = 0; i < sites.length; i++) {
    const raw = Math.abs(sites[i].angle - direction) % (Math.PI * 2);
    const delta = Math.min(raw, Math.PI * 2 - raw);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = i;
    }
  }
  return best;
}

/**
 * Plan a connector from `fromId` to `toId` among the board's top-level
 * `elements`, glued at the sites that face each other, with its cached
 * frame precomputed (as the canvas tool does) so selection and the
 * summary see the real extent before anyone opens the board.
 */
export function planConnector(
  elements: readonly Element[],
  fromId: string,
  toId: string,
  opts: AgentConnectorOptions = {},
): ConnectorPlan {
  const byId = new Map(elements.map((el) => [el.id, el]));
  const from = byId.get(fromId);
  const to = byId.get(toId);
  const missing = [fromId, toId].filter((id) => !byId.has(id));
  if (missing.length > 0) return { ok: false, reason: 'not_found', ids: [...new Set(missing)] };
  if (fromId === toId) return { ok: false, reason: 'self', ids: [fromId] };
  const connectors = [from!, to!].filter((el) => el.type === 'connector').map((el) => el.id);
  if (connectors.length > 0) return { ok: false, reason: 'connector', ids: connectors };

  const head = { kind: opts.arrowhead ?? 'triangle', size: 'md' as const };
  const arrows = opts.arrows ?? 'end';
  const connector: Omit<ConnectorElement, 'id'> = {
    type: 'connector',
    routing: opts.routing ?? 'straight',
    start: { kind: 'attached', elementId: fromId, siteIndex: facingSiteIndex(from!, to!.frame) },
    end: { kind: 'attached', elementId: toId, siteIndex: facingSiteIndex(to!, from!.frame) },
    arrowheads: {
      ...(arrows === 'both' ? { start: head } : {}),
      ...(arrows !== 'none' ? { end: { ...head } } : {}),
    },
    frame: { x: 0, y: 0, w: 0, h: 0, rotation: 0 },
    stroke: {
      color: opts.color ?? { kind: 'role', role: 'text' },
      width: 2,
      ...(opts.dashed ? { dash: 'dashed' as const } : {}),
    },
    ...(opts.label && opts.label.trim().length > 0
      ? { label: { blocks: textBlocks(opts.label, undefined, { alignment: 'center' }) } }
      : {}),
  } as Omit<ConnectorElement, 'id'>;
  connector.frame = computeConnectorFrame(
    { id: '_', ...connector } as ConnectorElement,
    buildElementWorldLookup(elements),
  );
  return { ok: true, init: connector as ElementInit };
}
