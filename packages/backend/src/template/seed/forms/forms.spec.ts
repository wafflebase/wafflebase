import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { S3Client } from '@aws-sdk/client-s3';
import { DEFAULT_BLOCK_STYLE } from '@wafflebase/docs';
import type { DocsBlock } from '../../../yorkie/yorkie.types';
import { TEMPLATE_CATALOG } from '../catalog';
import { stringifyContent } from '../content-json';
import { selectSeeds } from '../sync-run';
import { loadCatalog, loadForms, pushForms } from './form-catalog';
import {
  encodePackage,
  packageHash,
  packageProblems,
  readFormDirectory,
  type FormPackage,
} from './form-package';
import { createFormStore, type FormStore } from './form-store';

const para = (id: string, text: string): DocsBlock => ({
  id,
  type: 'paragraph',
  inlines: [{ text, style: { fontSize: 10 } }],
  style: { ...DEFAULT_BLOCK_STYLE },
});

/** A made-up form of three lines, with everything the checks look at. */
function testForm(slug = 'kr-test-form.ko', law = '시험 규칙 별지 제1호서식') {
  const url = 'https://law.example.com/form';
  const form: FormPackage = {
    version: 1,
    slug,
    card: {
      title: '시험 신청서',
      description: `시험할 때 씁니다. ${law}(2024. 9. 13. 개정). 해당 기관이 제공하는 것이 아닙니다.`,
      category: 'operations/requests',
      tags: ['공공서식'],
    },
    provenance: {
      license: 'LicenseRef-KR-Copyright-Act-Art7',
      source: {
        url,
        sha256: 'a'.repeat(64),
        author: '시험부',
        retrievedAt: '2026-12-30',
      },
      form: { name: '시험 신청서', law, revised: '2024-09-13' },
      modifications: [],
      currency: {
        status: 'confirmed',
        checkedAt: '2026-12-31',
        note: 'Made up',
      },
      assets: [],
      checkedBy: 'forms.spec.ts',
      checkedAt: '2026-12-31',
    },
    fieldList: {
      version: 1,
      source: {
        name: '시험 신청서',
        law,
        revised: '2024-09-13',
        url,
        checkedAt: '2026-12-31',
      },
      pages: 1,
      lines: {
        name: { block: 'b0002', parts: ['성명 ', { gap: '' }], fontSize: 10 },
        number: {
          block: 'b0003',
          parts: ['주민등록번호 ', { gap: '' }],
          fontSize: 10,
        },
      },
      fields: [
        {
          id: 'name',
          label: '성명',
          type: 'text',
          slots: [{ line: 'name', gap: 0 }],
        },
        {
          id: 'number',
          label: '주민등록번호',
          type: 'text',
          personOnly: true,
          slots: [{ line: 'number', gap: 0 }],
        },
      ],
    },
    content: {
      blocks: [
        para('b0001', '시험 규칙 <개정 2024. 9. 13.>'),
        para('b0002', '성명 '),
        para('b0003', '주민등록번호 '),
      ],
    },
    samples: { name: '홍길동' },
  };
  return form;
}

function memoryStore(): FormStore & { objects: Map<string, Uint8Array> } {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    get: (key) => Promise.resolve(objects.get(key) ?? null),
    put: (key, bytes) => {
      objects.set(key, bytes);
      return Promise.resolve();
    },
    list: (prefix) =>
      Promise.resolve(
        [...objects.keys()].filter((key) => key.startsWith(prefix)).sort(),
      ),
  };
}

async function push(store: FormStore, ...forms: FormPackage[]) {
  const results: string[] = [];
  await pushForms(store, forms, (_, result) => results.push(result));
  return results;
}

