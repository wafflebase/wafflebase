import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { DocumentService } from '../../document/document.service';
import { YorkieService } from '../../yorkie/yorkie.service';
import { YORKIE_DOC_KEY_PREFIXES } from '../../yorkie/yorkie-doc-key';
import { SlidesYorkieRoot, readSlidesRoot } from '../../yorkie/slides-tree';
import {
  LayoutSummary,
  SlideArrayLike,
  SlideOpResult,
  addSlide,
  applySlideChange,
  deleteSlide,
  duplicateSlide,
  listLayouts,
  moveSlide,
} from '../../yorkie/slide-ops';
import {
  BUILT_IN_LAYOUTS,
  SLIDE_WIDTH,
  bandSlidesDocumentNumerics,
  deckSlideHeight,
  lintSlides,
} from '@wafflebase/slides';
import type { Finding, LintRuleId } from '@wafflebase/slides';
import type { Block } from '@wafflebase/docs';
import {
  MAX_ELEMENT_TEXT_LENGTH,
  blocksToPlainText,
  textToNotes,
  writeSlideNotes,
} from '../../yorkie/slide-elements';

/** Every rule `lintSlides` runs; `?rules=` narrows to a subset. */
const LINT_RULES: readonly LintRuleId[] = [
  'overflow',
  'out-of-bounds',
  'overlap',
  'contrast',
  'min-font',
  'edge-margin',
  'token-wrap',
  'empty-region',
  'inset-inconsistent',
];

/** A lint finding with the 1-based slide number the other routes use. */
export type SlideLintFinding = Finding & { slide: number };

const SLIDES_KEY_PREFIX = YORKIE_DOC_KEY_PREFIXES.slides;

/**
 * Per-slide editing and the layout catalog for a `slides` document.
 *
 * `PUT .../content` can replace a whole deck, and that is all the API offered
 * before this controller: adding a slide meant reading the deck, hand-building
 * a slide with placeholder elements seeded from the master's styles, and
 * writing the entire document back — with every concurrent edit in between
 * lost. These four verbs instead land a **single granular change** on
 * `root.slides` (one `splice`, or the CRDT array's in-place reorder for a
 * move), so a collaborator's concurrent edit to any other slide survives; and
 * the layout list is what makes `layoutId` guessable rather than folklore.
 *
 * Positions are 1-based, matching the row/column endpoints, and out-of-range
 * values clamp rather than fail: "put it at the end" is a legitimate thing to
 * mean by a number past the end.
 */
@Controller('api/v1/workspaces/:workspaceId/documents/:documentId')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
export class ApiV1SlidesController {
  constructor(
    private readonly documentService: DocumentService,
    private readonly yorkieService: YorkieService,
  ) {}

  private async assertSlidesDocument(workspaceId: string, documentId: string) {
    const meta = await this.documentService.getDocumentOrThrow({
      id: documentId,
      workspaceId,
    });
    if (meta.type !== 'slides') {
      throw new BadRequestException(
        `Slide operations are only available on slides documents; ` +
          `"${documentId}" is a "${meta.type}" document.`,
      );
    }
    return meta;
  }

  @Get('layouts')
  async layouts(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
  ): Promise<{
    layouts: LayoutSummary[];
    slideWidth: number;
    slideHeight: number;
  }> {
    await this.assertSlidesDocument(workspaceId, documentId);
    return this.yorkieService.withDocument<
      { layouts: LayoutSummary[]; slideWidth: number; slideHeight: number },
      SlidesYorkieRoot
    >(
      documentId,
      (doc) => {
        const deck = readSlidesRoot(doc.getRoot());
        // The coordinate system element frames are in: a fixed 1920 width
        // and a per-deck height (1080 for 16:9, 1440 for a 4:3 import).
        return {
          layouts: listLayouts(deck, BUILT_IN_LAYOUTS),
          slideWidth: SLIDE_WIDTH,
          slideHeight: deckSlideHeight(deck.meta ?? {}),
        };
      },
      { docKeyPrefix: SLIDES_KEY_PREFIX, syncMode: 'readonly' },
    );
  }

