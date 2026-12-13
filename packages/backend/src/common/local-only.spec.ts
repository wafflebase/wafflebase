import { assertLocalUrl } from './local-only';

describe('assertLocalUrl', () => {
  it.each([
    'postgresql://wafflebase:wafflebase@localhost:5432/wafflebase',
    'postgresql://u:p@127.0.0.1/db',
    'http://[::1]:8080',
    'http://localhost:8080',
  ])('accepts %s', (url) => {
    expect(() => assertLocalUrl('X', url)).not.toThrow();
  });

  it.each([
    'postgresql://u:p@db.example.com:5432/prod',
    'https://yorkie.example.com',
    // A host that merely starts with a local name is not local.
    'postgresql://u:p@localhost.example.com/db',
    'postgresql://u:p@127.0.0.1.nip.io/db',
    'http://10.0.0.5:8080',
  ])('refuses %s', (url) => {
    expect(() => assertLocalUrl('X', url)).toThrow(/not this machine/);
  });

  it('refuses an unset or unparsable value', () => {
    expect(() => assertLocalUrl('X', undefined)).toThrow(/not set/);
    expect(() => assertLocalUrl('X', '')).toThrow(/not set/);
    expect(() => assertLocalUrl('X', 'localhost:5432')).toThrow();
  });
});