describe('packageProblems', () => {
  it('passes a complete form', () => {
    expect(packageProblems(testForm())).toEqual([]);
  });

  const broken: [string, RegExp, (form: FormPackage) => void][] = [
    ['an unknown version', /version 2/, (f) => void (f.version = 2 as 1)],
    ['a slug without .ko', /slug/, (f) => void (f.slug = 'kr-test-form')],
    [
      'an unknown category',
      /category/,
      (f) => void (f.card.category = 'nope' as never),
    ],
    ['no tag', /tags/, (f) => void (f.card.tags = [])],
    [
      'a licence that is not allowed',
      /CC-BY-NC/,
      (f) => void (f.provenance.license = 'CC-BY-NC-4.0'),
    ],
    [
      'a list for another revision',
      /source\.revised/,
      (f) => void (f.fieldList.source.revised = '2020-01-01'),
    ],
    [
      'a card that hides the revision',
      /card\.description/,
      (f) => void (f.card.description = '신청서'),
    ],
    [
      'a page that prints another revision',
      /does not print/,
      (f) => void (f.content.blocks[0].inlines[0].text = '<개정 2020. 1. 1.>'),
    ],
    [
      'a line that is not in the form',
      /name/,
      (f) => void (f.content.blocks[1].inlines[0].text = '이름 '),
    ],
    [
      'a gap no field uses',
      /number\/0 is used 0 times/,
      (f) => void f.fieldList.fields.pop(),
    ],
    [
      'an identity number an agent may write',
      /must be personOnly/,
      (f) => void delete f.fieldList.fields[1].personOnly,
    ],
    ['a missing sample', /no sample for name/, (f) => void (f.samples = {})],
    [
      'another page count',
      /1 page\(s\), not 2/,
      (f) => void (f.fieldList.pages = 2),
    ],
    [
      'content the write path refuses',
      /Invalid docs content/,
      (f) => void (f.content = {} as never),
    ],
    [
      'a card with a slug of its own',
      /card has unknown slug/,
      (f) => void Object.assign(f.card, { slug: '../other' }),
    ],
    [
      'a card that does not say whose copy it is',
      /제공하는 것이 아닙니다/,
      (f) =>
        void (f.card.description = f.card.description.replace(/해당.*/, '')),
    ],
    [
      'a category that is not a leaf',
      /not a leaf/,
      (f) => void (f.card.category = 'operations'),
    ],
    [
      'two blocks with one id',
      /two blocks have the id b0003/,
      (f) => void f.content.blocks.push(para('b0003', '')),
    ],
    [
      'a licence that needs a credit',
      /needs a credit/,
      (f) =>
        void Object.assign(f.provenance, {
          license: 'CC-BY-4.0',
          attribution: 'x',
        }),
    ],
  ];
  it.each(broken)('refuses %s', (_, message, change) => {
    const form = testForm();
    change(form);
    expect(packageProblems(form).join('\n')).toMatch(message);
  });
});

it('lets an agent tick a box that only names an identity number', () => {
  const form = testForm();
  const number = form.fieldList.fields.findIndex((f) => f.id === 'number');
  form.fieldList.fields[number] = {
    id: 'number',
    label: '주민등록번호 표시',
    type: 'choice',
    mark: 'check',
    options: [{ value: '표시', slots: [{ line: 'number', gap: 0 }] }],
  };
  form.samples.number = '표시';
  expect(packageProblems(form)).toEqual([]);
});

it('counts pages with the text as narrow as the form sets it', () => {
  const pages = (charScale: number) => {
    const form = testForm();
    const line = para('b0009', '가'.repeat(5000));
    line.inlines[0].style.charScale = charScale;
    form.content.blocks.push(line);
    const problem = packageProblems(form).join();
    return Number(/has (\d+) page/.exec(problem)?.[1] ?? 1);
  };
  expect(pages(0.5)).toBeLessThan(pages(1));
});

