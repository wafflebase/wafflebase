// The Korean docs (`packages/documentation/ko/**`) stay in step with the
// English ones: same pages, headings, links, images, tables, and code. Tests
// for packages/documentation/scripts/sync-ko.mjs and .vitepress/ko.mjs.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { koLabel, localizeNav, localizeSidebar } from '../../packages/documentation/.vitepress/ko.mjs';
import { pageForLink } from '../../packages/documentation/.vitepress/llms.mjs';
import { AUDIENCE_PATHS, AUDIENCE_PATHS_KO } from '../../packages/documentation/.vitepress/theme/audiences.mjs';
import { DOCS_ROOT, koProblems, outline, pageProblems, sitePages, slugify, syncBody } from '../../packages/documentation/scripts/sync-ko.mjs';

test('every Korean page matches its English page', () => {
  const problems = [...koProblems()].map(([page, list]) => `${page}\n${list.map((p) => `  - ${p}`).join('\n')}`);
  assert.equal(
    problems.join('\n'),
    '',
    'update the Korean page with the English one, then run: node packages/documentation/scripts/sync-ko.mjs (STYLE.md, "Korean pages")',
  );
});

test('the MCP tool table lists the same kind for every tool', () => {
  const KIND = { Read: '읽기', Write: '쓰기', 'Write (overwrites)': '쓰기(덮어씀)', Sensitive: '민감' };
  const rows = (page) =>
    outline(readFileSync(path.join(DOCS_ROOT, page), 'utf8')).tables.find((t) => /^`list_documents`$/.test(t[2]?.[0])).slice(2);
  assert.deepEqual(
    rows('ko/developers/mcp.md').map((r) => [r[0], r[2]]),
    rows('developers/mcp.md').map((r) => [r[0], KIND[r[2]]]),
  );
});

