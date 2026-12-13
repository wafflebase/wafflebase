import {
  isValidCodeChallenge,
  normalizeScopes,
  parseScope,
  randomToken,
  safeEqual,
  sha256Hex,
  verifyPkceS256,
} from './oauth-crypto';

// RFC 7636 Appendix B.
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

describe('PKCE S256', () => {
  it('accepts the RFC 7636 example pair', () => {
    expect(isValidCodeChallenge(CHALLENGE)).toBe(true);
    expect(verifyPkceS256(VERIFIER, CHALLENGE)).toBe(true);
  });

  it('refuses a wrong verifier', () => {
    expect(verifyPkceS256(VERIFIER.replace('d', 'e'), CHALLENGE)).toBe(false);
  });

  it('refuses the plain method (verifier equal to the challenge)', () => {
    expect(verifyPkceS256(CHALLENGE, CHALLENGE)).toBe(false);
  });

  it('refuses malformed verifiers and challenges', () => {
    expect(verifyPkceS256('short', CHALLENGE)).toBe(false);
    expect(verifyPkceS256(undefined, CHALLENGE)).toBe(false);
    expect(verifyPkceS256('a'.repeat(129), CHALLENGE)).toBe(false);
    expect(isValidCodeChallenge('abc')).toBe(false);
    expect(isValidCodeChallenge(`${CHALLENGE}=`)).toBe(false);
    expect(isValidCodeChallenge(42)).toBe(false);
  });
});

describe('scopes', () => {
  it('defaults to read', () => {
    expect(parseScope(undefined)).toEqual(['read']);
    expect(parseScope('')).toEqual(['read']);
  });

  it('treats write as implying read, in canonical order', () => {
    expect(parseScope('write')).toEqual(['read', 'write']);
    expect(parseScope('write read')).toEqual(['read', 'write']);
    expect(normalizeScopes(['write'])).toEqual(['read', 'write']);
  });

  it('refuses unknown scopes', () => {
    expect(parseScope('read admin')).toBeNull();
    expect(parseScope(['read'])).toBeNull();
  });
});

describe('token helpers', () => {
  it('mints prefixed 32-byte base64url tokens', () => {
    const token = randomToken('wfo_');
    expect(token).toMatch(/^wfo_[A-Za-z0-9_-]{43}$/);
    expect(randomToken('wfo_')).not.toBe(token);
  });

  it('hashes with sha256 hex and compares safely', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
