import { describe, expect, it } from 'vitest';
import {
  caretInCode,
  caretInOpenFence,
  chatCodeRanges,
  chatLinks,
  chatMentionIds,
  chatPlainText,
  jumbomojiCount,
  maskChatCode,
  parseChatMarkdown,
  parseMentionBody,
  type Block,
  type Inline,
} from '../src/chat-markdown';
import { DOCUMENT_PATH_SOURCE } from '../src/document-link';

const ID = '0b6f3c2e-8a4d-4f1e-9c7b-2d5e6f708192';

const T = (v: string): Inline => ({ t: 'text', v });
const C = (v: string): Inline => ({ t: 'code', v });
const S = (...c: Inline[]): Inline => ({ t: 'strong', c });
const E = (...c: Inline[]): Inline => ({ t: 'em', c });
const X = (...c: Inline[]): Inline => ({ t: 'strike', c });
const M = (username: string, userId: string): Inline => ({
  t: 'mention',
  username,
  userId,
});
const P = (...c: Inline[]): Block => ({ t: 'para', c });
const J = (name: string): Inline => ({ t: 'emoji', name });

/** The inlines of a one-paragraph body. */
function inl(body: string): Inline[] {
  const blocks = parseChatMarkdown(body);
  expect(blocks).toHaveLength(1);
  expect(blocks[0].t).toBe('para');
  return (blocks[0] as { c: Inline[] }).c;
}

describe('inline formatting', () => {
  it.each<[string, Inline[]]>([
    ['*ship it*', [S(T('ship it'))]],
    ['**ship it**', [S(T('ship it'))]],
    ['***ship it***', [S(T('ship it'))]],
    ['_maybe_', [E(T('maybe'))]],
    ['~no~', [X(T('no'))]],
    ['~~no~~', [X(T('no'))]],
    ['2*3*4', [T('2*3*4')]],
    ['snake_case_name', [T('snake_case_name')]],
    ['a * b * c', [T('a * b * c')]],
    ['file~1', [T('file~1')]],
    ['__init__', [T('__init__')]],
    ['****x****', [T('****x****')]],
    ['~~~x~~~', [T('~~~x~~~')]],
    ['**x*', [T('**x*')]],
    ['안녕*하세요*', [T('안녕'), S(T('하세요'))]],
    ['안녕*굵게*요', [T('안녕'), S(T('굵게')), T('요')]],
    ['*_bold italic_*', [S(E(T('bold italic')))]],
    ['~*gone*~', [X(S(T('gone')))]],
    ['**a *b* c**', [S(T('a b c'))]],
    ['*unclosed', [T('*unclosed')]],
    ['closed*', [T('closed*')]],
    ['<b>hi</b>', [T('<b>hi</b>')]],
    ['#general', [T('#general')]],
    ['a*b*', [T('a*b*')]],
  ])('%j', (body, expected) => {
    expect(inl(body)).toEqual(expected);
  });

  it('does not cross a line break', () => {
    expect(inl('*a\nb*')).toEqual([T('*a\nb*')]);
  });
});

describe('escapes', () => {
  it.each<[string, Inline[]]>([
    ['\\*not bold\\*', [T('*not bold*')]],
    ['\\_x\\_', [T('_x_')]],
    ['\\~x\\~', [T('~x~')]],
    ['\\`x\\`', [T('`x`')]],
    [
      '\\[a](https://x.test)',
      [T('[a]('), { t: 'link', url: 'https://x.test', start: 5 }, T(')')],
    ],
    ['C:\\Users\\me', [T('C:\\Users\\me')]],
    ['\\d+\\.', [T('\\d+\\.')]],
  ])('%j', (body, expected) => {
    expect(inl(body)).toEqual(expected);
  });

  it.each([
    ['\\- not a list', '- not a list'],
    ['\\1. not a list', '1. not a list'],
    ['\\> not a quote', '> not a quote'],
    ['\\# not bold', '# not bold'],
    ['\\``` not a fence', '``` not a fence'],
    ['\\>>> not a quote', '>>> not a quote'],
  ])('escapes the block marker in %j', (body, text) => {
    expect(parseChatMarkdown(body)).toEqual([P(T(text))]);
  });
});