test('anchors in links name a heading on the page they open', () => {
  const pages = new Set(sitePages());
  const ids = new Map();
  const idsOf = (page) => {
    if (!ids.has(page)) {
      const source = readFileSync(path.join(DOCS_ROOT, page), 'utf8');
      ids.set(page, new Set(outline(source).headings.map((h) => h.id)));
    }
    return ids.get(page);
  };
  const broken = [];
  for (const page of pages) {
    for (const target of outline(readFileSync(path.join(DOCS_ROOT, page), 'utf8')).targets) {
      const at = target.indexOf('#');
      if (at === -1 || !/^[/#]/.test(target)) continue;
      const to = at === 0 ? page : pageForLink(target, pages);
      if (!to || !idsOf(to).has(decodeURIComponent(target.slice(at + 1)))) broken.push(`${page}: ${target}`);
    }
  }
  assert.deepEqual(broken, []);
});

test('the landing cards mirror the English ones', () => {
  const hrefs = (cards) => cards.flatMap((c) => [c.href, ...c.links.map((l) => l.href)]);
  assert.deepEqual(hrefs(AUDIENCE_PATHS_KO), hrefs(AUDIENCE_PATHS).map((h) => `/ko${h}`));
});

test('nav and sidebar are derived, and a missing label throws', () => {
  assert.deepEqual(localizeSidebar({ '/': [{ text: 'Sheets', collapsed: true, items: [{ text: '1. Deploy to production', link: '/d#x' }] }] }), {
    '/ko/': [{ text: '스프레드시트', collapsed: true, items: [{ text: '1. 프로덕션에 배포하기', link: '/ko/d#x' }] }],
  });
  assert.deepEqual(localizeNav([{ text: 'Build', link: '/developers/', activeMatch: '^/developers/(?!self-hosting/)' }, { text: 'Build', link: 'https://example.com' }]), [
    { text: '개발하기', link: '/ko/developers/', activeMatch: '^/ko/developers/(?!self-hosting/)' },
    { text: '개발하기', link: 'https://example.com' },
  ]);
  assert.throws(() => koLabel('No such page'), /No such page/);
});

const EN = [
  '---', 'title: Sheets', 'description: D.', 'type: how-to', 'audience: editor', '---', '',
  '# Sheets', '', '## Add a row', '', '::: tip', 'See [charts](/sheets/charts#a) and `[x](/sheets/)`.', ':::', '',
  '```bash', 'run it # now', '```', '', '| Flag | Use |', '|---|---|', '| `--a` | A |', '',
].join('\n');
const KO = [
  '---', 'title: 스프레드시트', 'description: 설명.', 'type: how-to', 'audience: editor', '---', '',
  '# 스프레드시트', '', '## 행 추가하기', '', '::: tip', '[차트](/sheets/charts#a)와 `[x](/sheets/)`를 보세요.', ':::', '',
  '```bash', 'run it # 지금', '```', '', '| 플래그 | 용도 |', '|---|---|', '| `--a` | A |', '',
].join('\n');
const sync = (ko) => syncBody(ko, EN, new Set(['ko/sheets/charts.md', 'ko/sheets/index.md']));

test('syncing writes anchors, /ko/ links, and container titles, once', () => {
  const synced = sync(KO);
  assert.match(synced, /^## 행 추가하기 \{#add-a-row\}$/m);
  assert.match(synced, /^::: tip 팁$/m);
  assert.ok(synced.includes('[차트](/ko/sheets/charts#a)와 `[x](/sheets/)`를'), 'code is left alone');
  assert.equal(sync(synced), synced);
  assert.deepEqual(pageProblems(EN, synced), []);
});

test('a link in a heading keeps its /ko/ when the anchor is written', () => {
  const heading = '## [차트](/sheets/charts) 보기';
  assert.match(sync(KO.replace('## 행 추가하기', heading)), /^## \[차트\]\(\/ko\/sheets\/charts\) 보기 \{#add-a-row\}$/m);
});

test('a page with no twin is reported, in either direction', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'docs-ko-'));
  try {
    mkdirSync(path.join(root, 'ko'));
    writeFileSync(path.join(root, 'only-en.md'), EN);
    writeFileSync(path.join(root, 'ko/only-ko.md'), KO);
    writeFileSync(path.join(root, 'moved.md'), '---\nsearch: false\n---\n');
    assert.deepEqual([...koProblems(root)], [['ko/only-en.md', ['no Korean page']], ['ko/only-ko.md', ['no English page']]]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a drifted page is reported', () => {
  const synced = sync(KO);
  const found = (from, to) => pageProblems(EN, synced.replace(from, to)).join('\n');
  assert.match(found('{#add-a-row}', '{#other}'), /heading 2/);
  assert.match(found('(/ko/sheets/charts#a)', '(/ko/sheets/charts)'), /charts#a is missing/);
  assert.match(found('(/ko/sheets/charts#a)', '(/sheets/charts#a)'), /leaves the Korean pages/);
  assert.match(found('run it', 'run that'), /code block 1/);
  assert.match(found('| `--a` | A |\n', ''), /0 rows, not 1/);
  assert.match(found('`--a`', '`--b`'), /lists `--b`/);
  assert.match(found('::: tip', '::: warning'), /containers/);
  assert.match(found('::: tip', '**이동…**을 클릭하세요.\n\n::: tip'), /is not bold/);
  assert.doesNotMatch(found('::: tip', '**이동…** 항목과 **저장**을 클릭하세요.\n\n::: tip'), /not bold/);
  assert.match(found('type: how-to', 'type: tutorial'), /frontmatter type is tutorial/);
  assert.match(found('description: 설명.', 'description: D.'), /description is not in Korean/);
  assert.match(pageProblems(EN.replace('title: Sheets', 'title: New page'), synced).join('\n'), /no Korean label for "New page"/);
  assert.match(found('title: 스프레드시트', 'title: 시트'), /title is "시트"/);
});

test('slugify follows the rules VitePress uses for anchors', () => {
  assert.equal(slugify('Couldn’t upload: 2 rows'), 'couldn-t-upload-2-rows');
  assert.equal(slugify('1. Create the sheet'), '_1-create-the-sheet');
});
