import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  AGENT_GRID_GAP,
  AGENT_SHAPE_KINDS,
  ARROWHEAD_KINDS,
  BoardTooLargeError,
  DEFAULT_SHAPE_SIZE,
  DEFAULT_SECTION_SIZE,
  DEFAULT_STICKY_SIZE,
  SECTION_COLORS,
  STICKY_COLORS,
  assertAgentBoardSize,
  besideContent,
  besideFrame,
  buildSectionInit,
  buildShapeInit,
  buildStickyInit,
  buildTextBoxInit,
  estimateTextHeight,
  findFreeRect,
  frameAroundIds,
  gridColumns,
  gridOrigins,
  gridSize,
  isSectionElement,
  planContentEdits,
  planConnector,
  planDelete,
  planGridSection,
  planMoves,
  resolveFillColor,
  sectionInsertIndex,
  sectionMemberIds,
  summarizeBoard,
  TEXT_BOX_WIDTH,
  type AgentConnectorOptions,
  type AgentShapeKind,
  type BoardElementSummary,
  type BoardRitualsView,
  type ContentEdit,
  type FieldWrite,
  type MovePlan,
  type MoveSpec,
  type SectionColor,
  type Side,
} from '@wafflebase/board';
import {
  decodeFreeformElements,
  generateId,
  type Element,
  type ElementInit,
  type Frame,
  type Point,
} from '@wafflebase/slides';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { DocumentService } from '../../document/document.service';
import { YorkieService } from '../../yorkie/yorkie.service';
import { UserService } from '../../user/user.service';
import { YORKIE_DOC_KEY_PREFIXES } from '../../yorkie/yorkie-doc-key';
import { unwrapJson } from '../../yorkie/yorkie-json';
import type { AuthenticatedRequest } from '../../auth/auth.types';

const BOARD_KEY_PREFIX = YORKIE_DOC_KEY_PREFIXES.board;

/** Largest |coordinate| accepted — far beyond any board, short of float trouble. */
const MAX_COORD = 10_000_000;
/** Largest width / height accepted for an element. */
const MAX_SIZE = 100_000;
/** Most elements one request may create or move. */
const MAX_BATCH = 500;
/** Longest text one sticky or text box may carry. */
const MAX_TEXT = 10_000;
/** Text-box font sizes accepted, in the slides text unit. */
const MIN_FONT = 6;
const MAX_FONT = 200;

/** The board root keys these endpoints read. Every field optional. */
interface BoardRoot extends Record<string, unknown> {
  meta?: { title?: string; anonymous?: boolean };
  elements?: Element[];
  stamps?: BoardRitualsView['stamps'];
  voting?: BoardRitualsView['voting'];
}

/** A proxied Yorkie array of elements, as `doc.update` hands it out. */
interface ElementArrayLike {
  length: number;
  [index: number]: Record<string, unknown>;
  push(item: unknown): number;
  splice(start: number, deleteCount: number, ...items: unknown[]): unknown;
}

interface BoardState {
  elements: Element[];
  rituals: BoardRitualsView;
}

/**
 * Granular board editing for agents — the AI half of a FigJam-style
 * brainstorm done through the API instead of a model built into the app
 * (PRODUCT.md principle 4: agents and people edit the same thing).
 *
 * An agent reads the board's stickies (`GET .../board/elements`), clusters
 * them by theme into sections (`POST .../board/sections`, optionally laying
 * the members out as a grid), arranges (`PATCH .../board/elements`) and writes
 * a summary (`POST .../board/text`). Every element is built by the same
 * `@wafflebase/board` factory the canvas uses, so an agent's sticky and a
 * person's are indistinguishable; and every request lands as **one**
 * `doc.update` of granular writes — a `push` / `splice` for new elements, a
 * field assignment for a moved one — so a collaborator editing any other
 * element concurrently is never overwritten, which `PUT .../content` (a whole
 * root replace) cannot promise.
 *
 * Authorization is the v1 content endpoints': `WorkspaceScopeGuard` +
 * `getDocumentOrThrow` (a document in another workspace, or trashed, is a 404,
 * never a 403) and `ApiKeyWriteScopeGuard` on every mutating verb.
 */
@Controller('api/v1/workspaces/:workspaceId/documents/:documentId/board')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
export class ApiV1BoardController {
  constructor(
    private readonly documentService: DocumentService,
    private readonly yorkieService: YorkieService,
    private readonly userService: UserService,
  ) {}

  private async assertBoardDocument(workspaceId: string, documentId: string) {
    const meta = await this.documentService.getDocumentOrThrow({
      id: documentId,
      workspaceId,
    });
    if (meta.type !== 'board') {
      throw new BadRequestException(
        `Board operations are only available on board documents; ` +
          `"${documentId}" is a "${meta.type}" document.`,
      );
    }
  }

  @Get('elements')
  async elements(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
  ): Promise<{ elements: BoardElementSummary[] }> {
    await this.assertBoardDocument(workspaceId, documentId);
    const elements = await this.yorkieService.withDocument<
      BoardElementSummary[],
      BoardRoot
    >(
      documentId,
      (doc) => {
        const state = readState(doc.getRoot());
        return sized(() => summarizeBoard(state.elements, state.rituals));
      },
      { docKeyPrefix: BOARD_KEY_PREFIX, syncMode: 'readonly' },
    );
    return { elements };
  }

