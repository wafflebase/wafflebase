import { formatYorkieSubject, parseYorkieSubject } from './yorkie-subject';

describe('yorkie subject', () => {
  it('round-trips a user id', () => {
    expect(parseYorkieSubject(formatYorkieSubject(42))).toBe(42);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
    'formats no subject for the id %p',
    (id) => {
      expect(formatYorkieSubject(id)).toBeUndefined();
    },
  );

  it.each([
    undefined,
    null,
    42,
    '',
    'user:',
    'user:0',
    'user:007',
    'user:-1',
    'user:1.5',
    'user:42 ',
    'User:42',
    'share:42',
    'user:99999999999999999',
  ])('parses no user from %p', (subject) => {
    expect(parseYorkieSubject(subject)).toBeNull();
  });
});
