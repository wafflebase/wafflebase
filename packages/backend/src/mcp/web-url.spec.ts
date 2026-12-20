import { webUrl, withUrl } from './web-url';

describe('webUrl', () => {
  const saved = process.env.FRONTEND_URL;
  afterEach(() => {
    if (saved === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = saved;
  });

  it('links a root deployment at the origin', () => {
    process.env.FRONTEND_URL = 'https://app.example.com';
    expect(webUrl({ id: 'd1', type: 'doc' })).toBe(
      'https://app.example.com/d/d1',
    );
  });

  it('ignores a trailing slash on a root deployment', () => {
    process.env.FRONTEND_URL = 'https://app.example.com/';
    expect(webUrl({ id: 's1', type: 'sheet' })).toBe(
      'https://app.example.com/s/s1',
    );
  });

  it("keeps a sub-path deployment's base path", () => {
    process.env.FRONTEND_URL = 'https://host.example.com/app';
    expect(webUrl({ id: 'p1', type: 'slides' })).toBe(
      'https://host.example.com/app/p/p1',
    );
  });

  it('keeps the base path with a trailing slash, dropping query and hash', () => {
    process.env.FRONTEND_URL = 'https://host.example.com/team/app/?x=1#y';
    expect(webUrl({ id: 'n 1', type: 'note' })).toBe(
      'https://host.example.com/team/app/n/n%201',
    );
  });

  it('builds nothing when FRONTEND_URL is unset, invalid or not http(s)', () => {
    delete process.env.FRONTEND_URL;
    expect(webUrl({ id: 'd1', type: 'doc' })).toBeUndefined();
    process.env.FRONTEND_URL = 'not a url';
    expect(webUrl({ id: 'd1', type: 'doc' })).toBeUndefined();
    process.env.FRONTEND_URL = 'ftp://host.example.com';
    expect(webUrl({ id: 'd1', type: 'doc' })).toBeUndefined();
  });

  it('builds nothing for a type without an editor route', () => {
    process.env.FRONTEND_URL = 'https://app.example.com';
    expect(webUrl({ id: 'x', type: 'mystery' })).toBeUndefined();
    expect(webUrl({ id: 'x' })).toBeUndefined();
    expect(withUrl({ id: 'x' })).toEqual({ id: 'x' });
  });
});
