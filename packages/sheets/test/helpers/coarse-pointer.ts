import { vi } from 'vitest';

/** Makes `matchMedia` answer as a touch screen, or as a mouse. */
export function stubPointer(coarse: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: coarse && query.includes('coarse'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
}
