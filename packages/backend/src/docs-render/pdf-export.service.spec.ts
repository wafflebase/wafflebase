import { PdfExportService } from './pdf-export.service';

describe('PdfExportService', () => {
  it('reads without joining the document, and reports both kinds of problem', async () => {
    const withDocument = jest.fn(
      (_id: string, read: (doc: unknown) => unknown, _options: unknown) =>
        Promise.resolve(
          read({
            getRoot: () => ({
              content: {
                getRootTreeNode: () => ({ type: 'doc', children: [] }),
              },
            }),
          }),
        ),
    );
    const images = new Map([['a', new Uint8Array([1])]]);
    const load = jest.fn().mockResolvedValue({ images, problems: ['image'] });
    const exportPdf = jest.fn().mockResolvedValue({
      bytes: new Uint8Array([2]),
      pages: 3,
      problems: ['glyph'],
    });
    const service = new PdfExportService(
      { withDocument } as never,
      { load } as never,
      { exportPdf } as never,
    );
    const result = await service.render({
      id: 'doc-1',
      title: '제목',
      workspaceId: 'ws-1',
    });
    expect(withDocument).toHaveBeenCalledWith('doc-1', expect.any(Function), {
      docKeyPrefix: 'doc-',
      syncMode: 'readonly',
    });
    expect(load).toHaveBeenCalledWith(result.doc, 'ws-1');
    expect(exportPdf).toHaveBeenCalledWith(result.doc, '제목', images);
    expect(result).toMatchObject({ pages: 3, problems: ['image', 'glyph'] });
  });
});
