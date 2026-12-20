import { MAX_CLIENT_NAME_LENGTH, actingClientOf } from './oauth-token.types';

describe('actingClientOf', () => {
  it('reads the OAuth app off a request user', () => {
    expect(
      actingClientOf({ id: 7, oauthClient: { id: 'c-1', name: 'Claude' } }),
    ).toEqual({ id: 'c-1', name: 'Claude' });
  });

  it('is undefined without a well-formed app', () => {
    expect(actingClientOf(undefined)).toBeUndefined();
    expect(actingClientOf({ id: 7 })).toBeUndefined();
    expect(actingClientOf({ oauthClient: { id: 'c-1' } })).toBeUndefined();
  });

  // Anyone can register a client (DCR) and pick its name, and every write
  // path records what this returns, so the name is bounded at the source.
  it('caps a self-asserted client name', () => {
    const client = actingClientOf({
      oauthClient: { id: 'c-1', name: 'x'.repeat(5000) },
    });
    expect(client?.name).toHaveLength(MAX_CLIENT_NAME_LENGTH);
    expect(MAX_CLIENT_NAME_LENGTH).toBe(100);
  });
});