describe('code spans', () => {
  it.each<[string, Inline[]]>([
    ['`code`', [C('code')]],
    ['`` `x` ``', [C('`x`')]],
    ['` a `', [C('a')]],
    ['`  `', [C('  ')]],
    ['`*not bold*`', [C('*not bold*')]],
    ['`@[kim](7)`', [C('@[kim](7)')]],
    ['`https://x.test`', [C('https://x.test')]],
    ['`unmatched', [T('`unmatched')]],
    ['``a`', [T('``a`')]],
    ['`a\\`', [C('a\\')]],
    ['*`x`*', [S(C('x'))]],
  ])('%j', (body, expected) => {
    expect(inl(body)).toEqual(expected);
  });

  it('pairs only runs of the same length', () => {
    expect(inl('``a`b``')).toEqual([C('a`b')]);
  });
});

describe('mentions', () => {
  it('reads the token as an atom', () => {
    expect(inl('hi @[kim](7)!')).toEqual([T('hi '), M('kim', '7'), T('!')]);
  });

  it('keeps emphasis out of a username', () => {
    expect(inl('@[a_b_c](7) *x*')).toEqual([
      M('a_b_c', '7'),
      T(' '),
      S(T('x')),
    ]);
  });

  it('sits inside formatting', () => {
    expect(inl('*@[kim](7) please look*')).toEqual([
      S(M('kim', '7'), T(' please look')),
    ]);
  });

  it('reads broadcast tokens whose id starts with !', () => {
    expect(inl('@[channel](!channel) and @[here](!here)')).toEqual([
      M('channel', '!channel'),
      T(' and '),
      M('here', '!here'),
    ]);
    expect(chatMentionIds('@[here](!here) `@[channel](!channel)`')).toEqual([
      '!here',
    ]);
  });

  it('is never a named link', () => {
    expect(inl('@[kim](https://x.test)')).toEqual([M('kim', 'https://x.test')]);
  });

  it('wins over a bare link it sits in', () => {
    expect(inl('https://x.test/@[kim](7)')).toEqual([
      { t: 'link', url: 'https://x.test/', start: 0 },
      M('kim', '7'),
    ]);
  });

  it('refuses a named link that would swallow a token', () => {
    expect(inl('[a](https://x.test/@[kim](7))')).toEqual([
      T('[a]('),
      { t: 'link', url: 'https://x.test/', start: 4 },
      M('kim', '7'),
      T(')'),
    ]);
  });
});

describe('links', () => {
  it('trims * and ~ off a bolded link, keeps _', () => {
    expect(inl('*see https://x.test/a*')).toEqual([
      S(T('see '), { t: 'link', url: 'https://x.test/a', start: 5 }),
    ]);
    expect(inl('~https://x.test/a~')).toEqual([
      X({ t: 'link', url: 'https://x.test/a', start: 1 }),
    ]);
    expect(inl('https://x.test/?at=ab_')).toEqual([
      { t: 'link', url: 'https://x.test/?at=ab_', start: 0 },
    ]);
  });

  it('trims sentence punctuation', () => {
    expect(inl('see https://x.test/a.')).toEqual([
      T('see '),
      { t: 'link', url: 'https://x.test/a', start: 4 },
      T('.'),
    ]);
  });

  it('reads a bare document path only at a boundary', () => {
    expect(inl(`see /s/${ID}`)).toEqual([
      T('see '),
      { t: 'link', url: `/s/${ID}`, start: 4 },
    ]);
    expect(inl(`x/s/${ID}`)).toEqual([T(`x/s/${ID}`)]);
    expect(inl(`_see /s/${ID}_`)).toEqual([
      E(T('see '), { t: 'link', url: `/s/${ID}`, start: 5 }),
    ]);
  });

  it('reads named links', () => {
    expect(inl('[Q4 budget](https://app.test/s/1)')).toEqual([
      {
        t: 'named',
        label: 'Q4 budget',
        url: 'https://app.test/s/1',
        start: 12,
      },
    ]);
    expect(inl(`[doc](/s/${ID}?at=x)`)).toEqual([
      { t: 'named', label: 'doc', url: `/s/${ID}?at=x`, start: 6 },
    ]);
    expect(inl('*[x](https://a.test)*')).toEqual([
      S({ t: 'named', label: 'x', url: 'https://a.test', start: 5 }),
    ]);
  });

  it.each([
    '[x](javascript:alert(1))',
    '[x](data:text/html,hi)',
    '[x](https://a.test/b c)',
    '[x](/w/1/chat)',
    '[](https://a.test)',
    '[x](https://)',
    `[${'a'.repeat(201)}](https://a.test)`,
  ])('refuses %j as a named link', (body) => {
    expect(inl(body).some((n) => n.t === 'named')).toBe(false);
  });

  it('keeps the label plain', () => {
    expect(inl('[*a*](https://a.test)')).toEqual([
      { t: 'named', label: '*a*', url: 'https://a.test', start: 6 },
    ]);
  });
});