it('leaves an address or a name beside an identity word open', () => {
  const problems = (label: string) => {
    const form = testForm();
    form.fieldList.fields[0].label = label;
    return packageProblems(form);
  };
  expect(problems('주민등록지')).toEqual([]);
  expect(problems('주민등록주소지')).toEqual([]);
  expect(problems('여권상 영문성명')).toEqual([]);
  expect(problems('소속 주민자치센터')).toEqual([]);
  expect(problems('관할 주민센터')).toEqual([]);
  expect(problems('북한이탈주민 성명')).toEqual([]);
  expect(problems('접촉한 북한주민의 성명')).toEqual([]);
  expect(problems('지역주민 의견')).toEqual([]);
  expect(problems('여권 유효기간')).toEqual([]);
  expect(problems('여권 발급일')).toEqual([]);
  expect(problems('여권 만료일(Passport Expiry)')).toEqual([]);
  expect(problems('주민(법인)등록번호').join()).toMatch(/personOnly/);
  for (const number of [
    '주민센터에 낼 주민등록번호',
    '여권번호',
    '여권상 번호',
    '여권상 성명 및 번호',
    '주민등록표 등록번호',
    '주민등록지 및 주민등록번호',
    '주민등록주소지 및 주민등록번호',
    '북한이탈주민 주민등록번호',
    '북한주민번호',
    '북한주민의 등록번호',
    '북한주민 성명 및 등록번호',
    '지역주민·등록번호',
    '북한이탈주민 등록 번 호',
    '지역주민 성명(ID Number)',
    '여권 번호 및 유효기간',
    '여권 유효기간 및 번호',
    '여권 유효기간(여권번호)',
    '여권 유효기간(Passport Number)',
    '여권',
  ]) {
    expect(problems(number).join()).toMatch(/personOnly/);
  }
});

describe('a form that prints no date', () => {
  const undated = (line: string) => {
    const form = testForm();
    form.provenance.form.undated = true;
    form.content.blocks[0].inlines[0].text = line;
    return packageProblems(form);
  };

  it('passes when its record says so', () => {
    expect(undated('시험 규칙')).toEqual([]);
  });

  it.each([
    '<개정 2020. 1. 1.>',
    '〈개정 2020. 1. 1.〉',
    '[2020. 1. 1. 일부개정]',
    '<신설 2020년 1월 1일>',
    '<2020. 1. 1.>',
    '[시행 2020. 1. 1. 타법개정]',
  ])('is refused when it prints one after all: %s', (date) => {
    expect(undated(`시험 규칙 ${date}`).join()).toMatch(/not undated/);
  });

  it.each([
    '「상가건물 임대차보호법」(2015. 5. 13. 개정)에 따라',
    '2009년 12월 31일 제정된 규칙',
    '<작성예시: 2020. 1. 1.>',
  ])('may print another date: %s', (line) => {
    expect(undated(line)).toEqual([]);
  });

  it('has a record that says so with true and nothing else', () => {
    const form = testForm();
    form.provenance.form.undated = 'false' as never;
    expect(packageProblems(form).join()).toMatch(/undated must be true/);
  });
});

describe('readFormDirectory', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'forms-'));
  });
  afterEach(() => rm(root, { recursive: true }));

  it('reads the files a person edits', async () => {
    const form = testForm();
    const dir = path.join(root, form.slug);
    await mkdir(dir);
    const files = {
      'card.json': JSON.stringify(form.card),
      'provenance.json': JSON.stringify(form.provenance),
      'fields.json': JSON.stringify(form.fieldList),
      'content.json': stringifyContent(form.content),
      'samples.json': JSON.stringify(form.samples),
    };
    for (const [name, text] of Object.entries(files)) {
      await writeFile(path.join(dir, name), text);
    }
    expect(await readFormDirectory(dir)).toEqual(form);
  });
});

