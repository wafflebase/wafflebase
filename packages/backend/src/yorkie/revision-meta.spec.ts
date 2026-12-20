import { readRevisionMeta, writeRevisionMeta } from './revision-meta';

describe('revision meta', () => {
  it('records the OAuth app a revision came through, next to `by`', () => {
    const via = {
      kind: 'oauth',
      clientId: 'c-1',
      clientName: 'Claude',
    } as const;
    const raw = writeRevisionMeta('named', 7, 'run 42', via);
    expect(JSON.parse(raw)).toEqual({
      v: 1,
      by: 7,
      kind: 'named',
      note: 'run 42',
      via,
    });
    expect(readRevisionMeta(raw)).toEqual({
      kind: 'named',
      by: 7,
      note: 'run 42',
      via,
    });
  });

  it('reads a revision written before `via` existed', () => {
    expect(
      readRevisionMeta(JSON.stringify({ v: 1, by: 7, kind: 'safety' })),
    ).toEqual({ kind: 'safety', by: 7 });
  });

  it('drops a malformed `via` rather than trusting it', () => {
    expect(
      readRevisionMeta(
        JSON.stringify({ v: 1, by: 7, kind: 'named', via: { kind: 'oauth' } }),
      ),
    ).toEqual({ kind: 'named', by: 7 });
  });
});