describe('custom emoji', () => {
  const parse = parseChatMarkdown;

  it('reads :name: at line start, after whitespace or (', () => {
    expect(parse(':shipit:')).toEqual([P(J('shipit'))]);
    expect(parse('ship :shipit: now')).toEqual([
      P(T('ship '), J('shipit'), T(' now')),
    ]);
    expect(parse('(:party-parrot:)')).toEqual([
      P(T('('), J('party-parrot'), T(')')),
    ]);
    expect(parse('done :ok_1:.')).toEqual([P(T('done '), J('ok_1'), T('.'))]);
    expect(parse(':ab:!')).toEqual([P(J('ab'), T('!'))]);
    expect(parse('a\n:ab:')).toEqual([P(T('a\n'), J('ab'))]);
  });

  it('reads touching atoms as several, as Slack does', () => {
    expect(parse(':aa::bb:')).toEqual([P(J('aa'), J('bb'))]);
    expect(parse(':aa::bb::cc: x')).toEqual([
      P(J('aa'), J('bb'), J('cc'), T(' x')),
    ]);
    // The run must end cleanly, or none of it is emoji.
    expect(parse(':aa::bb:x')).toEqual([P(T(':aa::bb:x'))]);
    expect(parse(':aa::b:')).toEqual([P(T(':aa::b:'))]);
  });

  it('reads :name: inside emphasis', () => {
    expect(parse('*:shipit:*')).toEqual([P(S(J('shipit')))]);
    expect(parse('_:ab:_')).toEqual([P(E(J('ab')))]);
    expect(parse('~:ab: gone~')).toEqual([P(X(J('ab'), T(' gone')))]);
  });

  it('leaves times, words, urls and code alone', () => {
    for (const body of [
      '10:30:45',
      'a:b:c',
      'x:ab: y',
      ':ab:c',
      ':ab:가',
      '::',
      ':a:',
      ':Ab:',
      ':ab cd:',
      `:${'a'.repeat(33)}:`,
      ':ab',
      '\\:ab:',
    ]) {
      expect(parse(body), body).toEqual([P(T(body))]);
    }
    expect(parse(`:${'a'.repeat(32)}:`)).toEqual([P(J('a'.repeat(32)))]);
    expect(parse('`:ab:`')).toEqual([P(C(':ab:'))]);
    expect(parse('```\n:ab:\n```')).toEqual([
      { t: 'fence', lang: null, v: ':ab:', closed: true },
    ]);
    expect(parse('https://x.test/:ab:/c')).toEqual([
      P({ t: 'link', url: 'https://x.test/:ab:/c', start: 0 }),
    ]);
  });

  it('shows as :name: in plain text', () => {
    expect(chatPlainText('ship *:shipit:* :aa::bb:')).toBe(
      'ship :shipit: :aa::bb:',
    );
  });
});

