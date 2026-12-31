// Tests for the docs site's agent-readable output (llms.txt, llms-full.txt,
// and the per-page .md copies) built by packages/documentation/.vitepress/llms.mjs.
//
// The generator runs from VitePress's `buildEnd`, so `pnpm documentation build`
// (a verify:self lane) already fails when a sidebar link has no page. These
// tests pin the shape on a planted tree under the OS temp directory, and run
// the generator over the real pages to catch frontmatter or links it cannot
// handle, without a VitePress build.

import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  buildLlmsFiles,
  componentsToMarkdown,
  isListed,
  pageForLink,
  markdownAlternateHref,
  sidebarSections,
  splitFrontmatter,
  withIndexNote,
  writeLlmsFiles,
} from '../../packages/documentation/.vitepress/llms.mjs';
import { AUDIENCE_PATHS } from '../../packages/documentation/.vitepress/theme/audiences.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const docsRoot = path.join(repoRoot, 'packages/documentation');

function withTree(files, body) {
  const root = mkdtempSync(path.join(tmpdir(), 'docs-llms-'));
  try {
    for (const [rel, contents] of Object.entries(files)) {
      const abs = path.join(root, 'src', rel);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, contents);
    }
    return body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const page = (title, description, body) =>
  `---\ntitle: ${title}\ndescription: ${description}\ntype: how-to\n---\n\n# ${title}\n\n${body}\n`;

const PLANTED = {
  'index.md': page('Acme', 'Acme is an office suite.', 'Start at [the guide](/start/guide).'),
  'start/guide.md': page(
    'Getting started',
    'Sign in and make a sheet.',
    [
      'See [sharing](./share) and [the CLI](/dev/cli/#install), or [the stub](/old).',
      '![Shot](/images/shot.png)',
      'Use [`cli docs move`](/dev/cli/) or run `[x](/not-a-link)`.',
      'Jump to [a section](#later).',
      '```md',
      '[inside a fence](/start/share)',
      '```',
      '## Later',
    ].join('\n\n'),
  ),
  'start/share.md': page('"Share: a doc"', 'Make a share link.', 'Body.'),
  'start/orphan.md': page('Orphan', 'No sidebar entry.', 'Body.'),
  'dev/cli/index.md': page('Install the CLI', 'Install it.', 'Body.'),
  'old.md': '---\n# Moved.\nsearch: false\nhead:\n  - - meta\n    - http-equiv: refresh\n---\n\nMoved.\n',
  'wip.md': '---\ntitle: WIP\ndraft: true\n---\n\n# WIP\n',
};

const SIDEBAR = {
  // Declared first on purpose: the root sidebar must still lead.
  '/dev/': [{ text: 'Developers', items: [{ text: 'CLI', link: '/dev/cli/' }] }],
  '/': [
    {
      text: 'Get started',
      collapsed: true,
      items: [
        { text: 'Guide', link: '/start/guide' },
        { text: 'Share', link: '/start/share' },
        { text: 'GitHub', link: 'https://github.com/acme' },
      ],
    },
  ],
};

function planted(root, overrides = {}) {
  return {
    srcDir: path.join(root, 'src'),
    outDir: path.join(root, 'dist'),
    pages: Object.keys(PLANTED),
    origin: 'https://acme.test',
    base: '/docs/',
    title: 'Acme',
    description: 'How to use Acme.',
    sidebar: SIDEBAR,
    ...overrides,
  };
}

test('llms.txt has an H1, a summary, and sidebar sections in root-first order', () => {
  withTree(PLANTED, (root) => {
    const txt = buildLlmsFiles(planted(root)).files.get('llms.txt');
    const lines = txt.split('\n');
    assert.equal(lines[0], '# Acme');
    assert.equal(lines[2], '> How to use Acme.');
    assert.ok(txt.includes('Acme is an office suite.'));
    const headings = lines.filter((l) => l.startsWith('## '));
    assert.deepEqual(headings, ['## Get started', '## Developers', '## More pages']);
  });
});

test('every sidebar page is listed with its .md URL, title, and description', () => {
  withTree(PLANTED, (root) => {
    const txt = buildLlmsFiles(planted(root)).files.get('llms.txt');
    assert.ok(txt.includes('- [Getting started](https://acme.test/docs/start/guide.md): Sign in and make a sheet.'));
    assert.ok(txt.includes('- [Share: a doc](https://acme.test/docs/start/share.md): Make a share link.'));
    assert.ok(txt.includes('- [Install the CLI](https://acme.test/docs/dev/cli/index.md): Install it.'));
    assert.ok(!txt.includes('github.com'), 'external sidebar links are not pages');
  });
});

test('pages off the sidebar land under More pages, home first; stubs and drafts are left out', () => {
  withTree(PLANTED, (root) => {
    const { files } = buildLlmsFiles(planted(root));
    const more = files.get('llms.txt').split('## More pages')[1].trim().split('\n');
    assert.deepEqual(more, [
      '- [Acme](https://acme.test/docs/index.md): Acme is an office suite.',
      '- [Orphan](https://acme.test/docs/start/orphan.md): No sidebar entry.',
    ]);
    assert.ok(!files.has('old.md'));
    assert.ok(!files.has('wip.md'));
  });
});

test('the .md copy drops frontmatter and makes links absolute, leaving code alone', () => {
  withTree(PLANTED, (root) => {
    const md = buildLlmsFiles(planted(root)).files.get('start/guide.md');
    assert.ok(md.startsWith('# Getting started\n'));
    assert.ok(md.includes('[sharing](https://acme.test/docs/start/share.md)'));
    assert.ok(md.includes('[the CLI](https://acme.test/docs/dev/cli/index.md#install)'));
    assert.ok(md.includes('[the stub](https://acme.test/docs/old)'), 'an unlisted page keeps its HTML URL');
    assert.ok(md.includes('![Shot](https://acme.test/docs/images/shot.png)'));
    assert.ok(md.includes('[`cli docs move`](https://acme.test/docs/dev/cli/index.md)'));
    assert.ok(md.includes('`[x](/not-a-link)`'));
    assert.ok(md.includes('[inside a fence](/start/share)'));
    assert.ok(md.includes('[a section](#later)'));
  });
});

test('llms-full.txt concatenates pages with title headers, sources, and absolute anchors', () => {
  withTree(PLANTED, (root) => {
    const full = buildLlmsFiles(planted(root)).files.get('llms-full.txt');
    assert.ok(full.startsWith('# Acme\n'));
    assert.ok(full.includes('# Getting started\n\nSource: https://acme.test/docs/start/guide.md\n'));
    assert.ok(full.includes('[a section](https://acme.test/docs/start/guide.md#later)'));
    assert.ok(!full.includes('title: '), 'frontmatter stays out');
    assert.equal(full.match(/^# Getting started$/gm).length, 1, 'the page H1 is not repeated');
    assert.ok(full.indexOf('# Getting started') < full.indexOf('# Install the CLI'), 'llms.txt order');
  });
});

test('writeLlmsFiles writes every listed .md beside llms.txt', () => {
  withTree(PLANTED, (root) => {
    const { entries } = writeLlmsFiles(planted(root));
    const out = path.join(root, 'dist');
    assert.ok(existsSync(path.join(out, 'llms.txt')));
    assert.ok(existsSync(path.join(out, 'llms-full.txt')));
    assert.equal(entries.length, 5);
    for (const entry of entries) assert.ok(existsSync(path.join(out, entry.file)), entry.file);
  });
});

test('a sidebar link with no page fails the build', () => {
  withTree(PLANTED, (root) => {
    const sidebar = { '/': [{ text: 'Get started', items: [{ text: 'Gone', link: '/start/gone' }] }] };
    assert.throws(() => buildLlmsFiles(planted(root, { sidebar })), /\/start\/gone/);
  });
});

test('helpers: frontmatter, listing, alternate href, array sidebars', () => {
  assert.deepEqual(splitFrontmatter('---\ntitle: "A: b"\nsearch: false\n---\nBody').data, { title: 'A: b', search: false });
  assert.equal(isListed({ search: false }), false);
  assert.equal(isListed({ unlisted: true }), false);
  assert.equal(isListed({ title: 'x' }), true);
  assert.equal(markdownAlternateHref('a/b.md', {}, '/docs/'), '/docs/a/b.md');
  assert.equal(markdownAlternateHref('a/b.md', { search: false }, '/docs/'), null);
  assert.equal(markdownAlternateHref('404.md', {}, '/docs/'), null);
  assert.deepEqual(sidebarSections([{ text: 'G', items: [{ text: 'A', link: '/a' }, { text: 'Sub', items: [{ text: 'B', link: '/b' }] }] }]), [
    { title: 'G', links: [{ text: 'A', link: '/a' }, { text: 'B', link: '/b' }] },
  ]);
});

function realPages(dir = docsRoot, prefix = '') {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.vitepress', 'public'].includes(entry.name)) continue;
    const rel = prefix + entry.name;
    if (entry.isDirectory()) out.push(...realPages(path.join(dir, entry.name), `${rel}/`));
    else if (rel.endsWith('.md') && rel !== 'README.md' && rel !== 'STYLE.md') out.push(rel);
  }
  return out;
}

const outsideCode = (md) =>
  md
    .replace(/^\s{0,3}(`{3,}|~{3,})[\s\S]*?^\s{0,3}\1`*\s*$/gm, '')
    .replace(/(`+)[^`]*?\1(?!`)/g, '');

test('the real pages: every titled page is emitted and no site-relative link survives', () => {
  const pages = realPages();
  const { files, entries } = buildLlmsFiles({
    srcDir: docsRoot,
    pages,
    origin: 'https://wafflebase.io',
    base: '/docs/',
    title: 'Wafflebase',
    description: 'Docs',
    sidebar: null,
  });
  const listed = pages.filter((p) => isListed(splitFrontmatter(readFileSync(path.join(docsRoot, p), 'utf8')).data));
  assert.equal(entries.length, listed.length);
  for (const entry of entries) {
    assert.ok(entry.description, `${entry.page} has a description`);
    const leftover = outsideCode(files.get(entry.file)).match(/\]\((?!https?:|mailto:|#)[^)]*\)/g);
    assert.equal(leftover, null, `${entry.page}: ${leftover}`);
  }
});

test('a cross-linked page stays in the section of the sidebar that owns its path', () => {
  const sections = sidebarSections({
    '/': [{ text: 'Use', items: [{ text: 'Start', link: '/start' }] }],
    '/agents/': [
      { text: 'Work with AI', items: [{ text: 'Connect', link: '/agents/connect' }] },
      { text: 'Claude Code and MCP', items: [{ text: 'MCP', link: '/developers/mcp' }, { text: 'Only here', link: '/developers/orphan' }] },
    ],
    '/developers/': [{ text: 'Build', items: [{ text: 'MCP', link: '/developers/mcp' }] }],
  });
  const where = Object.fromEntries(sections.flatMap((s) => s.links.map((l) => [l.link, s.title])));
  assert.equal(where['/developers/mcp'], 'Build');
  assert.equal(where['/developers/orphan'], 'Claude Code and MCP');
  assert.equal(where['/agents/connect'], 'Work with AI');
});

test('component tags become plain Markdown in the agent copy', () => {
  const md = componentsToMarkdown([
    '<script setup>',
    'import X from "./x.vue";',
    '</script>',
    '',
    '# Title',
    '',
    '<AudienceCards />',
    '',
    '<ClientTabs :tabs="[',
    "  { id: 'a', label: 'A' },",
    ']">',
    '<template #a>',
    '',
    '## Connect A',
    '',
    'Body.',
    '',
    '</template>',
    '</ClientTabs>',
    '',
  ].join('\n'));
  assert.doesNotMatch(md, /<script|<AudienceCards|<ClientTabs|<\/?template/);
  assert.match(md, /^# Title$/m);
  assert.match(md, /^## Connect A$/m);
  for (const p of AUDIENCE_PATHS) assert.ok(md.includes(`[${p.title}](${p.href})`), p.title);
});

test('component rewriting leaves fenced code alone, blank lines included', () => {
  const fenced = [
    '```vue',
    '<script setup>',
    'import X from "./x.vue";',
    '</script>',
    '',
    '',
    '',
    '<template>',
    '  <AudienceCards />',
    '</template>',
    '```',
  ].join('\n');
  const tilde = ['~~~', '<ClientTabs :tabs="[]">', '</ClientTabs>', '~~~'].join('\n');
  const md = componentsToMarkdown(
    ['# Title', '', '<template #a>', '', '', '', fenced, '', tilde, '</template>', ''].join('\n'),
  );
  assert.ok(md.includes(fenced), 'the backtick fence survives unchanged');
  assert.ok(md.includes(tilde), 'the tilde fence survives unchanged');
  assert.ok(!md.startsWith('<template'), 'prose tags outside the fence are still dropped');
  assert.doesNotMatch(md.split('```')[0], /\n{3,}/, 'blank runs outside fences collapse');
});

test('withIndexNote puts the index note under the H1, or first without one', () => {
  const url = 'https://acme.test/docs/llms.txt';
  assert.equal(
    withIndexNote('# Title\n\nBody.', url),
    `# Title\n\n> Documentation index: ${url}\n\nBody.`,
  );
  assert.equal(withIndexNote('Body.\n\n# Later', url), `> Documentation index: ${url}\n\nBody.\n\n# Later`);
});

test('llms.txt and llms-full.txt carry the agent instructions, pointing at emitted pages', () => {
  const head = 'Instructions for agents working in Wafflebase through its MCP server';
  withTree(PLANTED, (root) => {
    const { files } = buildLlmsFiles(planted(root));
    for (const name of ['llms.txt', 'llms-full.txt']) {
      const txt = files.get(name);
      assert.ok(txt.includes(`${head}:`), `${name} has the block with no pointers`);
      assert.ok(txt.includes('snapshot_document'), name);
      assert.ok(!txt.includes('connect a client:'), `${name} names no unemitted page`);
    }
  });
  const withPages = {
    ...PLANTED,
    'agents/connect.md': page('Connect', 'Connect a client.', 'Body.'),
    'developers/mcp.md': page('MCP', 'Every tool.', 'Body.'),
  };
  withTree(withPages, (root) => {
    const { files } = buildLlmsFiles(planted(root, { pages: Object.keys(withPages) }));
    const pointers =
      `${head} (connect a client: https://acme.test/docs/agents/connect.md; ` +
      'every tool: https://acme.test/docs/developers/mcp.md):';
    for (const name of ['llms.txt', 'llms-full.txt']) {
      assert.ok(files.get(name).includes(pointers), `${name} points at connect and tools`);
    }
  });
});

test('every docs landing card link names a real page', () => {
  const pages = new Set(realPages());
  for (const p of AUDIENCE_PATHS) {
    for (const href of [p.href, ...p.links.map((l) => l.href)]) {
      assert.ok(pageForLink(href, pages), `${p.title}: ${href}`);
    }
  }
});

test('another edition builds its own index under its prefix, with its own cards', () => {
  const files = {
    ...PLANTED,
    'ko/index.md': page('Acme KO', '오피스입니다.', '<AudienceCards />'),
    'ko/start/guide.md': page('시작하기', '시작합니다.', '[공유](/ko/start/share) 참고.'),
    'ko/start/share.md': page('공유', '공유합니다.', '본문.'),
  };
  withTree(files, (root) => {
    const { files: out, entries } = writeLlmsFiles(
      planted(root, {
        pages: Object.keys(files).filter((p) => p.startsWith('ko/')),
        sidebar: { '/ko/': [{ text: '시작', items: [{ text: '가이드', link: '/ko/start/guide' }] }] },
        prefix: 'ko/',
        otherLanguages: [{ name: 'English', prefix: '' }],
      }),
    );
    assert.equal(entries.length, 3);
    assert.ok(existsSync(path.join(root, 'dist/ko/llms.txt')) && !out.has('llms.txt'));
    const txt = out.get('ko/llms.txt');
    assert.ok(txt.includes('https://acme.test/docs/ko/llms-full.txt'));
    assert.ok(txt.includes('These docs in English: https://acme.test/docs/llms.txt'));
    assert.ok(out.get('ko/start/guide.md').includes('> Documentation index: https://acme.test/docs/ko/llms.txt'));
    assert.ok(out.get('ko/start/guide.md').includes('(https://acme.test/docs/ko/start/share.md)'));
    assert.ok(out.get('ko/index.md').includes('[문서 편집하기](https://acme.test/docs/ko/start/getting-started.html)'));
  });
});
