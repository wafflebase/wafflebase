import {
  ArgumentMetadata,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import yorkie, { Document as YorkieDocument } from '@yorkie-js/sdk';
import { DEFAULT_BLOCK_STYLE } from '@wafflebase/docs';
import {
  ApiV1DocsEditController,
  MAX_INSERT_BLOCKS,
} from './docs-edit.controller';
import {
  ApiV1AppendNoteDto,
  ApiV1InsertDocsBlocksDto,
  ApiV1ReplaceTextDto,
} from './docs-edit.dto';
import { DocumentService } from '../../document/document.service';
import { YorkieService } from '../../yorkie/yorkie.service';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import {
  DocsYorkieRoot,
  readDocsRoot,
  writeDocsRoot,
} from '../../yorkie/docs-tree';
import {
  NoteYorkieRoot,
  readNoteRoot,
  writeNoteRoot,
} from '../../yorkie/note-content';
import type { DocsBlock } from '../../yorkie/yorkie.types';

function para(id: string, text: string, bold = false): DocsBlock {
  return {
    id,
    type: 'paragraph',
    inlines: [{ text, style: bold ? { bold: true } : {} }],
    style: { ...DEFAULT_BLOCK_STYLE },
  };
}

describe('ApiV1DocsEditController', () => {
  let controller: ApiV1DocsEditController;
  let documentService: { getDocumentOrThrow: jest.Mock };
  let yorkieService: { withDocument: jest.Mock };
  let docsDoc: YorkieDocument<DocsYorkieRoot>;
  let noteDoc: YorkieDocument<NoteYorkieRoot>;

  const asType = (type: string) =>
    documentService.getDocumentOrThrow.mockResolvedValue({
      id: 'd1',
      workspaceId: 'ws-1',
      type,
    });
  const readDocs = () => readDocsRoot(docsDoc.getRoot());
  const readNote = () => readNoteRoot(noteDoc.getRoot()).content;

  beforeEach(async () => {
    docsDoc = new yorkie.Document<DocsYorkieRoot>(`edit-doc-${Math.random()}`);
    docsDoc.update((root) =>
      writeDocsRoot(root, {
        blocks: [para('a', 'Hello world'), para('b', 'Second', true)],
      }),
    );
    noteDoc = new yorkie.Document<NoteYorkieRoot>(`edit-note-${Math.random()}`);
    noteDoc.update((root) => writeNoteRoot(root, { content: '# Note' }));

    documentService = { getDocumentOrThrow: jest.fn() };
    // Run the callback against an in-memory document, so the tests exercise
    // the real tree edits rather than a stub.
    yorkieService = {
      withDocument: jest.fn(
        (
          _id: string,
          cb: (doc: unknown) => unknown,
          opts?: { docKeyPrefix?: string },
        ) =>
          Promise.resolve(
            cb(opts?.docKeyPrefix === 'note-' ? noteDoc : docsDoc),
          ),
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ApiV1DocsEditController],
      providers: [
        { provide: DocumentService, useValue: documentService },
        { provide: YorkieService, useValue: yorkieService },
      ],
    })
      .overrideGuard(CombinedAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(WorkspaceScopeGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(ApiV1DocsEditController);
  });

  it('mounts the v1 guards, including the write-scope guard', () => {
    const guards: unknown[] =
      (Reflect.getMetadata(
        '__guards__',
        ApiV1DocsEditController,
      ) as unknown[]) ?? [];
    expect(guards).toEqual([
      CombinedAuthGuard,
      WorkspaceScopeGuard,
      ApiKeyWriteScopeGuard,
    ]);
  });

  describe('GET content/blocks', () => {
    it('lists body blocks with ids and plain text', async () => {
      asType('doc');
      await expect(controller.listBlocks('ws-1', 'd1')).resolves.toEqual({
        blocks: [
          { id: 'a', type: 'paragraph', text: 'Hello world' },
          { id: 'b', type: 'paragraph', text: 'Second' },
        ],
      });
      expect(documentService.getDocumentOrThrow).toHaveBeenCalledWith({
        id: 'd1',
        workspaceId: 'ws-1',
      });
      expect(yorkieService.withDocument).toHaveBeenCalledWith(
        'd1',
        expect.any(Function),
        {
          docKeyPrefix: 'doc-',
          syncMode: 'readonly',
        },
      );
    });

    it('rejects a non-doc document with 400', async () => {
      asType('note');
      await expect(controller.listBlocks('ws-1', 'd1')).rejects.toThrow(
        BadRequestException,
      );
      expect(yorkieService.withDocument).not.toHaveBeenCalled();
    });

    it('rejects a tabId (docs have no tabs) with 400', async () => {
      asType('doc');
      await expect(controller.listBlocks('ws-1', 'd1', 't1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('propagates 404 for a missing document', async () => {
      documentService.getDocumentOrThrow.mockRejectedValue(
        new NotFoundException('Document not found'),
      );
      await expect(controller.listBlocks('ws-1', 'd1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('POST content/blocks', () => {
    it('appends parsed blocks at the end by default', async () => {
      asType('doc');
      const { blockIds } = await controller.insertBlocks('ws-1', 'd1', {
        markdown: '## Added\n\n- one\n- two',
      });
      expect(blockIds).toHaveLength(3);
      expect(blockIds.every((id) => /^block-\d+-\d+$/.test(id))).toBe(true);
      const blocks = readDocs().blocks;
      expect(blocks.map((b) => b.id)).toEqual(['a', 'b', ...blockIds]);
      expect(blocks[2]).toMatchObject({ type: 'heading', headingLevel: 2 });
      expect(blocks[3]).toMatchObject({
        type: 'list-item',
        listKind: 'unordered',
      });
      // Existing blocks are untouched.
      expect(blocks[1]).toEqual(para('b', 'Second', true));
    });

    it('inserts after a block or at the start', async () => {
      asType('doc');
      const after = await controller.insertBlocks('ws-1', 'd1', {
        markdown: 'mid',
        afterBlockId: 'a',
      });
      const start = await controller.insertBlocks('ws-1', 'd1', {
        markdown: 'first',
        position: 'start',
      });
      expect(readDocs().blocks.map((b) => b.id)).toEqual([
        ...start.blockIds,
        'a',
        ...after.blockIds,
        'b',
      ]);
    });

    it('answers 404 for an unknown afterBlockId and changes nothing', async () => {
      asType('doc');
      await expect(
        controller.insertBlocks('ws-1', 'd1', {
          markdown: 'x',
          afterBlockId: 'missing',
        }),
      ).rejects.toThrow(NotFoundException);
      expect(readDocs().blocks.map((b) => b.id)).toEqual(['a', 'b']);
    });

    it('rejects afterBlockId together with position', async () => {
      await expect(
        controller.insertBlocks('ws-1', 'd1', {
          markdown: 'x',
          afterBlockId: 'a',
          position: 'end',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects markdown that produces no blocks', async () => {
      await expect(
        controller.insertBlocks('ws-1', 'd1', { markdown: '  \n' }),
      ).rejects.toThrow('markdown produced no blocks');
    });

    it(`caps a request at ${MAX_INSERT_BLOCKS} blocks`, async () => {
      const markdown = Array.from(
        { length: MAX_INSERT_BLOCKS + 1 },
        (_, i) => `p${i}`,
      ).join('\n\n');
      await expect(
        controller.insertBlocks('ws-1', 'd1', { markdown }),
      ).rejects.toThrow(BadRequestException);
      expect(yorkieService.withDocument).not.toHaveBeenCalled();
    });

    it('rejects a note document with 400', async () => {
      asType('note');
      await expect(
        controller.insertBlocks('ws-1', 'd1', { markdown: 'x' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('DELETE content/blocks/:blockId', () => {
    it('removes the block', async () => {
      asType('doc');
      await expect(controller.deleteBlock('ws-1', 'd1', 'a')).resolves.toEqual({
        id: 'a',
        deleted: true,
      });
      expect(readDocs().blocks.map((b) => b.id)).toEqual(['b']);
    });

    it('answers 404 for an unknown block and 409 for the last one', async () => {
      asType('doc');
      await expect(controller.deleteBlock('ws-1', 'd1', 'zz')).rejects.toThrow(
        NotFoundException,
      );
      await controller.deleteBlock('ws-1', 'd1', 'a');
      await expect(controller.deleteBlock('ws-1', 'd1', 'b')).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('POST content/replace-text', () => {
    it('replaces the first occurrence in a doc by default', async () => {
      asType('doc');
      docsDoc.update((root) =>
        writeDocsRoot(root, { blocks: [para('a', 'x x'), para('b', 'x')] }),
      );
      await expect(
        controller.replaceText('ws-1', 'd1', { find: 'x', replace: 'y' }),
      ).resolves.toEqual({ replacements: 1 });
      await expect(
        controller.replaceText('ws-1', 'd1', {
          find: 'x',
          replace: 'y',
          all: true,
        }),
      ).resolves.toEqual({ replacements: 2 });
      expect(readDocs().blocks.map((b) => b.inlines[0].text)).toEqual([
        'y y',
        'y',
      ]);
    });

    it('keeps the inline style of the matched run', async () => {
      asType('doc');
      await controller.replaceText('ws-1', 'd1', {
        find: 'Second',
        replace: '2nd',
      });
      expect(readDocs().blocks[1]).toEqual(para('b', '2nd', true));
    });

    it('answers 200 with 0 when nothing matches', async () => {
      asType('doc');
      await expect(
        controller.replaceText('ws-1', 'd1', { find: 'nope', replace: 'y' }),
      ).resolves.toEqual({ replacements: 0 });
    });

    it('edits a note with ranged text edits', async () => {
      asType('note');
      noteDoc.update((root) =>
        writeNoteRoot(root, { content: 'cat, cat, cat' }),
      );
      await expect(
        controller.replaceText('ws-1', 'd1', {
          find: 'cat',
          replace: 'dog',
          all: true,
        }),
      ).resolves.toEqual({ replacements: 3 });
      expect(readNote()).toBe('dog, dog, dog');
      expect(yorkieService.withDocument).toHaveBeenCalledWith(
        'd1',
        expect.any(Function),
        {
          docKeyPrefix: 'note-',
        },
      );
    });

    it('rejects sheets and slides with 400', async () => {
      for (const type of ['sheet', 'slides']) {
        asType(type);
        await expect(
          controller.replaceText('ws-1', 'd1', { find: 'a', replace: 'b' }),
        ).rejects.toThrow(BadRequestException);
      }
    });
  });

  describe('POST content/append', () => {
    it('appends to a note with a separating newline', async () => {
      asType('note');
      await expect(
        controller.append('ws-1', 'd1', { markdown: '- item' }),
      ).resolves.toEqual({ length: '# Note\n- item'.length });
      expect(readNote()).toBe('# Note\n- item');
    });

    it('rejects a doc document with 400', async () => {
      asType('doc');
      await expect(
        controller.append('ws-1', 'd1', { markdown: 'x' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('DTO validation (global ValidationPipe settings)', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    });
    const validate = (metatype: ArgumentMetadata['metatype'], value: unknown) =>
      pipe.transform(value, { type: 'body', metatype });

    it('accepts well-formed bodies', async () => {
      await expect(
        validate(ApiV1InsertDocsBlocksDto, {
          markdown: '# x',
          position: 'start',
        }),
      ).resolves.toBeDefined();
      await expect(
        validate(ApiV1ReplaceTextDto, { find: 'a', replace: '', all: true }),
      ).resolves.toBeDefined();
      await expect(
        validate(ApiV1AppendNoteDto, { markdown: 'x' }),
      ).resolves.toBeDefined();
    });

    it.each([
      [ApiV1InsertDocsBlocksDto, {}],
      [ApiV1InsertDocsBlocksDto, { markdown: 'x', position: 'middle' }],
      [ApiV1InsertDocsBlocksDto, { markdown: 'x', extra: 1 }],
      [ApiV1ReplaceTextDto, { find: '', replace: 'x' }],
      [ApiV1ReplaceTextDto, { find: 'a' }],
      [ApiV1ReplaceTextDto, { find: 'a', replace: 'b', all: 'yes' }],
      [ApiV1AppendNoteDto, { markdown: '' }],
    ])('rejects %p with %j', async (metatype, value) => {
      await expect(validate(metatype, value)).rejects.toThrow(
        BadRequestException,
      );
    });
  });
});