describe('blocks', () => {
  it('reads a fence with a language label', () => {
    expect(parseChatMarkdown('```ts\nconst a = 1\n```')).toEqual([
      { t: 'fence', lang: 'ts', v: 'const a = 1', closed: true },
    ]);
  });

  it('reads a one-line fence', () => {
    expect(parseChatMarkdown('```npm i```')).toEqual([
      { t: 'fence', lang: null, v: 'npm i', closed: true },
    ]);
  });

  it('keeps content on the opener and closer lines', () => {
    expect(parseChatMarkdown('```npm i\nnpm t```')).toEqual([
      { t: 'fence', lang: null, v: 'npm i\nnpm t', closed: true },
    ]);
    expect(parseChatMarkdown('```ts  \nx\n```  ')).toEqual([
      { t: 'fence', lang: 'ts', v: 'x', closed: true },
    ]);
  });

  it('nests a 3-backtick fence in a 4-backtick one', () => {
    expect(parseChatMarkdown('````\n```\nx\n```\n````')).toEqual([
      { t: 'fence', lang: null, v: '```\nx\n```', closed: true },
    ]);
  });

  it('runs an unclosed fence to the end', () => {
    expect(parseChatMarkdown('hi\n```\n*a*\n@[kim](7)')).toEqual([
      P(T('hi')),
      { t: 'fence', lang: null, v: '*a*\n@[kim](7)', closed: false },
    ]);
  });

  it('consumes the newlines around a block', () => {
    expect(parseChatMarkdown('a\n```\nx\n```\nb')).toEqual([
      P(T('a')),
      { t: 'fence', lang: null, v: 'x', closed: true },
      P(T('b')),
    ]);
  });

  it('keeps paragraph newlines, blank lines included', () => {
    expect(parseChatMarkdown('a\n\nb')).toEqual([P(T('a\n\nb'))]);
  });

  it('reads quotes', () => {
    expect(parseChatMarkdown('> quoted\n> *more*\nafter')).toEqual([
      { t: 'quote', c: [T('quoted\n'), S(T('more'))] },
      P(T('after')),
    ]);
    expect(parseChatMarkdown('>\n> > x')).toEqual([
      { t: 'quote', c: [T('\n> x')] },
    ]);
    expect(parseChatMarkdown('>not a quote')).toEqual([P(T('>not a quote'))]);
  });

  it('quotes the rest of the message after >>>', () => {
    expect(parseChatMarkdown('a\n>>> rest\n- not a list\n```x')).toEqual([
      P(T('a')),
      { t: 'quote', c: [T('rest\n- not a list\n```x')] },
    ]);
  });

  it('reads nested bullet lists', () => {
    expect(parseChatMarkdown('- a\n  - b\n- c')).toEqual([
      {
        t: 'list',
        ordered: false,
        start: 1,
        items: [
          {
            c: [T('a')],
            children: {
              t: 'list',
              ordered: false,
              start: 1,
              items: [{ c: [T('b')], children: null }],
            },
          },
          { c: [T('c')], children: null },
        ],
      },
    ]);
  });

  it('accepts every bullet marker and tab indentation', () => {
    const [list] = parseChatMarkdown('* a\n+ b\n• c\n\t- d');
    expect(list.t).toBe('list');
    if (list.t !== 'list') return;
    expect(list.items.map((i) => i.c)).toEqual([[T('a')], [T('b')], [T('c')]]);
    expect(list.items[2].children?.items[0].c).toEqual([T('d')]);
  });

  it('clamps nesting to three levels', () => {
    const [list] = parseChatMarkdown(
      '- 1\n  - 2\n    - 3\n      - 4\n        - 5',
    );
    if (list.t !== 'list') throw new Error('not a list');
    const l2 = list.items[0].children!;
    const l3 = l2.items[0].children!;
    expect(l3.items.map((i) => i.c)).toEqual([[T('3')], [T('4')], [T('5')]]);
    expect(l3.items.every((i) => i.children === null)).toBe(true);
  });

  it('reads ordered lists with their start', () => {
    expect(parseChatMarkdown('3. third\n4) fourth')).toEqual([
      {
        t: 'list',
        ordered: true,
        start: 3,
        items: [
          { c: [T('third')], children: null },
          { c: [T('fourth')], children: null },
        ],
      },
    ]);
    expect(parseChatMarkdown('2024. was a year')).toEqual([
      P(T('2024. was a year')),
    ]);
  });

  it('ends a list at a non-item line and at a kind change', () => {
    const blocks = parseChatMarkdown('- a\ntext\n1. b\n- c');
    expect(blocks.map((b) => b.t)).toEqual(['list', 'para', 'list', 'list']);
  });

  it('renders # lines as bold lines, not headings', () => {
    expect(parseChatMarkdown('## Plan\n#general')).toEqual([
      { t: 'boldline', c: [T('Plan')] },
      P(T('#general')),
    ]);
    expect(parseChatMarkdown('#### four')).toEqual([P(T('#### four'))]);
  });

  it('parses formatting inside list items', () => {
    const [list] = parseChatMarkdown('- *a* `b`');
    if (list.t !== 'list') throw new Error('not a list');
    expect(list.items[0].c).toEqual([S(T('a')), T(' '), C('b')]);
  });
});