  /**
   * Add stickies. Either `[{ text, color?, x?, y? }]` — each with its own
   * top-left, or laid out as a grid in free space when it has none — or
   * `{ texts: [...], color?, near?, columns? }`, a grid placed beside the
   * element `near` names (an id) or around a point (`{ x, y }`), or beside
   * the existing content when `near` is absent.
   */
  @Post('stickies')
  async addStickies(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ ids: string[] }> {
    await this.assertBoardDocument(workspaceId, documentId);
    const input = parseStickiesBody(body);
    const author = await this.authorName(req);

    return this.yorkieService.withDocument<{ ids: string[] }, BoardRoot>(
      documentId,
      (doc) => {
        const state = readState(doc.getRoot());
        const occupied = state.elements.map((el) => el.frame);
        const size = DEFAULT_STICKY_SIZE;

        const unplaced = input.items.filter((it) => it.at === undefined);
        let origins: Point[] = [];
        if (unplaced.length > 0) {
          const columns = input.columns ?? gridColumns(unplaced.length);
          const outer = gridSize(
            unplaced.length,
            size,
            columns,
            AGENT_GRID_GAP,
          );
          const aim = aimFor(input.near, state.elements, occupied, outer);
          const topLeft = findFreeRect(occupied, outer, aim);
          origins = gridOrigins(
            unplaced.length,
            topLeft,
            size,
            columns,
            AGENT_GRID_GAP,
          );
        }

        const anonymous = state.rituals.anonymous === true;
        let next = 0;
        const inits: ElementInit[] = input.items.map((it) => {
          const topLeft = it.at ?? origins[next++];
          return buildStickyInit(
            it.color ?? input.color ?? STICKY_COLORS[0].value,
            { x: topLeft.x + size.w / 2, y: topLeft.y + size.h / 2 },
            {
              text: it.text,
              ...(author && !anonymous ? { author } : {}),
            },
          );
        });

        const ids: string[] = [];
        doc.update((root) => {
          const elements = ensureElements(root);
          for (const init of inits) {
            const id = generateId();
            elements.push({ ...init, id });
            ids.push(id);
          }
        });
        return { ids };
      },
      { docKeyPrefix: BOARD_KEY_PREFIX },
    );
  }

