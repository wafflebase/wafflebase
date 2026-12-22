import { classifyWorkspaceImageSrc } from './workspace-image-src';

const WS = 'ws-1';
const IMG = '0b0e8a52-3c1f-4c8e-9a51-6f2d7c1e9b10.png';
const API = 'https://api.example';
const PATH = `/api/v1/workspaces/${WS}/images/${IMG}`;

describe('classifyWorkspaceImageSrc', () => {
  it('stores this workspace’s relative image path', () => {
    expect(classifyWorkspaceImageSrc(PATH, WS, null)).toEqual({
      kind: 'stored',
      path: PATH,
      key: `${WS}/${IMG}`,
    });
  });

  it('drops a query or fragment from the stored path', () => {
    expect(classifyWorkspaceImageSrc(`${PATH}?token=t#x`, WS, API)).toEqual({
      kind: 'stored',
      path: PATH,
      key: `${WS}/${IMG}`,
    });
  });

  it('accepts the form on the configured public API URL', () => {
    expect(classifyWorkspaceImageSrc(`${API}${PATH}`, WS, API)).toEqual({
      kind: 'stored',
      path: PATH,
      key: `${WS}/${IMG}`,
    });
  });

  it('accepts a percent-encoded workspace id', () => {
    expect(
      classifyWorkspaceImageSrc(
        `/api/v1/workspaces/ws%2D1/images/${IMG}`,
        WS,
        null,
      ),
    ).toEqual({ kind: 'stored', path: PATH, key: `${WS}/${IMG}` });
  });

  it('maps the editor’s public /images/:id route to its bare key', () => {
    expect(classifyWorkspaceImageSrc(`/images/${IMG}`, WS, null)).toEqual({
      kind: 'stored',
      path: `/images/${IMG}`,
      key: IMG,
    });
    expect(classifyWorkspaceImageSrc(`${API}/images/${IMG}`, WS, API)).toEqual({
      kind: 'stored',
      path: `/images/${IMG}`,
      key: IMG,
    });
  });

  it.each([
    ['another workspace’s image', `/api/v1/workspaces/ws-2/images/${IMG}`],
    [
      'a malformed percent-escape in the workspace',
      `/api/v1/workspaces/%E0%A4%A/images/${IMG}`,
    ],
    ['a malformed escape alone', `/api/v1/workspaces/%/images/${IMG}`],
    ['a bad image id', `/api/v1/workspaces/${WS}/images/../../etc`],
    ['an encoded bad image id', `/api/v1/workspaces/${WS}/images/%2E%2E`],
    ['a bad public image id', '/images/passwd'],
    ['a non-image API path', `/api/v1/workspaces/${WS}/documents/d1`],
    ['a protocol-relative URL', `//evil.example${PATH}`],
    ['a backslash host', `/\\evil.example${PATH}`],
    ['an over-long src', `${PATH}?${'a'.repeat(2100)}`],
  ])('refuses %s', (_name, src) => {
    expect(classifyWorkspaceImageSrc(src, WS, API)).toEqual({
      kind: 'refused',
    });
  });

  it('treats another origin as external, even with a workspace image path', () => {
    expect(
      classifyWorkspaceImageSrc(`https://evil.example${PATH}`, WS, API),
    ).toEqual({ kind: 'external' });
    // With no public API URL configured only relative paths are ours.
    expect(classifyWorkspaceImageSrc(`${API}${PATH}`, WS, null)).toEqual({
      kind: 'external',
    });
    expect(
      classifyWorkspaceImageSrc('https://cdn.example/pic.png', WS, API),
    ).toEqual({ kind: 'external' });
    expect(
      classifyWorkspaceImageSrc('data:image/png;base64,AA', WS, API),
    ).toEqual({ kind: 'external' });
  });

  it('does not treat a look-alike origin prefix as the API', () => {
    expect(
      classifyWorkspaceImageSrc(`${API}.evil.example${PATH}`, WS, API),
    ).toEqual({ kind: 'external' });
  });
});
