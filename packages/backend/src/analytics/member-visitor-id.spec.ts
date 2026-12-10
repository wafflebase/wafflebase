import { memberVisitorId } from './member-visitor-id';

describe('memberVisitorId', () => {
  it('is stable for the same user and secret', () => {
    expect(memberVisitorId(42, 'secret')).toBe(memberVisitorId(42, 'secret'));
    expect(memberVisitorId(42, 'secret')).toBe(memberVisitorId('42', 'secret'));
  });

  it('is an m:-prefixed 32-hex pseudonym', () => {
    expect(memberVisitorId(42, 'secret')).toMatch(/^m:[0-9a-f]{32}$/);
  });

  it('differs per user', () => {
    expect(memberVisitorId(42, 'secret')).not.toBe(
      memberVisitorId(43, 'secret'),
    );
  });

  it('differs per secret', () => {
    expect(memberVisitorId(42, 'secret-a')).not.toBe(
      memberVisitorId(42, 'secret-b'),
    );
  });

  it('does not contain the raw user id', () => {
    const id = 987654321;
    expect(memberVisitorId(id, 'secret')).not.toContain(String(id));
  });
});