  /**
   * Add a section titled `title`. With `elementIds` it wraps them where they
   * are (the canvas's "wrap selection in section"), or — with
   * `layout: 'grid'` — first lays them out as a grid in free space (or at
   * `at`) and wraps that, which is the one-call "cluster these". With
   * `frame` it fills that frame; with neither, a default-size section goes
   * in free space. Placed in the z-order behind ordinary elements and
   * smaller sections, as the section tool places it.
   */
  @Post('sections')
  async addSection(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ): Promise<{ id: string; frame: Frame; members: string[]; moved: string[] }> {
    await this.assertBoardDocument(workspaceId, documentId);
    const input = parseSectionBody(body);

    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        const state = readState(doc.getRoot());
        const elements = state.elements;
        let frame: Frame | undefined;
        let plan: Extract<MovePlan, { ok: true }> | undefined;

        if (input.elementIds) {
          const byId = new Map(elements.map((el) => [el.id, el]));
          const missing = input.elementIds.filter((id) => !byId.has(id));
          if (missing.length > 0) {
            throw new NotFoundException(
              `Element not found: ${missing.join(', ')}`,
            );
          }
          if (input.grid) {
            const nested = input.elementIds.filter((id) =>
              isSectionElement(byId.get(id)),
            );
            if (nested.length > 0) {
              throw new BadRequestException(
                `A grid layout arranges ordinary elements; ${nested.join(', ')} ` +
                  `is a section. Wrap it without "layout": "grid" instead.`,
              );
            }
            const grid = planGridSection(elements, input.elementIds, {
              at: input.at,
              columns: input.columns,
            });
            plan = requirePlan(sized(() => planMoves(elements, grid.moves)));
            frame = grid.frame;
          } else {
            frame = frameAroundIds(elements, input.elementIds);
          }
        } else if (input.frame) {
          frame = input.frame;
        } else {
          const size = DEFAULT_SECTION_SIZE;
          const occupied = elements.map((el) => el.frame);
          const at =
            input.at ?? findFreeRect(occupied, size, besideContent(occupied));
          frame = { x: at.x, y: at.y, w: size.w, h: size.h, rotation: 0 };
        }
        if (!frame) throw new BadRequestException('Nothing to wrap');

        const after = applyPlanToPlain(elements, plan);
        const index = sectionInsertIndex(after, frame);
        const init = buildSectionInit(frame, {
          title: input.title,
          color: input.color,
        });
        const id = generateId();

        doc.update((root) => {
          const arr = ensureElements(root);
          if (plan) writePlan(arr, plan);
          arr.splice(Math.min(index, arr.length), 0, { ...init, id });
        });

        const section = { ...init, id } as Element;
        const members = sectionMemberIds([...after, section], section);
        return {
          id,
          frame,
          members,
          moved: plan ? [...plan.moved, ...plan.carried] : [],
        };
      },
      { docKeyPrefix: BOARD_KEY_PREFIX },
    );
  }

  /**
   * Batch edit: `[{ id, x?, y?, w?, h?, text?, color? }]` (or
   * `{ moves: [...] }`). Geometry moves / resizes — a section that moves
   * carries its members, as a drag on the canvas does; glued connectors
   * follow. `text` retexts a sticky, shape or text box (keeping its run
   * style), retitles a section or relabels a connector (empty clears the
   * label); `color` refills a sticky / shape, retints a section, recolours a
   * text box's runs or a connector's line. All-or-nothing: an unknown id is
   * a 404, moving a connector or an unsupported edit a 400, a locked section
   * (or anything in one) a 409, and nothing is written.
   */
  @Patch('elements')
  async moveElements(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ): Promise<{ moved: string[]; carried: string[]; updated?: string[] }> {
    await this.assertBoardDocument(workspaceId, documentId);
    const { moves, edits } = parseEditsBody(body);

    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        const state = readState(doc.getRoot());
        const byId = new Map(state.elements.map((el) => [el.id, el]));
        const specs: MoveSpec[] = moves.map((m) => {
          const el = byId.get(m.id);
          const spec: MoveSpec = {
            id: m.id,
            x: m.x ?? el?.frame.x ?? 0,
            y: m.y ?? el?.frame.y ?? 0,
          };
          if (m.w !== undefined) spec.w = m.w;
          if (m.h !== undefined) spec.h = m.h;
          return spec;
        });
        const plan =
          specs.length > 0
            ? requirePlan(sized(() => planMoves(state.elements, specs)))
            : undefined;
        const content =
          edits.length > 0
            ? requireEditPlan(
                sized(() => planContentEdits(state.elements, edits)),
              )
            : undefined;
        doc.update((root) => {
          const arr = ensureElements(root);
          if (plan) writePlan(arr, plan);
          if (content) writeFields(arr, content);
        });
        return {
          moved: plan?.moved ?? [],
          carried: plan?.carried ?? [],
          ...(content ? { updated: edits.map((e) => e.id) } : {}),
        };
      },
      { docKeyPrefix: BOARD_KEY_PREFIX },
    );
  }

  /**
   * Delete top-level elements: `?ids=a,b`. A section goes alone (its
   * contents stay, as on the canvas). A connector glued to a deleted
   * element stays, its end freed where it was glued; stamps on deleted
   * elements go with them. All-or-nothing: an unknown id is a 404, a locked
   * section (or anything in one) a 409.
   */
  @Delete('elements')
  async deleteElements(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Query('ids') idsParam: unknown,
  ): Promise<{ deleted: string[]; detached: string[] }> {
    await this.assertBoardDocument(workspaceId, documentId);
    const ids = parseIdsQuery(idsParam);

    return this.yorkieService.withDocument<
      { deleted: string[]; detached: string[] },
      BoardRoot
    >(
      documentId,
      (doc) => {
        const state = readState(doc.getRoot());
        const plan = sized(() => planDelete(state.elements, ids));
        if (!plan.ok) {
          const list = plan.ids.join(', ');
          if (plan.reason === 'not_found')
            throw new NotFoundException(`Element not found: ${list}`);
          if (plan.reason === 'duplicate')
            throw new BadRequestException(
              `'ids' names an element twice: ${list}`,
            );
          throw new ConflictException(
            `Locked sections and their contents cannot be deleted; unlock them first: ${list}`,
          );
        }
        const gone = new Set(plan.removed);
        doc.update((root) => {
          const arr = ensureElements(root);
          writePlan(arr, {
            ok: true,
            changed: plan.detached,
            moved: [],
            carried: [],
          });
          const stamps = root.stamps as
            | Record<string, { el?: unknown } | undefined>
            | undefined;
          if (stamps) {
            for (const key of Object.keys(stamps)) {
              const el = stamps[key]?.el;
              if (typeof el === 'string' && gone.has(el)) delete stamps[key];
            }
          }
          for (let i = arr.length - 1; i >= 0; i--) {
            if (gone.has(String(arr[i].id))) arr.splice(i, 1);
          }
        });
        return {
          deleted: plan.removed,
          detached: plan.detached.map((c) => c.id),
        };
      },
      { docKeyPrefix: BOARD_KEY_PREFIX },
    );
  }

  /**
   * Add diagram shapes: `{ shapes: [{ kind, text?, x?, y?, w?, h?, color?,
   * textColor?, borderColor?, fontSize?, bold? }], near?, columns? }` (or the
   * bare array). A shape with `x`/`y` (top-left) goes there; the rest are laid
   * out as a grid in free space beside `near` (an element id or `{ x, y }`)
   * or beside the existing content.
   */
  @Post('shapes')
  async addShapes(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ): Promise<{ ids: string[] }> {
    await this.assertBoardDocument(workspaceId, documentId);
    const input = parseShapesBody(body);

    return this.yorkieService.withDocument<{ ids: string[] }, BoardRoot>(
      documentId,
      (doc) => {
        const state = readState(doc.getRoot());
        const occupied = state.elements.map((el) => el.frame);
        const unplaced = input.items.filter((it) => it.at === undefined);
        let origins: Point[] = [];
        if (unplaced.length > 0) {
          const cell = {
            w: Math.max(...unplaced.map((it) => it.w)),
            h: Math.max(...unplaced.map((it) => it.h)),
          };
          const columns = input.columns ?? gridColumns(unplaced.length);
          const outer = gridSize(
            unplaced.length,
            cell,
            columns,
            AGENT_GRID_GAP,
          );
          const aim = aimFor(input.near, state.elements, occupied, outer);
          const topLeft = findFreeRect(occupied, outer, aim);
          origins = gridOrigins(
            unplaced.length,
            topLeft,
            cell,
            columns,
            AGENT_GRID_GAP,
          );
        }
        let next = 0;
        const inits = input.items.map((it) => {
          const at = it.at ?? origins[next++];
          return buildShapeInit(
            it.kind,
            { x: at.x, y: at.y, w: it.w, h: it.h },
            {
              text: it.text,
              fill: it.color,
              stroke: it.borderColor,
              textColor: it.textColor,
              fontSize: it.fontSize,
              bold: it.bold,
            },
          );
        });
        const ids: string[] = [];
        doc.update((root) => {
          const elements = ensureElements(root);
          for (const init of inits) {
            const id = generateId();
            elements.push({ ...init, id });
            ids.push(id);
          }
        });
        return { ids };
      },
      { docKeyPrefix: BOARD_KEY_PREFIX },
    );
  }

  /**
   * Add connectors between elements: `{ connectors: [{ from, to, label?,
   * arrows?, arrowhead?, routing?, color?, dashed? }] }` (or the bare
   * array). Both ends are glued to the sides of `from` / `to` that face each
   * other, so the line follows either element when it moves. All-or-nothing:
   * an unknown end is a 404, a self loop or a connector end a 400.
   */
  @Post('connectors')
  async addConnectors(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ): Promise<{ ids: string[] }> {
    await this.assertBoardDocument(workspaceId, documentId);
    const items = parseConnectorsBody(body);

    return this.yorkieService.withDocument<{ ids: string[] }, BoardRoot>(
      documentId,
      (doc) => {
        const state = readState(doc.getRoot());
        const inits = items.map((it) => {
          const plan = planConnector(state.elements, it.from, it.to, it.opts);
          if (plan.ok) return plan.init;
          const list = plan.ids.join(', ');
          if (plan.reason === 'not_found')
            throw new NotFoundException(`Element not found: ${list}`);
          if (plan.reason === 'self')
            throw new BadRequestException(
              `A connector needs two different elements: ${list}`,
            );
          throw new BadRequestException(
            `A connector cannot end on another connector: ${list}`,
          );
        });
        const ids: string[] = [];
        doc.update((root) => {
          const elements = ensureElements(root);
          for (const init of inits) {
            const id = generateId();
            elements.push({ ...init, id });
            ids.push(id);
          }
        });
        return { ids };
      },
      { docKeyPrefix: BOARD_KEY_PREFIX },
    );
  }

  /**
   * Add a text box — a summary, a heading. At `x`/`y` (top-left) when given,
   * else beside the element `near` names (`side`: right, the default, left,
   * below or above), else beside the existing content; moved off anything it
   * would cover.
   */
  @Post('text')
  async addText(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ): Promise<{ id: string; frame: Frame }> {
    await this.assertBoardDocument(workspaceId, documentId);
    const input = parseTextBody(body);

    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        const state = readState(doc.getRoot());
        const w = input.w ?? TEXT_BOX_WIDTH;
        const h = estimateTextHeight(input.text, w, input.fontSize);
        let at = input.at;
        if (!at) {
          const occupied = state.elements.map((el) => el.frame);
          let aim: Point;
          if (input.near !== undefined) {
            const target = state.elements.find((el) => el.id === input.near);
            if (!target)
              throw new NotFoundException(`Element not found: ${input.near}`);
            aim = besideFrame(target.frame, { w, h }, input.side);
          } else {
            aim = besideContent(occupied);
          }
          at = findFreeRect(occupied, { w, h }, aim);
        }
        const init = buildTextBoxInit(input.text, at, {
          w,
          h,
          fontSize: input.fontSize,
          bold: input.bold,
          color: input.color,
        });
        const id = generateId();
        doc.update((root) => {
          ensureElements(root).push({ ...init, id });
        });
        return { id, frame: init.frame };
      },
      { docKeyPrefix: BOARD_KEY_PREFIX },
    );
  }

  /**
   * The display name stamped on a new sticky, as the canvas stamps the
   * signed-in user's. An API-key caller carries only an id, so it is looked
   * up; a key whose creator was deleted writes an unattributed sticky rather
   * than failing — an author tag is decoration, not provenance.
   */
  private async authorName(
    req: AuthenticatedRequest,
  ): Promise<string | undefined> {
    const name = req.user?.username;
    if (typeof name === 'string' && name.length > 0) return name;
    if (req.user?.id === undefined) return undefined;
    const user = await this.userService.user({ id: req.user.id });
    return user?.username || undefined;
  }
}

