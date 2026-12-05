import { demoCopyTokens } from './demo-copy-tokens';

function env(values: Record<string, string>) {
  return (key: string) => values[key];
}

describe('demoCopyTokens', () => {
  it('is empty when neither variable is set', () => {
    expect(demoCopyTokens(env({})).size).toBe(0);
  });

  it('treats empty strings as unset', () => {
    const tokens = demoCopyTokens(
      env({
        WAFFLEBASE_DEMO_RESET_TARGETS: '',
        WAFFLEBASE_DEMO_COPY_TOKENS: ' , ,',
      }),
    );
    expect(tokens.size).toBe(0);
  });

  it('takes the reset targets without their revisions', () => {
    const tokens = demoCopyTokens(
      env({ WAFFLEBASE_DEMO_RESET_TARGETS: 'sheet:rev1, doc ,slides:rev3' }),
    );
    expect([...tokens].sort()).toEqual(['doc', 'sheet', 'slides']);
  });

  it('unions the copy tokens, trimmed and de-duplicated', () => {
    const tokens = demoCopyTokens(
      env({
        WAFFLEBASE_DEMO_RESET_TARGETS: 'sheet:rev1',
        WAFFLEBASE_DEMO_COPY_TOKENS: ' board , sheet,,notes ',
      }),
    );
    expect([...tokens].sort()).toEqual(['board', 'notes', 'sheet']);
  });
});