describe('the stored forms', () => {
  it('come back as seeds with their field list', async () => {
    const store = memoryStore();
    const form = testForm();
    expect(await push(store, form)).toEqual(['stored']);
    expect(await push(store, form)).toEqual(['unchanged']);
    const { seeds, failures } = await loadForms(store);
    expect(failures).toEqual([]);
    expect(seeds).toEqual([
      expect.objectContaining({
        slug: form.slug,
        title: form.card.title,
        content: { kind: 'doc', document: form.content },
        fieldList: form.fieldList,
      }),
    ]);
  });

  it('keep the package a revision replaces', async () => {
    const store = memoryStore();
    const old = testForm();
    await push(store, old);
    const revised = testForm();
    revised.card.tags = ['공공서식', '시험'];
    await push(store, revised);
    expect((await loadForms(store)).seeds[0].tags).toEqual(revised.card.tags);
    const { sha256 } = encodePackage(old);
    expect(store.objects.has(`form-templates/packages/${sha256}.json`)).toBe(
      true,
    );
  });

  it('are not written when a check fails', async () => {
    const store = memoryStore();
    const good = testForm('kr-a.ko', '시험 규칙 별지 제2호서식');
    await expect(
      push(store, good, { ...testForm(), samples: {} }),
    ).rejects.toThrow('no sample');
    expect(store.objects.size).toBe(0);
  });

  it('fail one by one, and a push repairs them', async () => {
    const store = memoryStore();
    const [good, changed, lost, unnamed] = ['a', 'b', 'c', 'd'].map((x) =>
      testForm(`kr-${x}.ko`, `시험 규칙 별지 제${x}호서식`),
    );
    await push(store, good, changed, lost, unnamed);
    const key = (form: FormPackage) =>
      `form-templates/packages/${encodePackage(form).sha256}.json`;
    store.objects.set(key(changed), Buffer.from('{}'));
    store.objects.delete(key(lost));
    store.objects.set('form-templates/current/kr-d.ko.json', Buffer.from('{}'));

    const { seeds, failures } = await loadForms(store);
    expect(seeds.map((s) => s.slug)).toEqual(['kr-a.ko']);
    expect(failures).toEqual([
      { slug: 'kr-b.ko', problems: ['its package does not match its hash'] },
      { slug: 'kr-c.ko', problems: ['its package is missing'] },
      { slug: 'kr-d.ko', problems: ['its pointer names no package'] },
    ]);

    expect(await push(store, good, changed, lost, unnamed)).toEqual([
      'unchanged',
      'stored',
      'stored',
      'stored',
    ]);
    expect((await loadForms(store)).seeds).toHaveLength(4);
  });

  it('are not checked again when another form is pushed', async () => {
    const store = memoryStore();
    await push(store, testForm('kr-a.ko'));
    // Packages get stricter checks over time; the law alone is read from old ones.
    const key = 'form-templates/current/kr-a.ko.json';
    const old = { ...testForm('kr-a.ko'), fieldList: null };
    const bytes = Buffer.from(JSON.stringify(old));
    store.objects.set(
      key,
      Buffer.from(JSON.stringify({ sha256: packageHash(bytes) })),
    );
    store.objects.set(
      `form-templates/packages/${packageHash(bytes)}.json`,
      bytes,
    );
    await expect(push(store, testForm('kr-b.ko'))).rejects.toThrow(
      'kr-b.ko: kr-a.ko is the same form',
    );
  });

  it('are never the same form under two slugs', async () => {
    const store = memoryStore();
    await push(store, testForm('kr-a.ko'));
    const before = store.objects.size;
    await expect(push(store, testForm('kr-b.ko'))).rejects.toThrow(
      'kr-b.ko: kr-a.ko is the same form',
    );
    expect(store.objects.size).toBe(before);
    await expect(
      push(memoryStore(), testForm('kr-a.ko'), testForm('kr-b.ko')),
    ).rejects.toThrow('is the same form');
    // A store that does not answer cannot say there is no such form.
    let asked = 0;
    const silent = {
      ...store,
      get: (key: string) => {
        if (asked++ === 0) throw new Error('no answer');
        return store.get(key);
      },
    };
    await expect(push(silent, testForm('kr-b.ko'))).rejects.toThrow(
      'no answer',
    );
    expect(store.objects.size).toBe(before);
  });
});

