import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { Logger } from '@nestjs/common';
import { RenderWorkerPool } from './render-worker-pool';

/** A stand-in for render.worker.js: real threads, no engine. */
const WORKER = `
const { parentPort, threadId } = require('node:worker_threads');
const kept = [];
parentPort.on('message', (job) => {
  if (job.do === 'echo') parentPort.postMessage({ ok: true, result: { value: job.value, threadId } });
  if (job.do === 'env') parentPort.postMessage({ ok: true, result: Object.keys(process.env) });
  if (job.do === 'reject') parentPort.postMessage({ ok: false, error: 'TypeError' });
  if (job.do === 'spin') for (;;) {}
  if (job.do === 'throw') setImmediate(() => { throw new Error('secret answer'); });
  if (job.do === 'exit') process.exit(3);
  if (job.do === 'oom') for (;;) kept.push(new Array(1000).fill({}).map(() => ({})));
});
`;

type Echo = { value: number; threadId: number };

describe('RenderWorkerPool', () => {
  let dir: string;
  let file: string;
  let pool: RenderWorkerPool;
  let logged: jest.SpyInstance;

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'render-pool-'));
    file = path.join(dir, 'worker.js');
    writeFileSync(file, WORKER);
  });
  afterAll(() => rmSync(dir, { recursive: true }));

  beforeEach(() => {
    logged = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(async () => {
    await pool.close();
    logged.mockRestore();
  });

  const echo = (value: number) => pool.run<Echo>({ do: 'echo', value });
  const code = (value: string): unknown =>
    expect.objectContaining({ code: value });

  it('answers each job in turn on one thread', async () => {
    pool = new RenderWorkerPool({ file });
    const results = await Promise.all([1, 2, 3].map(echo));
    expect(results.map((r) => r.value)).toEqual([1, 2, 3]);
    expect(new Set(results.map((r) => r.threadId)).size).toBe(1);
  });

  it('gives the thread none of the server environment', async () => {
    pool = new RenderWorkerPool({ file });
    expect(await pool.run({ do: 'env' })).toEqual([]);
  });

  it('refuses a job past the queue, with a retry hint', async () => {
    pool = new RenderWorkerPool({ file, maxQueued: 2 });
    const accepted = [1, 2, 3].map(echo);
    await expect(echo(4)).rejects.toEqual(
      expect.objectContaining({
        code: 'RENDERER_BUSY',
        retryAfter: expect.any(Number) as number,
      }),
    );
    await expect(Promise.all(accepted)).resolves.toHaveLength(3);
    await expect(echo(5)).resolves.toMatchObject({ value: 5 });
  });

  it('stops a job that runs too long and does the next on a new thread', async () => {
    pool = new RenderWorkerPool({ file, timeoutMs: 1000 });
    const before = await echo(1);
    const stuck = pool.run({ do: 'spin' });
    const next = echo(2);
    await expect(stuck).rejects.toEqual(code('RENDER_TIMEOUT'));
    const after = await next;
    expect(after.value).toBe(2);
    expect(after.threadId).not.toBe(before.threadId);
  });

  it.each(['throw', 'exit', 'oom'])(
    'fails only the job that takes the thread down (%s)',
    async (kind) => {
      pool = new RenderWorkerPool({
        file,
        resourceLimits: { maxOldGenerationSizeMb: 32 },
      });
      const crash = pool.run({ do: kind });
      const next = echo(2);
      await expect(crash).rejects.toEqual(code('RENDER_FAILED'));
      await expect(next).resolves.toMatchObject({ value: 2 });
      expect(JSON.stringify(logged.mock.calls)).not.toContain('secret answer');
    },
  );

  it('keeps the thread after a job that merely failed', async () => {
    pool = new RenderWorkerPool({ file });
    const before = await echo(1);
    await expect(pool.run({ do: 'reject' })).rejects.toEqual(
      code('RENDER_FAILED'),
    );
    expect((await echo(2)).threadId).toBe(before.threadId);
  });

  it('fails a job that cannot be sent, and goes on', async () => {
    pool = new RenderWorkerPool({ file });
    await expect(pool.run({ fn: () => 1 })).rejects.toEqual(
      code('RENDER_FAILED'),
    );
    await expect(echo(1)).resolves.toMatchObject({ value: 1 });
  });

  it('stops the idle thread and starts one again when needed', async () => {
    pool = new RenderWorkerPool({ file, idleMs: 20 });
    const before = await echo(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect((await echo(2)).threadId).not.toBe(before.threadId);
  });

  it('refuses running, waiting and new jobs once closed', async () => {
    pool = new RenderWorkerPool({ file });
    const jobs = [pool.run({ do: 'spin' }), echo(1)].map((job) =>
      expect(job).rejects.toEqual(code('RENDERER_BUSY')),
    );
    await pool.close();
    await Promise.all(jobs);
    await expect(echo(2)).rejects.toEqual(code('RENDERER_BUSY'));
  });
});
