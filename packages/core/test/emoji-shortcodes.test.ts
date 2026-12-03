import { describe, expect, it } from 'vitest';
import compact from 'emojibase-data/en/compact.json';
import data from 'emojibase-data/en/data.json';
import iamcal from 'emojibase-data/en/shortcodes/iamcal.json';
import {
  buildEmojiIndex,
  buildShortcodes,
  detectShortcodeClose,
  detectShortcodeQuery,
  emojiInText,
  searchShortcodes,
  type EmojiEntry,
  type ShortcodeDataEntry,
} from '../src/emoji';

const index = buildEmojiIndex(compact as EmojiEntry[]);
const shortcodes = buildShortcodes(
  data as ShortcodeDataEntry[],
  iamcal as Record<string, string | string[]>,
);
const byName = new Map(shortcodes.map((s) => [s.name, s]));

describe('buildShortcodes', () => {
  it('maps every iamcal name to its emoji, aliases included', () => {
    expect(byName.get('+1')?.emoji).toBe('👍');
    expect(byName.get('thumbsup')?.emoji).toBe('👍');
    expect(byName.get('tada')?.emoji).toBe('🎉');
    expect(byName.get('heart')?.emoji).toBe('❤️');
    expect(shortcodes.length).toBe(Object.values(iamcal).flat().length);
  });

  it('carries skin variants by tone, and none where there are none', () => {
    const thumbs = byName.get('+1')!;
    expect(thumbs.skins).toHaveLength(5);
    expect(thumbs.skins![2]).toBe('👍🏽');
    expect(byName.get('tada')!.skins).toBeUndefined();
  });

  it('sorts by name', () => {
    const names = shortcodes.map((s) => s.name);
    expect(names).toEqual([...names].sort());
  });
});

describe('detectShortcodeQuery', () => {
  const q = (text: string, caret = text.length) =>
    detectShortcodeQuery(text, caret);

  it('opens on a colon at the start, after whitespace or (', () => {
    expect(q(':ta')).toEqual({ query: 'ta', start: 0 });
    expect(q('hi :+1')).toEqual({ query: '+1', start: 3 });
    expect(q('ok (:smi')).toEqual({ query: 'smi', start: 4 });
    expect(q('a\n:jo')).toEqual({ query: 'jo', start: 2 });
  });

  it('needs two characters', () => {
    expect(q(':t')).toBeNull();
    expect(q(':')).toBeNull();
  });

  it('never opens on times, URLs or a word with a colon', () => {
    expect(q('at 10:30')).toBeNull();
    expect(q('https://ex')).toBeNull();
    expect(q('note:ab')).toBeNull();
  });

  it('closes once the name is closed or broken', () => {
    expect(q(':tada:')).toBeNull();
    expect(q(':ta da')).toBeNull();
  });

  it('reads only what is before the caret', () => {
    expect(q(':tada and more', 5)).toEqual({ query: 'tada', start: 0 });
  });

  it('lowercases the query', () => {
    expect(q(':Tada')).toEqual({ query: 'tada', start: 0 });
  });
});

describe('detectShortcodeClose', () => {
  it('finds a closed name just before the caret', () => {
    expect(detectShortcodeClose('yay :tada:', 10)).toEqual({
      name: 'tada',
      start: 4,
    });
  });

  it('ignores a name that does not start a token', () => {
    expect(detectShortcodeClose('a:tada:', 7)).toBeNull();
    expect(detectShortcodeClose('10:30:', 6)).toBeNull();
  });
});

describe('searchShortcodes', () => {
  it('ranks prefix matches before substring matches', () => {
    const found = searchShortcodes(shortcodes, 'joy', 8).map((s) => s.name);
    expect(found[0]).toBe('joy');
    expect(found).toContain('joy_cat');
    const prefixEnd = found.findIndex((n) => !n.startsWith('joy'));
    if (prefixEnd !== -1) {
      expect(found.slice(prefixEnd).every((n) => !n.startsWith('joy'))).toBe(
        true,
      );
    }
  });

  it('puts an exact name first and honours the limit', () => {
    expect(searchShortcodes(shortcodes, 'heart', 3)[0].name).toBe('heart');
    expect(searchShortcodes(shortcodes, 'a', 5)).toHaveLength(5);
  });

  it('ranks preferred emoji first within a group, then by name', () => {
    const names = (q: string, preferred: string[]) =>
      searchShortcodes(shortcodes, q, 8, preferred).map((s) => s.name);
    // Alphabetically 👎 leads; preferred, 👍 does.
    expect(names('thu', [])[0]).toBe('thumbsdown');
    expect(names('thu', ['👍'])[0]).toBe('thumbsup');
    // Earlier in the list wins; a skin-toned recent counts for its base.
    expect(names('thu', ['👎🏽', '👍'])[0]).toBe('thumbsdown');
    // The group order still holds: an exact name beats a preferred prefix.
    expect(names('joy', ['😹'])[0]).toBe('joy');
    expect(names('joy', ['😹'])[1]).toBe('joy_cat');
    // Variation selectors do not matter: a bare ❤ is ❤️.
    // `art` is exact, then `artist`-style prefixes, then the inner matches.
    expect(names('art', [])).not.toContain('heart');
    expect(names('art', ['❤']).slice(0, 4)).toEqual([
      'art',
      'articulated_lorry',
      'artist',
      'heart',
    ]);
  });

  it('finds nothing for nonsense', () => {
    expect(searchShortcodes(shortcodes, 'zzqx', 8)).toEqual([]);
  });
});

describe('emojiInText', () => {
  it('lists the distinct emoji in order of use, canonical', () => {
    expect(emojiInText('🎉 done 👍🏽 and ❤ ❤️ 🎉', index)).toEqual([
      '🎉',
      '👍🏽',
      '❤️',
    ]);
  });

  it('keeps a ZWJ sequence whole', () => {
    expect(emojiInText('pride 🏳️‍🌈', index)).toEqual(['🏳️‍🌈']);
  });

  it('skips text-presentation characters and plain digits', () => {
    expect(emojiInText('© 2026 ™ 1 # ok', index)).toEqual([]);
  });

  it('takes keycaps and flags', () => {
    expect(emojiInText('1️⃣ 🇰🇷', index)).toEqual(['1️⃣', '🇰🇷']);
  });

  it('caps how many it returns', () => {
    expect(emojiInText('😀😃😄😁😆', index, 3)).toEqual(['😀', '😃', '😄']);
  });
});
