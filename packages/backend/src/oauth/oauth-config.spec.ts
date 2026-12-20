import { configuredPublicApiUrl, publicApiUrl } from './oauth-config';

describe('configuredPublicApiUrl', () => {
  it('returns the configured base, keeping a path prefix', () => {
    expect(
      configuredPublicApiUrl({ PUBLIC_API_URL: 'https://api.example.com/v/' }),
    ).toBe('https://api.example.com/v');
  });

  it('falls through to the next configured source', () => {
    expect(
      configuredPublicApiUrl({
        PUBLIC_API_URL: 'not a url',
        WAFFLEBASE_API_ORIGIN: 'https://api.example.com',
      }),
    ).toBe('https://api.example.com');
  });

  it('returns null when nothing configured parses, never localhost', () => {
    expect(configuredPublicApiUrl({ PUBLIC_API_URL: 'not a url' })).toBeNull();
    expect(configuredPublicApiUrl({})).toBeNull();
  });

  it('leaves publicApiUrl with its development fallback', () => {
    expect(publicApiUrl({ PUBLIC_API_URL: 'not a url', PORT: '4000' })).toBe(
      'http://localhost:4000',
    );
  });
});