describe('chatPlainText', () => {
  it('drops markers and keeps the words', () => {
    expect(
      chatPlainText(
        '## Plan\n*ship* _it_ ~now~ `code` @[kim](7) [docs](https://a.test)\n> q\n- a\n  - b\n3. c\n```ts\nx\n```\n\\*lit\\*',
      ),
    ).toBe('Plan\nship it now code @kim docs\nq\n• a\n  • b\n3. c\nx\n*lit*');
  });

  it('is the body itself for plain text', () => {
    expect(chatPlainText('hello\n\nworld')).toBe('hello\n\nworld');
  });
});

describe('chatLinks and code', () => {
  it('lists links outside code in body order', () => {
    const body = `a https://x.test \`https://y.test\` [n](/s/${ID})\n\`\`\`\nhttps://z.test\n\`\`\``;
    expect(chatLinks(body)).toEqual([
      { start: 2, url: 'https://x.test' },
      { start: body.indexOf(`/s/${ID}`), url: `/s/${ID}` },
    ]);
  });

  it('masks code with spaces, keeping length and newlines', () => {
    const body = 'a `@[kim](7)` b\n```\n@[x](1)\n```\nc';
    const masked = maskChatCode(body);
    expect(masked).toHaveLength(body.length);
    expect(masked).toBe(`a ${' '.repeat(11)} b\n   \n       \n   \nc`);
    expect(chatCodeRanges(body)).toEqual([
      [2, 13],
      [16, 31],
    ]);
  });

  it('reads mention ids outside code only', () => {
    expect(chatMentionIds('@[a](1) `@[b](2)` *@[c](3)*\n```\n@[d](4)')).toEqual(
      ['1', '3'],
    );
  });
});

describe('caret helpers', () => {
  it('knows an open fence', () => {
    expect(caretInOpenFence('```', 3)).toBe(true);
    expect(caretInOpenFence('```ts\nx', 7)).toBe(true);
    expect(caretInOpenFence('```\nx\n```', 9)).toBe(false);
    expect(caretInOpenFence('```npm i```', 11)).toBe(false);
    expect(caretInOpenFence('```\nx\n```', 5)).toBe(true);
    expect(caretInOpenFence('hello', 5)).toBe(false);
  });

  it('knows code being typed', () => {
    expect(caretInCode('see `@ki', 8)).toBe(true);
    expect(caretInCode('see `x` @ki', 11)).toBe(false);
    expect(caretInCode('see `x @ki` y', 10)).toBe(true);
    expect(caretInCode('```\n@ki', 7)).toBe(true);
    expect(caretInCode('```\nx\n```', 9)).toBe(false);
    expect(caretInCode('\\`@ki', 5)).toBe(false);
    expect(caretInCode('`a`\n@ki', 7)).toBe(false);
  });
});