// --- reading -----------------------------------------------------------------

/**
 * Run board work that walks section membership, turning the board's own
 * "too large for one request" refusal into a 400 (the repo's answer to a
 * request past a structural cap, as `MaxAxisEntries` is for sheets). Without
 * it a board `PUT .../content` grew without bound would hold the event loop
 * for every request here (`@wafflebase/board` `membership.ts`).
 */
function sized<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof BoardTooLargeError) {
      throw new BadRequestException(err.message);
    }
    throw err;
  }
}

function readState(root: BoardRoot): BoardState {
  const meta = unwrapJson<BoardRoot['meta']>(root.meta);
  const raw = unwrapJson<Element[]>(root.elements) ?? [];
  // Checked before decoding: every endpoint here walks all of them.
  sized(() => assertAgentBoardSize(raw));
  return {
    // Board ink paths may be packed into one string (`freeform-codec.ts`).
    elements: decodeFreeformElements(raw),
    rituals: {
      stamps: unwrapJson<BoardRitualsView['stamps']>(root.stamps),
      voting: unwrapJson<BoardRitualsView['voting']>(root.voting),
      anonymous: meta?.anonymous === true,
    },
  };
}

function ensureElements(root: BoardRoot): ElementArrayLike {
  if (!root.elements) root.elements = [];
  return root.elements as unknown as ElementArrayLike;
}

