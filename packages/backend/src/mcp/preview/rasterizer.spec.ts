import {
  RasterizerBusyError,
  createRenderGate,
  loadRasterizer,
} from './rasterizer';

/** A task that stays pending until `release()` is called. */
function deferred() {
  let release!: () => void;
  const done = new Promise<void>((resolve) => (release = resolve));
  return { done, release };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe('createRenderGate', () => {
  it('runs at most `limit` tasks at once and queues the rest in order', async () => {
    const run = createRenderGate(2, 4);
    const tasks = [deferred(), deferred(), deferred()];
    const started: number[] = [];
    const results = tasks.map((t, i) =>
      run(async () => {
        started.push(i);
        await t.done;
        return i;
      }),
    );
    await tick();
    expect(started).toEqual([0, 1]);
    tasks[1].release();
    await tick();
    expect(started).toEqual([0, 1, 2]);
    tasks[0].release();
    tasks[2].release();
    await expect(Promise.all(results)).resolves.toEqual([0, 1, 2]);
  });

  it('refuses with RasterizerBusyError once the queue is full', async () => {
    const run = createRenderGate(1, 1);
    const t = deferred();
    const first = run(() => t.done);
    const queued = run(() => Promise.resolve('queued'));
    await expect(run(() => Promise.resolve('x'))).rejects.toBeInstanceOf(
      RasterizerBusyError,
    );
    t.release();
    await first;
    await expect(queued).resolves.toBe('queued');
  });

  it('frees the slot when a task fails', async () => {
    const run = createRenderGate(1, 0);
    await expect(run(() => Promise.reject(new Error('boom')))).rejects.toThrow(
      'boom',
    );
    await expect(run(() => Promise.resolve(1))).resolves.toBe(1);
  });
});

describe('loadRasterizer', () => {
  // `@resvg/resvg-js` and `pretendard` are backend dependencies, so the PNG
  // path must load here: a missing rasterizer fails the suite instead of
  // silently falling back to SVG.
  const raster = loadRasterizer();

  it('loads, with the Pretendard fonts for Korean text', () => {
    expect(raster).not.toBeNull();
    expect(raster!.fonts.some((f) => /pretendard/i.test(f))).toBe(true);
  });

  it('has the fonts of pictographs, arrows and mathematical signs', () => {
    for (const name of ['NotoSansSymbols2', 'NotoSansSymbols_', 'NotoSansMath']) {
      expect(raster!.fonts.some((f) => f.includes(name))).toBe(true);
    }
  });

  it('rasterizes off the event loop and answers a PNG', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="4">' +
      '<rect width="8" height="4" fill="#f00"/></svg>';
    const pending = raster!.toPng(svg);
    expect(pending).toBeInstanceOf(Promise);
    const png = await pending;
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(8);
    expect(png.readUInt32BE(20)).toBe(4);
  });

  it('draws Korean text with visible ink', async () => {
    const blank =
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60">' +
      '<rect width="200" height="60" fill="#fff"/></svg>';
    const text = blank.replace(
      '</svg>',
      '<text x="10" y="40" font-size="32" font-family="Pretendard" ' +
        'fill="#000">소곤</text></svg>',
    );
    const [a, b] = await Promise.all([
      raster!.toPng(blank),
      raster!.toPng(text),
    ]);
    expect(b.length).toBeGreaterThan(a.length);
  });
});
