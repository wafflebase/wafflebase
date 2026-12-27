import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUuid } from '../src/uuid/index.js';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(() => vi.unstubAllGlobals());

describe('randomUuid', () => {
  it('uses crypto.randomUUID where the browser exposes it', () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'native' });
    expect(randomUuid()).toBe('native');
  });

  it('returns distinct v4 UUIDs in an insecure context', () => {
    // What a page served over plain http sees: getRandomValues and no more.
    const { crypto } = globalThis;
    vi.stubGlobal('crypto', {
      getRandomValues: crypto.getRandomValues.bind(crypto),
    });
    const ids = Array.from({ length: 200 }, randomUuid);
    for (const id of ids) expect(id).toMatch(V4);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