// --- writing -----------------------------------------------------------------

function requirePlan(plan: MovePlan): Extract<MovePlan, { ok: true }> {
  if (plan.ok) return plan;
  const ids = plan.ids.join(', ');
  switch (plan.reason) {
    case 'not_found':
      throw new NotFoundException(`Element not found: ${ids}`);
    case 'duplicate':
      throw new BadRequestException(
        `An element is moved twice in one batch: ${ids}`,
      );
    case 'connector':
      throw new BadRequestException(
        `A connector's frame follows its ends; move what it connects instead: ${ids}`,
      );
    case 'locked':
      throw new ConflictException(
        `Locked sections and their contents cannot be moved; unlock them first: ${ids}`,
      );
  }
}

function applyPlanToPlain(
  elements: Element[],
  plan: Extract<MovePlan, { ok: true }> | undefined,
): Element[] {
  if (!plan) return elements;
  const changed = new Map(plan.changed.map((el) => [el.id, el]));
  return elements.map((el) => changed.get(el.id) ?? el);
}

/**
 * Land a move plan as field writes on the live array: a fresh `frame` per
 * changed element, plus a connector's `start` / `end` (a carried free end
 * moves). Never an assignment of the array or of a whole element, so a peer's
 * concurrent edit to any other field survives.
 */
function writePlan(
  arr: ElementArrayLike,
  plan: Extract<MovePlan, { ok: true }>,
) {
  const index = new Map<string, number>();
  for (let i = 0; i < arr.length; i++) index.set(String(arr[i].id), i);
  for (const el of plan.changed) {
    const i = index.get(el.id);
    if (i === undefined) continue;
    const target = arr[i];
    target.frame = { ...el.frame };
    if (el.type === 'connector') {
      target.start = { ...el.start };
      target.end = { ...el.end };
    }
  }
}

function requireEditPlan(
  plan: ReturnType<typeof planContentEdits>,
): Map<string, FieldWrite[]> {
  if (plan.ok) return plan.writes;
  const ids = plan.ids.join(', ');
  switch (plan.reason) {
    case 'not_found':
      throw new NotFoundException(`Element not found: ${ids}`);
    case 'duplicate':
      throw new BadRequestException(
        `An element is edited twice in one batch: ${ids}`,
      );
    case 'locked':
      throw new ConflictException(
        `Locked sections and their contents cannot be edited; unlock them first: ${ids}`,
      );
    default:
      throw new BadRequestException(plan.message ?? `Cannot edit: ${ids}`);
  }
}

/**
 * Land planned content edits as field writes on the live array: each one
 * assigns (or deletes) one short path under its element, never the whole
 * element, so a peer's concurrent edit to any other field survives.
 */
function writeFields(arr: ElementArrayLike, writes: Map<string, FieldWrite[]>) {
  for (let i = 0; i < arr.length; i++) {
    const list = writes.get(String(arr[i].id));
    if (!list) continue;
    for (const { path, value } of list) {
      let target = arr[i];
      for (const key of path.slice(0, -1)) {
        if (typeof target[key] !== 'object' || target[key] === null) {
          target[key] = {};
        }
        target = target[key] as Record<string, unknown>;
      }
      const last = path[path.length - 1];
      if (value === undefined) delete target[last];
      else target[last] = JSON.parse(JSON.stringify(value)) as unknown;
    }
  }
}

// --- request parsing ---------------------------------------------------------

interface StickyItem {
  text: string;
  color?: string;
  at?: Point;
}

type Near = string | Point | undefined;

function aimFor(
  near: Near,
  elements: readonly Element[],
  occupied: readonly Frame[],
  outer: { w: number; h: number },
): Point {
  if (typeof near === 'string') {
    const target = elements.find((el) => el.id === near);
    if (!target) throw new NotFoundException(`Element not found: ${near}`);
    return besideFrame(target.frame, outer, 'right');
  }
  if (near) return { x: near.x - outer.w / 2, y: near.y - outer.h / 2 };
  return besideContent(occupied);
}

function asObject(body: unknown, what: string): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException(`${what} must be a JSON object`);
  }
  return body as Record<string, unknown>;
}

function coord(value: unknown, name: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    Math.abs(value) > MAX_COORD
  ) {
    throw new BadRequestException(
      `'${name}' must be a finite number within ±${MAX_COORD}`,
    );
  }
  return value;
}

