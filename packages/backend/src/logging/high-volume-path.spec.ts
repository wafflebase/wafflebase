import { isHighVolumePath } from './high-volume-path';

describe('isHighVolumePath', () => {
  it.each([
    '/images',
    '/images/a.png?v=1',
    '/fonts',
    '/fonts/a.ttf',
    '/api/v1/workspaces/fonts/fonts',
    '/documents/1/thumbnail?t=2',
    '/api/v1/documents/1/tabs/2/cells/A1',
  ])('matches %s', (url) => expect(isHighVolumePath(url)).toBe(true));

  it.each([
    '/documents/1?x=/fonts',
    '/documents?x=/images/',
    '/api-keys?/cells',
    '/documents/1?a=/thumbnail',
    '/fontsize',
    // A workspace may be called anything.
    '/workspaces/fonts/documents',
    '/api/v1/workspaces/images/documents/1',
    undefined,
  ])('does not match %s', (url) => expect(isHighVolumePath(url)).toBe(false));
});