  /**
   * The deck's slide-lint findings (docs/design/slides/slides-lint.md): text
   * overflowing its box, elements off the slide or covering each other, low
   * contrast, tiny fonts. The same deterministic, font-free checks as
   * `wafflebase slides lint`; advice, not errors. `?slide=` (1-based) narrows
   * to one slide, `?rules=` to a comma-separated subset.
   */
  @Get('lint')
  async lint(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Query('slide') slideParam?: string,
    @Query('rules') rulesParam?: string,
  ): Promise<{ findings: SlideLintFinding[] }> {
    const slide = parseSlideNumber(slideParam);
    const rules = parseRules(rulesParam);
    await this.assertSlidesDocument(workspaceId, documentId);
    return this.yorkieService.withDocument<
      { findings: SlideLintFinding[] },
      SlidesYorkieRoot
    >(
      documentId,
      (doc) => {
        const deck = bandSlidesDocumentNumerics(readSlidesRoot(doc.getRoot()));
        if (slide !== undefined && slide > deck.slides.length) {
          throw new NotFoundException(
            `Slide ${slide} not found; the deck has ${deck.slides.length}`,
          );
        }
        const findings = lintSlides(deck, rules ? { rules } : {})
          .filter((f) => slide === undefined || f.slideIndex === slide - 1)
          .map((f) => ({ ...f, slide: f.slideIndex + 1 }));
        return { findings };
      },
      { docKeyPrefix: SLIDES_KEY_PREFIX, syncMode: 'readonly' },
    );
  }

  /**
   * Replace one slide's speaker notes with `text`, one paragraph per line;
   * empty text clears them. Writes that slide's `notes` field alone, so a
   * concurrent edit to its elements, or to any other slide, survives.
   */
  @Put('slides/:slideId/notes')
  async setNotes(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('slideId') slideId: string,
    @Body() body: unknown,
  ): Promise<{ id: string; notes: string }> {
    await this.assertSlidesDocument(workspaceId, documentId);
    const input = asObject(body);
    const text = input.text;
    if (typeof text !== 'string') {
      throw new BadRequestException("'text' must be a string");
    }
    if (text.length > MAX_ELEMENT_TEXT_LENGTH) {
      throw new BadRequestException(
        `'text' must be at most ${MAX_ELEMENT_TEXT_LENGTH} characters`,
      );
    }
    return this.yorkieService.withDocument<
      { id: string; notes: string },
      SlidesYorkieRoot
    >(
      documentId,
      (doc) => {
        const deck = bandSlidesDocumentNumerics(readSlidesRoot(doc.getRoot()));
        const slide = deck.slides.find((s) => s.id === slideId);
        if (!slide) throw new NotFoundException('Slide not found');
        const notes: Block[] = textToNotes(
          text,
          Array.isArray(slide.notes) ? slide.notes : [],
        );
        doc.update((root) => {
          writeSlideNotes(
            (root.slides ?? []) as unknown as Parameters<
              typeof writeSlideNotes
            >[0],
            slideId,
            notes,
          );
        });
        return { id: slideId, notes: blocksToPlainText(notes) };
      },
      { docKeyPrefix: SLIDES_KEY_PREFIX },
    );
  }

  @Post('slides')
  async add(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ) {
    await this.assertSlidesDocument(workspaceId, documentId);
    const input = asObject(body);
    const layoutId =
      input.layoutId === undefined ? 'blank' : requireString(input, 'layoutId');
    const index = optionalPosition(input.index);

    return this.apply(documentId, (document) =>
      addSlide(document, layoutId, index),
    );
  }

  @Post('slides/:slideId/duplicate')
  async duplicate(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('slideId') slideId: string,
  ) {
    await this.assertSlidesDocument(workspaceId, documentId);
    return this.apply(documentId, (document) =>
      duplicateSlide(document, slideId),
    );
  }