function size(value: unknown, name: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value <= 0 ||
    value > MAX_SIZE
  ) {
    throw new BadRequestException(
      `'${name}' must be a number in (0, ${MAX_SIZE}]`,
    );
  }
  return value;
}

function optionalSize(value: unknown, name: string): number | undefined {
  return value === undefined || value === null ? undefined : size(value, name);
}

function text(value: unknown, name: string, allowEmpty = true): string {
  if (typeof value !== 'string') {
    throw new BadRequestException(`'${name}' must be a string`);
  }
  if (!allowEmpty && value.trim().length === 0) {
    throw new BadRequestException(`'${name}' must not be empty`);
  }
  if (value.length > MAX_TEXT) {
    throw new BadRequestException(
      `'${name}' is longer than ${MAX_TEXT} characters`,
    );
  }
  return value;
}

function batch<T>(
  list: unknown[],
  name: string,
  each: (v: unknown, i: number) => T,
): T[] {
  if (list.length === 0)
    throw new BadRequestException(`'${name}' must not be empty`);
  if (list.length > MAX_BATCH) {
    throw new BadRequestException(
      `'${name}' holds more than ${MAX_BATCH} entries`,
    );
  }
  return list.map(each);
}

function optionalPoint(
  input: Record<string, unknown>,
  name: string,
): Point | undefined {
  const hasX = input.x !== undefined && input.x !== null;
  const hasY = input.y !== undefined && input.y !== null;
  if (!hasX && !hasY) return undefined;
  if (hasX !== hasY) {
    throw new BadRequestException(`${name}: give both 'x' and 'y', or neither`);
  }
  return { x: coord(input.x, 'x'), y: coord(input.y, 'y') };
}

function optionalColumns(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > 100
  ) {
    throw new BadRequestException("'columns' must be an integer from 1 to 100");
  }
  return value;
}

const HEX = /^#[0-9a-f]{6}$/i;

/** A sticky colour: a palette name (`yellow`) or any `#RRGGBB`. */
function stickyColor(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') {
    const named = STICKY_COLORS.find(
      (c) => c.name.toLowerCase() === value.trim().toLowerCase(),
    );
    if (named) return named.value;
    if (HEX.test(value.trim())) return value.trim().toUpperCase();
  }
  throw new BadRequestException(
    `'color' must be ${STICKY_COLORS.map((c) => c.name.toLowerCase()).join(' / ')} or #RRGGBB`,
  );
}

/** A section colour: a palette name or its fill hex — the body and border are a pair. */
function sectionColor(value: unknown): SectionColor | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    const found = SECTION_COLORS.find(
      (c) => c.name.toLowerCase() === v || c.fill.toLowerCase() === v,
    );
    if (found) return found;
  }
  throw new BadRequestException(
    `'color' must be one of ${SECTION_COLORS.map((c) => c.name.toLowerCase()).join(' / ')}`,
  );
}

function parseNear(value: unknown): Near {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string' && value.length > 0) return value;
  if (typeof value === 'object' && !Array.isArray(value)) {
    const point = optionalPoint(value as Record<string, unknown>, 'near');
    if (point) return point;
  }
  throw new BadRequestException("'near' must be an element id or { x, y }");
}

function parseStickiesBody(body: unknown): {
  items: StickyItem[];
  color?: string;
  near: Near;
  columns?: number;
} {
  if (Array.isArray(body)) {
    const items = batch(body, 'stickies', (v, i) => {
      const o = asObject(v, `stickies[${i}]`);
      return {
        text: text(o.text ?? '', `stickies[${i}].text`),
        color: stickyColor(o.color),
        at: optionalPoint(o, `stickies[${i}]`),
      };
    });
    return { items, near: undefined };
  }
  const o = asObject(body, 'Request body');
  if (!Array.isArray(o.texts)) {
    throw new BadRequestException(
      'Body must be an array of { text, color?, x?, y? } or { texts: [...], color?, near?, columns? }',
    );
  }
  const items = batch(o.texts, 'texts', (v, i) => ({
    text: text(v, `texts[${i}]`),
  }));
  return {
    items,
    color: stickyColor(o.color),
    near: parseNear(o.near),
    columns: optionalColumns(o.columns),
  };
}

function parseFrame(value: unknown): Frame | undefined {
  if (value === undefined || value === null) return undefined;
  const o = asObject(value, "'frame'");
  return {
    x: coord(o.x, 'frame.x'),
    y: coord(o.y, 'frame.y'),
    w: size(o.w, 'frame.w'),
    h: size(o.h, 'frame.h'),
    rotation: 0,
  };
}

