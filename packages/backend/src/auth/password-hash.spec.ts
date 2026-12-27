import { hashPassword, verifyPassword } from './password-hash';

describe('password-hash', () => {
  it('verifies the password it hashed and refuses another', async () => {
    const stored = await hashPassword('correct-horse-battery');
    expect(stored).not.toContain('correct-horse');
    await expect(verifyPassword('correct-horse-battery', stored)).resolves.toBe(
      true,
    );
    await expect(verifyPassword('wrong-horse-battery', stored)).resolves.toBe(
      false,
    );
  });

  it('salts, so one password never hashes the same twice', async () => {
    expect(await hashPassword('correct-horse')).not.toBe(
      await hashPassword('correct-horse'),
    );
  });

  it.each([null, '', 'scrypt$x$y', 'bcrypt$AAAA$BBBB'])(
    'refuses against the stored value %p',
    async (stored) => {
      await expect(verifyPassword('anything-at-all', stored)).resolves.toBe(
        false,
      );
    },
  );
});