/** A seeded PRNG (mulberry32), so a failure reproduces. */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ALPHABET = [
  ...'*_~`>#-•[]()@\\/:. \na가1',
  'https://x.test/a',
  `/s/${ID}`,
  '@[kim](7)',
  '](',
  '```',
  '- ',
  '1. ',
  '> ',
  ':ab:',
];

function randomBody(next: () => number): string {
  const len = Math.floor(next() * 60);
  let out = '';
  for (let k = 0; k < len; k += 1) {
    out += ALPHABET[Math.floor(next() * ALPHABET.length)];
  }
  return out;
}

/**
 * Every non-marker character the AST carries, for the lossless check; with
 * `shown`, only what a reader sees (no mention ids, no named-link urls).
 */
function astChars(blocks: Block[], shown = false): string {
  const inline = (c: Inline[]): string =>
    c
      .map((n) => {
        switch (n.t) {
          case 'text':
          case 'code':
            return n.v;
          case 'mention':
            return n.username + (shown ? '' : n.userId);
          case 'link':
            return n.url;
          case 'named':
            return n.label + (shown ? '' : n.url);
          case 'emoji':
            return n.name;
          default:
            return inline(n.c);
        }
      })
      .join('');
  const list = (l: Extract<Block, { t: 'list' }>): string =>
    l.items
      .map((i) => inline(i.c) + (i.children ? list(i.children) : ''))
      .join('');
  return blocks
    .map((b) =>
      b.t === 'fence'
        ? (b.lang ?? '') + b.v
        : b.t === 'list'
          ? list(b)
          : inline(b.c),
    )
    .join('');
}

const count = (s: string, ch: string) => s.split(ch).length - 1;

/**
 * The links the renderer found before markdown: `URL_RE` over the text
 * between mention tokens. Per line, since tokens no longer span lines.
 */
function oldBodyLinks(body: string): Array<{ start: number; url: string }> {
  const out: Array<{ start: number; url: string }> = [];
  let base = 0;
  for (const line of body.split('\n')) {
    out.push(...oldLineLinks(line, base));
    base += line.length + 1;
  }
  return out;
}

/** Mention tokens, per line, as `{ start, url }` spans of the token. */
function oldTokens(body: string): Array<{ start: number; url: string }> {
  const out: Array<{ start: number; url: string }> = [];
  let offset = 0;
  for (const line of body.split('\n')) {
    for (const seg of parseMentionBody(line)) {
      const text =
        seg.type === 'text' ? seg.value : `@[${seg.username}](${seg.userId})`;
      if (seg.type === 'mention') out.push({ start: offset, url: text });
      offset += text.length;
    }
    offset += 1;
  }
  return out;
}