function parseSectionBody(body: unknown): {
  title: string;
  elementIds?: string[];
  frame?: Frame;
  color?: SectionColor;
  grid: boolean;
  at?: Point;
  columns?: number;
} {
  const o = asObject(body, 'Request body');
  const title = text(o.title, 'title', false).trim();
  let elementIds: string[] | undefined;
  if (o.elementIds !== undefined && o.elementIds !== null) {
    if (!Array.isArray(o.elementIds)) {
      throw new BadRequestException(
        "'elementIds' must be an array of element ids",
      );
    }
    elementIds = batch(o.elementIds, 'elementIds', (v, i) => {
      if (typeof v !== 'string' || v.length === 0) {
        throw new BadRequestException(
          `'elementIds[${i}]' must be an element id`,
        );
      }
      return v;
    });
    if (new Set(elementIds).size !== elementIds.length) {
      throw new BadRequestException("'elementIds' names an element twice");
    }
  }
  const frame = parseFrame(o.frame);
  if (elementIds && frame) {
    throw new BadRequestException("Give 'elementIds' or 'frame', not both");
  }
  if (
    o.layout !== undefined &&
    o.layout !== null &&
    o.layout !== 'grid' &&
    o.layout !== 'wrap'
  ) {
    throw new BadRequestException(
      "'layout' must be 'wrap' (default) or 'grid'",
    );
  }
  const grid = o.layout === 'grid';
  if (grid && !elementIds) {
    throw new BadRequestException(
      "'layout': 'grid' arranges 'elementIds'; give them",
    );
  }
  const at =
    o.at === undefined || o.at === null
      ? undefined
      : optionalPoint(asObject(o.at, "'at'"), 'at');
  return {
    title,
    elementIds,
    frame,
    color: sectionColor(o.color),
    grid,
    at,
    columns: optionalColumns(o.columns),
  };
}

interface PartialMove {
  id: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

function parseEditsBody(body: unknown): {
  moves: PartialMove[];
  edits: ContentEdit[];
} {
  let list: unknown = body;
  if (!Array.isArray(list)) {
    const o = asObject(body, 'Request body');
    list = o.moves ?? o.edits;
    if (!Array.isArray(list)) {
      throw new BadRequestException(
        'Body must be an array of { id, x?, y?, w?, h?, text?, color? }',
      );
    }
  }
  const moves: PartialMove[] = [];
  const edits: ContentEdit[] = [];
  batch(list as unknown[], 'moves', (v, i) => {
    const o = asObject(v, `moves[${i}]`);
    if (typeof o.id !== 'string' || o.id.length === 0) {
      throw new BadRequestException(`'moves[${i}].id' must be an element id`);
    }
    const at = optionalPoint(o, `moves[${i}]`);
    const w = optionalSize(o.w, 'w');
    const h = optionalSize(o.h, 'h');
    const textValue =
      o.text === undefined || o.text === null
        ? undefined
        : text(o.text, `moves[${i}].text`);
    let color: string | undefined;
    if (o.color !== undefined && o.color !== null) {
      if (typeof o.color !== 'string' || o.color.trim().length === 0) {
        throw new BadRequestException(`'moves[${i}].color' must be a string`);
      }
      color = o.color;
    }
    if (at || w !== undefined || h !== undefined) {
      const move: PartialMove = { id: o.id };
      if (at) {
        move.x = at.x;
        move.y = at.y;
      }
      if (w !== undefined) move.w = w;
      if (h !== undefined) move.h = h;
      moves.push(move);
    }
    if (textValue !== undefined || color !== undefined) {
      edits.push({
        id: o.id,
        ...(textValue !== undefined ? { text: textValue } : {}),
        ...(color !== undefined ? { color } : {}),
      });
    }
    if (
      !at &&
      w === undefined &&
      h === undefined &&
      textValue === undefined &&
      color === undefined
    ) {
      throw new BadRequestException(
        `'moves[${i}]' changes nothing: give x and y, w / h, text or color`,
      );
    }
  });
  return { moves, edits };
}

function parseIdsQuery(value: unknown): string[] {
  const raw = Array.isArray(value) ? value.join(',') : value;
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestException(
      "'ids' must be a comma-separated list of element ids",
    );
  }
  return batch(
    raw
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
    'ids',
    (v) => v as string,
  );
}

function optionalHex(value: unknown, name: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string' && HEX.test(value.trim())) {
    return value.trim().toUpperCase();
  }
  throw new BadRequestException(`'${name}' must be #RRGGBB`);
}

function optionalFontSize(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < MIN_FONT ||
    value > MAX_FONT
  ) {
    throw new BadRequestException(
      `'fontSize' must be a number from ${MIN_FONT} to ${MAX_FONT}`,
    );
  }
  return value;
}

function optionalBool(value: unknown, name: string): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') {
    throw new BadRequestException(`'${name}' must be a boolean`);
  }
  return value;
}

interface ShapeItem {
  kind: AgentShapeKind;
  text?: string;
  at?: Point;
  w: number;
  h: number;
  color?: string;
  borderColor?: string;
  textColor?: string;
  fontSize?: number;
  bold?: boolean;
}