  @Post('slides/:slideId/move')
  async move(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('slideId') slideId: string,
    @Body() body: unknown,
  ) {
    await this.assertSlidesDocument(workspaceId, documentId);
    const index = optionalPosition(asObject(body).index);
    if (index === undefined) {
      throw new BadRequestException("'index' must be a positive integer");
    }
    return this.apply(documentId, (document) =>
      moveSlide(document, slideId, index),
    );
  }

  @Delete('slides/:slideId')
  async remove(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('slideId') slideId: string,
  ) {
    await this.assertSlidesDocument(workspaceId, documentId);
    return this.apply(documentId, (document) => deleteSlide(document, slideId));
  }

  /**
   * Read the deck, decide one slide operation, and land it on `root.slides`
   * as a **granular** change.
   *
   * The operation runs *outside* `doc.update` on a detached copy of the deck,
   * so a failure (an unknown slide id) leaves the document untouched instead
   * of half-edited. What is then written is a single `splice` — or, for a move,
   * the CRDT array's own in-place reorder — never an assignment of a whole
   * array: `root.slides = <array>` is last-write-wins across the entire deck,
   * so it would discard any element or text edit a collaborator committed
   * between the read and the write, which is precisely the lost update these
   * verbs exist to avoid. See `slide-ops.ts#applySlideChange`.
   */
  private async apply(
    documentId: string,
    op: (document: ReturnType<typeof readSlidesRoot>) => SlideOpResult,
  ): Promise<{ id?: string; index?: number; slideCount: number }> {
    return this.yorkieService.withDocument<
      { id?: string; index?: number; slideCount: number },
      SlidesYorkieRoot
    >(
      documentId,
      (doc) => {
        // Banded before the op runs, for the reason the frontend store bands
        // `resolveMasterAndTheme()`: `addSlide` seeds a new slide's
        // placeholders from the master's `placeholderStyles` and the layout's
        // placeholder specs, both of which any collaborator can write and
        // neither of which passes through a codec. Unbanded, this writer
        // *commits* a peer's `fontSize: 1e9` into the real blocks it splices
        // onto `root.slides`, where a reader's band can only hide it. Nothing
        // else is written by banding: on a live root `readSlidesRoot` returns
        // a plain snapshot parsed out of the proxies, and the update below
        // writes only `result.change`.
        const result = op(
          bandSlidesDocumentNumerics(readSlidesRoot(doc.getRoot())),
        );
        if (!result.ok) {
          if (result.reason === 'not_found') {
            throw new NotFoundException('Slide not found');
          }
          throw new ConflictException(
            'A presentation must keep at least one slide; delete the document ' +
              'instead of its last slide.',
          );
        }
        let index: number | undefined;
        let slideCount = 0;
        doc.update((root) => {
          if (!root.slides) root.slides = [];
          const slides = root.slides as unknown as SlideArrayLike;
          index = applySlideChange(slides, result.change);
          slideCount = slides.length;
        });
        return { id: result.id, index, slideCount };
      },
      { docKeyPrefix: SLIDES_KEY_PREFIX },
    );
  }
}

function asObject(body: unknown): Record<string, unknown> {
  if (body === undefined || body === null) return {};
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Request body must be a JSON object');
  }
  return body as Record<string, unknown>;
}

function requireString(input: Record<string, unknown>, key: string): string {
  const value = input[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BadRequestException(`'${key}' must be a non-empty string`);
  }
  return value.trim();
}

function parseSlideNumber(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === '') return undefined;
  const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new BadRequestException(
      "'slide' must be a positive integer (1 = first slide)",
    );
  }
  return n;
}

function parseRules(raw: string | undefined): LintRuleId[] | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const rules = raw
    .split(',')
    .map((r) => r.trim())
    .filter(Boolean);
  const unknown = rules.filter((r) => !LINT_RULES.includes(r as LintRuleId));
  if (unknown.length > 0) {
    throw new BadRequestException(
      `Unknown lint rule(s): ${unknown.join(', ')}. ` +
        `Known: ${LINT_RULES.join(', ')}`,
    );
  }
  return rules as LintRuleId[];
}

function optionalPosition(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new BadRequestException(
      "'index' must be a positive integer (1 = first slide)",
    );
  }
  return value;
}
