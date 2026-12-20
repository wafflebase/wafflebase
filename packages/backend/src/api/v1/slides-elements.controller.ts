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
import { VALID_IMAGE_ID_PATTERN } from '../../image/image.constants';
import { configuredPublicApiUrl } from '../../oauth/oauth-config';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { DocumentService } from '../../document/document.service';
import { YorkieService } from '../../yorkie/yorkie.service';
import { YORKIE_DOC_KEY_PREFIXES } from '../../yorkie/yorkie-doc-key';
import { SlidesYorkieRoot, readSlidesRoot } from '../../yorkie/slides-tree';
import {
  ADDABLE_SHAPE_KINDS,
  AddableShapeKind,
  MAX_ELEMENT_TEXT_LENGTH,
  NewElementSpec,
  NewFrame,
  NewTextStyle,
  SlideElementSummary,
  buildElementInit,
  findSlideElement,
  pushSlideElement,
  listSlideElements,
  summarizeElement,
  textTargetKind,
  textToBlocks,
  writeElementBlocks,
} from '../../yorkie/slide-elements';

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
   * Add a text box, shape or image on top of the slide's other elements.
   * The frame (`x`, `y`, `width`, `height`) is in slide coordinates: the
   * slide is 1920 wide and `meta.slideHeight` tall (1080 for 16:9). An
   * image is either a workspace image (`imageId`, from `POST …/images`) or
   * an `https` URL (`src`). One `push` onto the slide's `elements`, so
   * concurrent edits to its other elements survive.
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
   * size and color. 400 for an element that holds no text (an image, a
   * table, a connector); 404 for an unknown slide or element.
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
        const blocks = textToBlocks(text, current ?? []);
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

/** Coordinates and sizes past this are a mistake, not a layout. */
const MAX_COORDINATE = 20_000;
const MAX_NEW_FONT_SIZE = 400;
const MAX_ALT_LENGTH = 1_000;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const ALIGNMENTS = ['left', 'center', 'right'] as const;

function readNewElement(body: unknown, workspaceId: string): NewElementSpec {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Request body must be a JSON object');
  }
  const input = body as Record<string, unknown>;
  const frame = readFrame(input);
  switch (input.type) {
    case 'text':
      return {
        type: 'text',
        frame,
        text: readText(input),
        ...readTextStyle(input),
      };
    case 'shape': {
      const shape = input.shape ?? 'rect';
      if (!ADDABLE_SHAPE_KINDS.includes(shape as AddableShapeKind)) {
        throw new BadRequestException(
          `'shape' must be one of: ${ADDABLE_SHAPE_KINDS.join(', ')}`,
        );
      }
      return {
        type: 'shape',
        frame,
        shape: shape as AddableShapeKind,
        ...(input.text !== undefined ? { text: readText(input) } : {}),
        ...(input.fill !== undefined ? { fill: readColor(input, 'fill') } : {}),
        ...readTextStyle(input),
      };
    }
    case 'image': {
      const alt = input.alt;
      if (
        alt !== undefined &&
        (typeof alt !== 'string' || alt.length > MAX_ALT_LENGTH)
      ) {
        throw new BadRequestException(
          `'alt' must be a string of at most ${MAX_ALT_LENGTH} characters`,
        );
      }
      return {
        type: 'image',
        frame,
        src: readImageSrc(input, workspaceId),
        ...(alt ? { alt } : {}),
      };
    }
    default:
      throw new BadRequestException(
        "'type' must be one of: text, shape, image",
      );
  }
}

function readFrame(input: Record<string, unknown>): NewFrame {
  const num = (key: string, min: number) => {
    const value = input[key];
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < min ||
      value > MAX_COORDINATE
    ) {
      throw new BadRequestException(
        `'${key}' must be a number from ${min} to ${MAX_COORDINATE}`,
      );
    }
    return value;
  };
  const w = num('width', 1);
  const h = num('height', 1);
  return { x: num('x', -MAX_COORDINATE), y: num('y', -MAX_COORDINATE), w, h };
}

function readTextStyle(input: Record<string, unknown>): NewTextStyle {
  const style: NewTextStyle = {};
  const { fontSize, bold, align } = input;
  if (fontSize !== undefined) {
    if (
      typeof fontSize !== 'number' ||
      !Number.isFinite(fontSize) ||
      fontSize < 1 ||
      fontSize > MAX_NEW_FONT_SIZE
    ) {
      throw new BadRequestException(
        `'fontSize' must be a number from 1 to ${MAX_NEW_FONT_SIZE}`,
      );
    }
    style.fontSize = fontSize;
  }
  if (bold !== undefined) {
    if (typeof bold !== 'boolean') {
      throw new BadRequestException("'bold' must be a boolean");
    }
    style.bold = bold;
  }
  if (input.color !== undefined) style.color = readColor(input, 'color');
  if (align !== undefined) {
    if (!ALIGNMENTS.includes(align as (typeof ALIGNMENTS)[number])) {
      throw new BadRequestException(
        `'align' must be one of: ${ALIGNMENTS.join(', ')}`,
      );
    }
    style.align = align as NewTextStyle['align'];
  }
  return style;
}

function readColor(input: Record<string, unknown>, key: string): string {
  const value = input[key];
  if (typeof value !== 'string' || !HEX_COLOR.test(value)) {
    throw new BadRequestException(`'${key}' must be a #RRGGBB color`);
  }
  return value;
}

/**
 * Exactly one of `imageId` (a workspace image) or `src` (an https URL;
 * anything else — `http:`, `javascript:`, a multi-megabyte `data:` URI — is
 * refused).
 *
 * A workspace image is stored as the editor stores one (`resolveImageUrl`):
 * the upload's path on the API's public base URL, because in production the
 * frontend and the API are different origins and a relative path would
 * resolve against the frontend. With no public API URL configured (local,
 * same-origin) the path stays relative, as the editor's does.
 */
function readImageSrc(
  input: Record<string, unknown>,
  workspaceId: string,
): string {
  const { imageId, src } = input;
  if ((imageId === undefined) === (src === undefined)) {
    throw new BadRequestException(
      "An image needs exactly one of 'imageId' or 'src'",
    );
  }
  if (imageId !== undefined) {
    if (typeof imageId !== 'string' || !VALID_IMAGE_ID_PATTERN.test(imageId)) {
      throw new BadRequestException("'imageId' is not a valid image id");
    }
    const path = `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/images/${imageId}`;
    return `${configuredPublicApiUrl() ?? ''}${path}`;
  }
  let url: URL | undefined;
  try {
    url =
      typeof src === 'string' && src.length <= 2048 ? new URL(src) : undefined;
  } catch {
    url = undefined;
  }
  if (!url || url.protocol !== 'https:') {
    throw new BadRequestException("'src' must be an https URL");
  }
  return url.toString();
}

function readText(body: unknown): string {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Request body must be a JSON object');
  }
  const text = (body as Record<string, unknown>).text;
  if (typeof text !== 'string') {
    throw new BadRequestException("'text' must be a string");
  }
  if (text.length > MAX_ELEMENT_TEXT_LENGTH) {
    throw new BadRequestException(
      `'text' must be at most ${MAX_ELEMENT_TEXT_LENGTH} characters`,
    );
  }
  return text;
}
