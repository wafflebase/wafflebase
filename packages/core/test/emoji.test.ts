import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import compact from 'emojibase-data/en/compact.json';
import {
  buildEmojiIndex,
  emojiCode,
  emojiFromCode,
  emojiKey,
  MAX_EMOJI_CODE_POINTS,
  normalizeEmoji,
  type EmojiEntry,
} from '../src/emoji';

const index = buildEmojiIndex(compact as EmojiEntry[]);
const cp = (...points: number[]) => String.fromCodePoint(...points);

describe('emojiKey', () => {
  it('drops both variation selectors', () => {
    expect(emojiKey(cp(0x2764, 0xfe0f))).toBe(cp(0x2764));
    expect(emojiKey(cp(0x2764, 0xfe0e))).toBe(cp(0x2764));
  });
});

describe('buildEmojiIndex', () => {
  it('keys every dataset sequence without a collision', () => {
    const all: string[] = [];
    for (const e of compact as EmojiEntry[]) {
      if (e.group === undefined || e.group === 2) continue;
      all.push(e.unicode, ...(e.skins ?? []).map((s) => s.unicode));
    }
    expect(index.size).toBe(all.length);
    expect(new Set(all.map(emojiKey)).size).toBe(all.length);
  });

  it('never holds a sequence longer than the code cap', () => {
    for (const unicode of index.values()) {
      expect([...unicode].length).toBeLessThanOrEqual(MAX_EMOJI_CODE_POINTS);
    }
  });
});

describe('normalizeEmoji', () => {
  const heart = cp(0x2764, 0xfe0f);
  it.each([
    ['bare heart', cp(0x2764), heart],
    ['text-presentation heart', cp(0x2764, 0xfe0e), heart],
    ['emoji-presentation heart', heart, heart],
    [
      'rainbow flag without FE0F',
      cp(0x1f3f3, 0x200d, 0x1f308),
      cp(0x1f3f3, 0xfe0f, 0x200d, 0x1f308),
    ],
    ['thumbs up', cp(0x1f44d), cp(0x1f44d)],
    ['thumbs up, medium tone', cp(0x1f44d, 0x1f3fd), cp(0x1f44d, 0x1f3fd)],
    [
      'mixed-tone people holding hands',
      cp(0x1f9d1, 0x1f3fb, 0x200d, 0x1f91d, 0x200d, 0x1f9d1, 0x1f3ff),
      cp(0x1f9d1, 0x1f3fb, 0x200d, 0x1f91d, 0x200d, 0x1f9d1, 0x1f3ff),
    ],
    ['keycap one', cp(0x31, 0xfe0f, 0x20e3), cp(0x31, 0xfe0f, 0x20e3)],
    ['flag of South Korea', cp(0x1f1f0, 0x1f1f7), cp(0x1f1f0, 0x1f1f7)],
  ])('accepts a %s', (_name, input, expected) => {
    expect(normalizeEmoji(input, index)).toBe(expected);
  });

  it('keeps skin tones distinct', () => {
    expect(normalizeEmoji(cp(0x1f44d), index)).not.toBe(
      normalizeEmoji(cp(0x1f44d, 0x1f3fd), index),
    );
  });

  it.each([
    ['lone regional indicator', cp(0x1f1e6)],
    ['bare skin-tone swatch', cp(0x1f3fd)],
    ['red-hair component', cp(0x1f9b0)],
    ['ASCII text', 'lol'],
    ['combining mark', cp(0x301)],
    ['empty string', ''],
  ])('refuses a %s', (_name, input) => {
    expect(normalizeEmoji(input, index)).toBeNull();
  });
});

describe('emojibase-data pin', () => {
  // The server's allowlist and the picker must agree on what exists, so
  // every package that reads the dataset pins the same exact version.
  const versionIn = (pkg: string) => {
    const path = fileURLToPath(
      new URL(`../../${pkg}/package.json`, import.meta.url),
    );
    const json = JSON.parse(readFileSync(path, 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    return (
      json.dependencies?.['emojibase-data'] ??
      json.devDependencies?.['emojibase-data']
    );
  };

  it('is one exact version in backend, frontend and core', () => {
    const backend = versionIn('backend');
    expect(backend).toMatch(/^\d+\.\d+\.\d+$/);
    expect(versionIn('frontend')).toBe(backend);
    expect(versionIn('core')).toBe(backend);
  });
});

describe('emojiCode / emojiFromCode', () => {
  it('writes lowercase hex code points joined by dashes', () => {
    expect(emojiCode(cp(0x2764, 0xfe0f))).toBe('2764-fe0f');
    expect(emojiCode(cp(0x1f44d, 0x1f3fd))).toBe('1f44d-1f3fd');
  });

  it('round-trips every dataset sequence', () => {
    for (const unicode of index.values()) {
      const code = emojiCode(unicode);
      expect(emojiFromCode(code)).toBe(unicode);
      expect(emojiCode(emojiFromCode(code)!)).toBe(code);
    }
  });

  it.each([
    ['uppercase hex', '1F44D'],
    ['an 11-code-point code', Array(11).fill('1f44d').join('-')],
    ['a 7-digit code point', '1f44d00'],
    ['a trailing dash', '1f44d-'],
    ['non-hex', 'zz'],
    ['empty', ''],
    ['a code point past U+10FFFF', '110000'],
    ['a surrogate', 'd800'],
  ])('refuses %s', (_name, code) => {
    expect(emojiFromCode(code)).toBeNull();
  });
});
