import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { bandSlidesDocumentNumerics, generateId } from '@wafflebase/slides';
import type { Element, Slide } from '@wafflebase/slides';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { DocumentService } from '../../document/document.service';
import { YorkieService } from '../../yorkie/yorkie.service';
import { YORKIE_DOC_KEY_PREFIXES } from '../../yorkie/yorkie-doc-key';
import { SlidesYorkieRoot, readSlidesRoot } from '../../yorkie/slides-tree';
import {
  SlideElementSummary,
  buildElementInit,
  findSlideElement,
  formatTextToBlocks,
  pushSlideElement,
  listSlideElements,
  summarizeElement,
  textTargetKind,
  writeElementBlocks,
} from '../../yorkie/slide-elements';
import {
  asObject,
  readFormat,
  readNewElement,
  readText,
} from './slides-element-input';

const SLIDES_KEY_PREFIX = YORKIE_DOC_KEY_PREFIXES.slides;

/**
 * Element-level reads and text edits on one slide of a `slides` document
 * (docs/design/remote-mcp.md § Granular edit routes).
 *
 * The list reports each element's id, kind, frame and plain text, so an agent
 * can find "the title" without parsing the whole deck; the patch replaces the
 * text of exactly one text-bearing element (a text box or a shape's body). It
 * writes that element's `blocks` field and nothing else — the same per-field
 * commit the editor makes on blur — so a collaborator's concurrent edit to
 * any other element, or to another field of this one, survives.
 */
@Controller(
  'api/v1/workspaces/:workspaceId/documents/:documentId/slides/:slideId/elements',
)
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
export class ApiV1SlidesElementsController {
  constructor(
    private readonly documentService: DocumentService,
    private readonly yorkieService: YorkieService,
  ) {}

  @Get()
  async list(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('slideId') slideId: string,
  ): Promise<{ elements: SlideElementSummary[] }> {
    await this.assertSlidesDocument(workspaceId, documentId);
    const elements = await this.yorkieService.withDocument<
      SlideElementSummary[],
      SlidesYorkieRoot
    >(
      documentId,
      (doc) => listSlideElements(findSlide(readDeck(doc.getRoot()), slideId)),
      { docKeyPrefix: SLIDES_KEY_PREFIX, syncMode: 'readonly' },
    );
    return { elements };
  }

  /**
   * Add a text box, shape, image or table on top of the slide's other
   * elements. The frame (`x`, `y`, `width`, `height`) is in slide
   * coordinates: the slide is 1920 wide and `meta.slideHeight` tall (1080
   * for 16:9). An image is either a workspace image (`imageId`, from
   * `POST …/images`) or an `https` URL (`src`). Text is plain unless
   * `format: 'markdown'`; a table takes `rows` (see `readTable`) and sizes
   * its own height. One `push` onto the slide's `elements`, so concurrent
   * edits to its other elements survive.
   */
  @Post()
  async add(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('slideId') slideId: string,
    @Body() body: unknown,
  ): Promise<SlideElementSummary> {
    await this.assertSlidesDocument(workspaceId, documentId);
    const spec = readNewElement(body, workspaceId);
    return this.yorkieService.withDocument<
      SlideElementSummary,
      SlidesYorkieRoot
    >(
      documentId,
      (doc) => {
        findSlide(readDeck(doc.getRoot()), slideId);
        const element = { ...buildElementInit(spec), id: generateId() };
        doc.update((root) => {
          pushSlideElement(
            (root.slides ?? []) as unknown as Parameters<
              typeof pushSlideElement
            >[0],
            slideId,
            element as Element,
          );
        });
        return summarizeElement(element as Element);
      },
      { docKeyPrefix: SLIDES_KEY_PREFIX },
    );
  }

  /**
   * Replace one element's text. Each line of `text` becomes a paragraph
   * styled like the element's current first run, so a title keeps its font,
   * size and color; with `format: 'markdown'` the lines may also be bullets
   * or numbered items and carry bold, italic and colour. 400 for an element
   * that holds no text (an image, a table, a connector); 404 for an unknown
   * slide or element.
   */
  @Patch(':elementId')
  async setText(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('slideId') slideId: string,
    @Param('elementId') elementId: string,
    @Body() body: unknown,
  ): Promise<SlideElementSummary> {
    await this.assertSlidesDocument(workspaceId, documentId);
    const text = readText(body);
    const format = readFormat(asObject(body));
    return this.yorkieService.withDocument<
      SlideElementSummary,
      SlidesYorkieRoot
    >(
      documentId,
      (doc) => {
        // Decided on a banded plain snapshot before anything is written, so
        // an unknown id or a text-less element leaves the document untouched;
        // banded so a peer's poisoned font size in the first run is not
        // committed into every new line (the band `slides.controller.ts`
        // applies before seeding a slide).
        const slide = findSlide(readDeck(doc.getRoot()), slideId);
        const hit = findSlideElement(slide, elementId);
        if (!hit) throw new NotFoundException('Element not found');
        const { element, parentId } = hit;
        const kind = textTargetKind(element);
        if (!kind) {
          throw new BadRequestException(
            `Element "${elementId}" is a "${element.type}" element, which ` +
              'holds no text; only text and shape elements can be set.',
          );
        }
        const current =
          element.type === 'text'
            ? (element.data?.blocks ?? [])
            : element.type === 'shape'
              ? element.data?.text?.blocks
              : undefined;
        // Like the editor, a shape nobody typed into keeps no body when it
        // would stay empty.
        if (current === undefined && text === '') {
          return summarizeElement(element, parentId);
        }
        const blocks = formatTextToBlocks(text, current ?? [], format);
        doc.update((root) => {
          writeElementBlocks(
            (root.slides ?? []) as unknown as Parameters<
              typeof writeElementBlocks
            >[0],
            slideId,
            elementId,
            blocks,
          );
        });
        const updated =
          element.type === 'text'
            ? { ...element, data: { ...element.data, blocks } }
            : element.type === 'shape'
              ? {
                  ...element,
                  data: {
                    ...element.data,
                    text: { ...(element.data?.text ?? {}), blocks },
                  },
                }
              : element;
        return summarizeElement(updated, parentId);
      },
      { docKeyPrefix: SLIDES_KEY_PREFIX },
    );
  }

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
}

function readDeck(root: SlidesYorkieRoot) {
  return bandSlidesDocumentNumerics(readSlidesRoot(root));
}

function findSlide(deck: { slides: Slide[] }, slideId: string): Slide {
  const slide = deck.slides.find((s) => s.id === slideId);
  if (!slide) throw new NotFoundException('Slide not found');
  return slide;
}