function parseShapesBody(body: unknown): {
  items: ShapeItem[];
  near: Near;
  columns?: number;
} {
  let list: unknown = body;
  let near: Near;
  let columns: number | undefined;
  if (!Array.isArray(list)) {
    const o = asObject(body, 'Request body');
    list = o.shapes;
    if (!Array.isArray(list)) {
      throw new BadRequestException(
        'Body must be { shapes: [{ kind, text?, x?, y?, w?, h?, color? }], near?, columns? }',
      );
    }
    near = parseNear(o.near);
    columns = optionalColumns(o.columns);
  }
  const items = batch(list as unknown[], 'shapes', (v, i) => {
    const o = asObject(v, `shapes[${i}]`);
    const kind = o.kind ?? 'rect';
    if (!AGENT_SHAPE_KINDS.includes(kind as AgentShapeKind)) {
      throw new BadRequestException(
        `'shapes[${i}].kind' must be one of ${AGENT_SHAPE_KINDS.join(' / ')}`,
      );
    }
    let color: string | undefined;
    if (o.color !== undefined && o.color !== null) {
      color =
        typeof o.color === 'string' ? resolveFillColor(o.color) : undefined;
      if (!color) {
        throw new BadRequestException(
          `'shapes[${i}].color' must be ${STICKY_COLORS.map((c) => c.name.toLowerCase()).join(' / ')} or #RRGGBB`,
        );
      }
    }
    return {
      kind: kind as AgentShapeKind,
      text:
        o.text === undefined || o.text === null
          ? undefined
          : text(o.text, `shapes[${i}].text`),
      at: optionalPoint(o, `shapes[${i}]`),
      w: optionalSize(o.w, 'w') ?? DEFAULT_SHAPE_SIZE.w,
      h: optionalSize(o.h, 'h') ?? DEFAULT_SHAPE_SIZE.h,
      color,
      borderColor: optionalHex(o.borderColor, `shapes[${i}].borderColor`),
      textColor: optionalHex(o.textColor, `shapes[${i}].textColor`),
      fontSize: optionalFontSize(o.fontSize),
      bold: optionalBool(o.bold, `shapes[${i}].bold`),
    };
  });
  return { items, near, columns };
}

const ARROWS = ['none', 'end', 'both'] as const;
const ROUTINGS = ['straight', 'elbow', 'curved'] as const;

function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  name: string,
): T | undefined {
  if (value === undefined || value === null) return undefined;
  if (!allowed.includes(value as T)) {
    throw new BadRequestException(
      `'${name}' must be one of ${allowed.join(' / ')}`,
    );
  }
  return value as T;
}

function parseConnectorsBody(
  body: unknown,
): { from: string; to: string; opts: AgentConnectorOptions }[] {
  let list: unknown = body;
  if (!Array.isArray(list)) {
    const o = asObject(body, 'Request body');
    list = o.connectors;
    if (!Array.isArray(list)) {
      throw new BadRequestException(
        'Body must be { connectors: [{ from, to, label?, arrows?, routing? }] }',
      );
    }
  }
  return batch(list as unknown[], 'connectors', (v, i) => {
    const o = asObject(v, `connectors[${i}]`);
    for (const end of ['from', 'to'] as const) {
      if (typeof o[end] !== 'string' || o[end].length === 0) {
        throw new BadRequestException(
          `'connectors[${i}].${end}' must be an element id`,
        );
      }
    }
    const opts: AgentConnectorOptions = {};
    if (o.label !== undefined && o.label !== null) {
      opts.label = text(o.label, `connectors[${i}].label`);
    }
    const arrows = oneOf(o.arrows, ARROWS, `connectors[${i}].arrows`);
    if (arrows) opts.arrows = arrows;
    const arrowhead = oneOf(
      o.arrowhead,
      ARROWHEAD_KINDS,
      `connectors[${i}].arrowhead`,
    );
    if (arrowhead) opts.arrowhead = arrowhead;
    const routing = oneOf(o.routing, ROUTINGS, `connectors[${i}].routing`);
    if (routing) opts.routing = routing;
    const color = optionalHex(o.color, `connectors[${i}].color`);
    if (color) opts.color = color;
    const dashed = optionalBool(o.dashed, `connectors[${i}].dashed`);
    if (dashed) opts.dashed = true;
    return { from: o.from as string, to: o.to as string, opts };
  });
}

const SIDES: readonly Side[] = ['right', 'left', 'below', 'above'];

function parseTextBody(body: unknown): {
  text: string;
  at?: Point;
  w?: number;
  fontSize?: number;
  bold?: boolean;
  near?: string;
  side?: Side;
  color?: string;
} {
  const o = asObject(body, 'Request body');
  const out: ReturnType<typeof parseTextBody> = {
    text: text(o.text, 'text', false),
    at: optionalPoint(o, 'text'),
    w: optionalSize(o.w, 'w'),
    color: optionalHex(o.color, 'color'),
  };
  if (o.fontSize !== undefined && o.fontSize !== null) {
    if (
      typeof o.fontSize !== 'number' ||
      !Number.isFinite(o.fontSize) ||
      o.fontSize < MIN_FONT ||
      o.fontSize > MAX_FONT
    ) {
      throw new BadRequestException(
        `'fontSize' must be a number from ${MIN_FONT} to ${MAX_FONT}`,
      );
    }
    out.fontSize = o.fontSize;
  }
  if (o.bold !== undefined && o.bold !== null) {
    if (typeof o.bold !== 'boolean')
      throw new BadRequestException("'bold' must be a boolean");
    out.bold = o.bold;
  }
  if (o.near !== undefined && o.near !== null) {
    if (typeof o.near !== 'string' || o.near.length === 0) {
      throw new BadRequestException("'near' must be an element id");
    }
    out.near = o.near;
  }
  if (o.side !== undefined && o.side !== null) {
    if (!SIDES.includes(o.side as Side)) {
      throw new BadRequestException(
        `'side' must be one of ${SIDES.join(' / ')}`,
      );
    }
    out.side = o.side as Side;
  }
  if (out.at && out.near) {
    throw new BadRequestException("Give 'x'/'y' or 'near', not both");
  }
  return out;
}