function oldLineLinks(
  body: string,
  base: number,
): Array<{ start: number; url: string }> {
  const re = new RegExp(
    `https?://[^\\s<>"]+|(?<lead>^|[\\s(<])${DOCUMENT_PATH_SOURCE}(?![0-9A-Za-z-])(?:[?#][^\\s<>"]*)?`,
    'g',
  );
  const out: Array<{ start: number; url: string }> = [];
  let offset = base;
  for (const seg of parseMentionBody(body)) {
    if (seg.type === 'mention') {
      offset += `@[${seg.username}](${seg.userId})`.length;
      continue;
    }
    for (const m of seg.value.matchAll(re)) {
      const lead = m.groups?.lead?.length ?? 0;
      const url = m[0].slice(lead).replace(/[.,!?;:'")\]]+$/, '');
      out.push({ start: offset + (m.index ?? 0) + lead, url });
    }
    offset += seg.value.length;
  }
  return out;
}

describe('properties', () => {
  const next = rng(20261202);
  const bodies = Array.from({ length: 3000 }, () => randomBody(next));

  it('never throws, and accounts for every letter', () => {
    for (const body of bodies) {
      const blocks = parseChatMarkdown(body);
      const chars = astChars(blocks);
      for (const ch of ['a', '가']) {
        expect(count(chars, ch), body).toBe(count(body, ch));
      }
    }
  });

  it('chatPlainText keeps every letter and no consumed marker', () => {
    for (const body of bodies) {
      const text = chatPlainText(body);
      const shown = astChars(parseChatMarkdown(body), true);
      expect(count(text, '가'), body).toBe(count(shown, '가'));
      // Backticks only ever leave: code drops its delimiters.
      expect(count(text, '`')).toBeLessThanOrEqual(count(body, '`'));
      expect(count(text, '*')).toBeLessThanOrEqual(count(body, '*'));
      expect(count(text, '_')).toBeLessThanOrEqual(count(body, '_'));
    }
  });

  it('chatPlainText is never longer than a body without lists', () => {
    for (const body of bodies) {
      if (parseChatMarkdown(body).some((b) => b.t === 'list')) continue;
      expect(chatPlainText(body).length, body).toBeLessThanOrEqual(body.length);
    }
  });

  it('chatLinks agrees with the old linkifier outside code', () => {
    for (const body of bodies) {
      const masked = maskChatCode(body);
      expect(masked).toHaveLength(body.length);
      const old = oldBodyLinks(body);
      // Named links' source spans: `[` to `)`.
      const spans: Array<[number, number]> = [];
      const inNamed = (pos: number) =>
        spans.some(([from, to]) => pos >= from && pos < to);
      const named = new Set(
        parseChatMarkdown(body).flatMap(function walk(b: Block): number[] {
          const ins = (c: Inline[]): number[] =>
            c.flatMap((n) =>
              n.t === 'named'
                ? (spans.push([
                    n.start - 2 - n.label.length,
                    n.start + n.url.length + 1,
                  ]),
                  [n.start])
                : n.t === 'strong' || n.t === 'em' || n.t === 'strike'
                  ? ins(n.c)
                  : [],
            );
          if (b.t === 'fence') return [];
          if (b.t === 'list') {
            return b.items.flatMap((i) =>
              ins(i.c).concat(i.children ? walk(i.children) : []),
            );
          }
          return ins(b.c);
        }),
      );
      for (const link of chatLinks(body)) {
        if (named.has(link.start)) continue;
        // A bare link is one the old renderer found at the same place, less
        // the `*` / `~` it now sheds.
        const match = old.find((o) => o.start === link.start);
        if (match) {
          expect(match.url.startsWith(link.url), body).toBe(true);
          continue;
        }
        // Else the old link or token that swallowed it started inside what
        // is now code, or is now a named link whose url ends at its `)`.
        const cover = [...old, ...oldTokens(body)].find(
          (o) => o.start < link.start && link.start < o.start + o.url.length,
        );
        expect(cover, JSON.stringify([body, link])).toBeDefined();
        expect(
          masked[cover!.start] === ' ' || inNamed(cover!.start),
          JSON.stringify([body, link, cover]),
        ).toBe(true);
      }
      // And every old link is still a link, unless it starts in code, in a
      // named link (whose label is plain text), or inside a longer link the
      // parser now reads from an earlier start.
      const links = chatLinks(body);
      for (const o of old) {
        if (masked[o.start] === ' ' || inNamed(o.start)) continue;
        expect(
          links.some(
            (l) => l.start <= o.start && o.start < l.start + l.url.length,
          ),
          JSON.stringify([body, o]),
        ).toBe(true);
      }
    }
  });
});

describe('adversarial input at the 4,000-character cap', () => {
  const cases: Array<[string, string]> = [
    ['4,000 *', '*'.repeat(4000)],
    ['4,000 backticks', '`'.repeat(4000)],
    ['`a × 2,000', '`a'.repeat(2000)],
    ['*a × 1,333', '*a '.repeat(1333)],
    ['_a_ nesting', '_*~'.repeat(666) + 'x' + '~*_'.repeat(666)],
    ['2,000 lines of >', '>\n'.repeat(2000)],
    [
      'nested list lines',
      Array.from({ length: 650 }, (_, k) => `${'  '.repeat(k % 3)}- x`).join(
        '\n',
      ),
    ],
    ['4,000 [', '['.repeat(4000)],
    ['@[ and ]( fragments', '@[a](@[b]('.repeat(400)],
    ['named links sharing one )', '[x](http://a'.repeat(330) + ')'],
    ['mixed runs', '`` ` ``` '.repeat(400)],
    [
      'URL with long punctuation tail',
      'https://x.test/' + '.'.repeat(3980) + 'x',
    ],
    ['escapes', '\\*'.repeat(2000)],
    ['spaces then a fence', ' '.repeat(3990) + '```'],
  ];

  it.each(cases)('%s', (_name, body) => {
    expect(body.length).toBeLessThanOrEqual(4100);
    // Warm up once, then keep the best of five runs: a super-linear parse
    // costs 100× the budget, while one sample under a parallel test run
    // can lose 10ms+ to the scheduler.
    parseChatMarkdown(body);
    let elapsed = Infinity;
    for (let run = 0; run < 5; run++) {
      const t0 = performance.now();
      parseChatMarkdown(body);
      chatPlainText(body);
      maskChatCode(body);
      caretInCode(body, body.length);
      elapsed = Math.min(elapsed, performance.now() - t0);
    }
    expect(elapsed).toBeLessThan(20);
  });

  it('keeps inline nesting bounded', () => {
    const body = '_*~'.repeat(600) + 'x' + '~*_'.repeat(600);
    const depth = (c: Inline[]): number =>
      Math.max(
        0,
        ...c.map((n) =>
          n.t === 'strong' || n.t === 'em' || n.t === 'strike'
            ? 1 + depth(n.c)
            : 0,
        ),
      );
    expect(depth(inl(body))).toBeLessThanOrEqual(3);
  });
});

describe('jumbomojiCount', () => {
  const count = (body: string) => jumbomojiCount(parseChatMarkdown(body));

  it('counts a body of one to three emoji and nothing else', () => {
    expect(count('👍')).toBe(1);
    expect(count(' 🎉 🎉 ')).toBe(2);
    expect(count('❤️🔥👀')).toBe(3);
  });

  it('counts a sequence as one emoji', () => {
    expect(count('👩‍💻')).toBe(1);
    expect(count('👍🏽')).toBe(1);
    expect(count('🇰🇷')).toBe(1);
    expect(count('❤️‍🔥')).toBe(1);
    expect(count('#️⃣')).toBe(1);
    expect(count('🏴󠁧󠁢󠁳󠁣󠁴󠁿')).toBe(1);
  });

  it('is 0 past three emoji or with any other text', () => {
    expect(count('👍👍👍👍')).toBe(0);
    expect(count('ok 👍')).toBe(0);
    expect(count('1')).toBe(0);
    expect(count('')).toBe(0);
  });

  it('is 0 for a text-style character written without U+FE0F', () => {
    expect(count('©')).toBe(0);
    expect(count('❤')).toBe(0);
  });

  it('counts known custom emoji with the predicate', () => {
    const known = (name: string) => name !== 'nope';
    const custom = (body: string) =>
      jumbomojiCount(parseChatMarkdown(body), known);
    expect(custom(':shipit:')).toBe(1);
    expect(custom(' :aa: :bb: ')).toBe(2);
    expect(custom(':aa::bb:👍')).toBe(0); // 👍 right after a closer: text
    expect(custom(':aa: 👍 :bb:')).toBe(3);
    expect(custom(':aa: 👍👍 :bb:')).toBe(0);
    expect(custom(':nope:')).toBe(0);
    expect(custom(':aa: ok')).toBe(0);
    expect(custom('*:aa:*')).toBe(0);
    expect(custom('👍')).toBe(1);
  });

  it('is 0 for custom emoji without the predicate', () => {
    expect(count(':shipit:')).toBe(0);
    expect(count(':aa: 👍')).toBe(0);
  });

  it('is 0 for emoji in code or formatting', () => {
    expect(count('`👍`')).toBe(0);
    expect(count('*👍*')).toBe(0);
    expect(count('> 👍')).toBe(0);
  });
});
