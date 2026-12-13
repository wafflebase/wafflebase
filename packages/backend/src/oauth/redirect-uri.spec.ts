import {
  isAcceptableRedirectUri,
  isLoopbackRedirect,
  redirectHost,
  redirectUriMatches,
} from './redirect-uri';

describe('redirectUriMatches', () => {
  const registered = [
    'https://app.example.com/callback',
    'http://127.0.0.1/cb',
    'http://localhost:3334/oauth',
  ];

  it('matches an https URI exactly', () => {
    expect(
      redirectUriMatches(registered, 'https://app.example.com/callback'),
    ).toBe(true);
  });

  it('refuses near misses of an https URI', () => {
    for (const uri of [
      'https://app.example.com/callback/',
      'https://app.example.com/callback?x=1',
      'https://app.example.com:8443/callback',
      'https://evil.example.com/callback',
      'http://app.example.com/callback',
      'https://APP.example.com/Callback',
    ]) {
      expect(redirectUriMatches(registered, uri)).toBe(false);
    }
  });

  it('lets a loopback redirect use any port (RFC 8252 § 7.3)', () => {
    expect(redirectUriMatches(registered, 'http://127.0.0.1:51234/cb')).toBe(
      true,
    );
    expect(redirectUriMatches(registered, 'http://localhost:9/oauth')).toBe(
      true,
    );
  });

  it('still matches the loopback path and host', () => {
    expect(redirectUriMatches(registered, 'http://127.0.0.1:5/other')).toBe(
      false,
    );
    expect(redirectUriMatches(registered, 'http://localhost:5/cb')).toBe(false);
  });
});

describe('isAcceptableRedirectUri', () => {
  it('accepts https and http loopback', () => {
    expect(isAcceptableRedirectUri('https://a.example/cb')).toBe(true);
    expect(isAcceptableRedirectUri('http://127.0.0.1:8080/cb')).toBe(true);
    expect(isAcceptableRedirectUri('http://localhost/cb')).toBe(true);
    expect(isAcceptableRedirectUri('http://[::1]:1/cb')).toBe(true);
  });

  it('refuses other schemes, fragments and credentials', () => {
    expect(isAcceptableRedirectUri('http://a.example/cb')).toBe(false);
    expect(isAcceptableRedirectUri('javascript:alert(1)')).toBe(false);
    expect(isAcceptableRedirectUri('https://a.example/cb#x')).toBe(false);
    expect(isAcceptableRedirectUri('https://u:p@a.example/cb')).toBe(false);
    expect(isAcceptableRedirectUri('not a url')).toBe(false);
    expect(isAcceptableRedirectUri(5)).toBe(false);
  });
});

describe('helpers', () => {
  it('detects loopback and reports the redirect host', () => {
    expect(isLoopbackRedirect('http://127.0.0.1:1/x')).toBe(true);
    expect(isLoopbackRedirect('https://127.0.0.1/x')).toBe(false);
    expect(redirectHost('https://muse.ai/cb')).toBe('muse.ai');
  });
});