describe('loadCatalog', () => {
  it('adds the stored forms after the templates in the code', async () => {
    const store = memoryStore();
    await push(store, testForm());
    const { catalog } = await loadCatalog(TEMPLATE_CATALOG, () => store);
    expect(catalog.slice(0, -1)).toEqual(TEMPLATE_CATALOG);
    expect(catalog.at(-1)?.slug).toBe('kr-test-form.ko');
  });

  it('does not open the store for templates in the code', async () => {
    const { catalog } = await loadCatalog(TEMPLATE_CATALOG, () => {
      throw new Error('opened');
    }, [TEMPLATE_CATALOG[0].slug]);
    expect(catalog).toEqual(TEMPLATE_CATALOG);
  });

  it('reads only the forms it is asked for', async () => {
    const store = memoryStore();
    await push(
      store,
      testForm('kr-a.ko', '시험 규칙 별지 제1호서식'),
      testForm('kr-b.ko', '시험 규칙 별지 제2호서식'),
    );
    const read: string[] = [];
    const counting = {
      ...store,
      get: (key: string) => {
        read.push(key);
        return store.get(key);
      },
    };
    const { catalog } = await loadCatalog([], () => counting, ['kr-b.ko']);
    expect(catalog.map((s) => s.slug)).toEqual(['kr-b.ko']);
    expect(read[0]).toBe('form-templates/current/kr-b.ko.json');
    expect(read).toHaveLength(2);
  });

  it('does not let a stored form take the slug of one in the code', async () => {
    const store = memoryStore();
    const form = testForm();
    await push(store, form);
    const own = { ...TEMPLATE_CATALOG[0], slug: form.slug };
    const { catalog, failures } = await loadCatalog([own], () => store);
    expect(catalog).toEqual([own]);
    expect(failures.map((f) => f.slug)).toEqual([form.slug]);
  });

  it('leaves a named form that failed out, and keeps the others', async () => {
    const store = memoryStore();
    const code = TEMPLATE_CATALOG[0].slug;
    store.objects.set('form-templates/current/kr-a.ko.json', Buffer.from('{}'));
    const names = [code, 'kr-a.ko'];
    const { catalog, failures } = await loadCatalog(
      TEMPLATE_CATALOG,
      () => store,
      names,
    );
    const failed = failures.map((f) => f.slug);
    const picked = (slugs: string[]) =>
      selectSeeds(catalog, slugs, failed).map((s) => s.slug);
    expect(picked(names)).toEqual([code]);
    // Not "no slugs", which would mean the whole catalogue.
    expect(picked(['kr-a.ko'])).toEqual([]);
    expect(() => picked(['kr-z.ko'])).toThrow('Unknown seed slug(s): kr-z.ko');
  });
});

describe('createFormStore', () => {
  const send = jest.spyOn(S3Client.prototype, 'send');
  afterEach(() => send.mockReset());
  afterAll(() => send.mockRestore());
  const store = createFormStore({
    endpoint: 'http://storage.test',
    bucket: 'files',
    region: 'r',
    accessKey: 'a',
    secretKey: 's',
    prefix: '/shared/',
    maxFileSizeBytes: 1,
  });
  const reject = (error: object) =>
    send.mockImplementationOnce((() =>
      Promise.reject(error as Error)) as never);

  it('lists every page, without the prefix', async () => {
    const pages = [
      { Contents: [{ Key: 'shared/x/b' }], NextContinuationToken: 'next' },
      { Contents: [{ Key: 'shared/x/a' }] },
    ];
    send.mockImplementation((() => Promise.resolve(pages.shift())) as never);
    expect(await store.list('x/')).toEqual(['x/a', 'x/b']);
    expect(send.mock.calls.map(([command]) => command.input)).toEqual([
      { Bucket: 'files', Prefix: 'shared/x/' },
      { Bucket: 'files', Prefix: 'shared/x/', ContinuationToken: 'next' },
    ]);
  });

  it('reads a missing object as null, and names the storage otherwise', async () => {
    reject({ name: 'NoSuchKey' });
    expect(await store.get('x')).toBeNull();
    reject({ name: 'AggregateError', message: '', code: 'ECONNREFUSED' });
    await expect(store.get('x')).rejects.toThrow(
      'Object storage (http://storage.test, bucket files): ECONNREFUSED',
    );
  });
});
