import { Worker, type ResourceLimits } from 'node:worker_threads';
import { Logger } from '@nestjs/common';
import { DocsRenderError, rendererBusy } from './docs-render.errors';

/** What a worker posts back for one job. */
export type WorkerReply =
  | { ok: true; result: unknown }
  /** The error's class and stack frames. Its message may quote the document. */
  | { ok: false; error: string };

export interface RenderWorkerOptions {
  /** The worker's JavaScript file. */
  file: string;
  workerData?: unknown;
  /** Jobs waiting behind the running one before more are refused. */
  maxQueued?: number;
  timeoutMs?: number;
  /** How long the worker outlives its last job. */
  idleMs?: number;
  resourceLimits?: ResourceLimits;
}

interface Pending {
  job: unknown;
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
}

/**
 * One worker thread that does one job at a time.
 *
 * The thread starts with the first job and stops when idle. A job that runs
 * too long, or takes the thread down, fails alone: the next one gets a new
 * thread. Jobs are not retried, as the same document would do the same again.
 */
export class RenderWorkerPool {
  private readonly logger = new Logger('DocsRender');
  private readonly waiting: Pending[] = [];
  private current: Pending | undefined;
  private worker: Worker | undefined;
  private timer: NodeJS.Timeout | undefined;
  private closed = false;

  constructor(private readonly options: RenderWorkerOptions) {}

  run<T>(job: unknown): Promise<T> {
    const { maxQueued = 8 } = this.options;
    if (this.closed || (this.current && this.waiting.length >= maxQueued)) {
      return Promise.reject(rendererBusy());
    }
    return new Promise<T>((resolve, reject) => {
      this.waiting.push({
        job,
        resolve: resolve as (result: unknown) => void,
        reject,
      });
      this.next();
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const { reject } of this.waiting.splice(0)) reject(rendererBusy());
    const worker = this.worker;
    this.settle(({ reject }) => reject(rendererBusy()), true);
    await worker?.terminate();
  }

  private next(): void {
    if (this.current) return;
    clearTimeout(this.timer);
    const pending = this.waiting.shift();
    if (!pending) {
      this.idle();
      return;
    }
    this.current = pending;
    const { timeoutMs = 20_000 } = this.options;
    this.timer = setTimeout(() => {
      this.logger.error(`A render job was stopped after ${timeoutMs} ms`);
      this.fail(
        new DocsRenderError(
          'RENDER_TIMEOUT',
          'The document took too long to lay out.',
        ),
      );
    }, timeoutMs);
    try {
      const worker = (this.worker ??= this.start());
      worker.ref();
      worker.postMessage(pending.job);
    } catch (error) {
      // The job could not be copied to the thread, or no thread started.
      this.logger.error(`A render job did not start: ${errorName(error)}`);
      this.fail(renderFailed());
    }
  }

  private idle(): void {
    const worker = this.worker;
    if (!worker) return;
    // A thread with nothing to do must not keep the process alive.
    worker.unref();
    this.timer = setTimeout(() => {
      this.worker = undefined;
      void worker.terminate();
    }, this.options.idleMs ?? 60_000);
    this.timer.unref();
  }

  private start(): Worker {
    const { file, workerData, resourceLimits } = this.options;
    const worker = new Worker(file, {
      workerData,
      resourceLimits,
      // The thread needs none of the server's secrets.
      env: {},
    });
    // Once replaced, a thread's late events are about no job of ours.
    const mine = () => this.worker === worker && this.current !== undefined;
    worker.on('message', (reply: WorkerReply) => {
      if (!mine()) return;
      if (reply.ok) {
        this.settle(({ resolve }) => resolve(reply.result));
      } else {
        this.logger.error(`A render job failed: ${reply.error}`);
        this.settle(({ reject }) => reject(renderFailed()));
      }
    });
    worker.on('error', (error) => {
      this.logger.error(`The render thread crashed: ${errorName(error)}`);
      if (mine()) this.fail(renderFailed());
      else if (this.worker === worker) this.worker = undefined;
    });
    worker.on('exit', () => {
      if (mine()) this.fail(renderFailed());
      else if (this.worker === worker) this.worker = undefined;
    });
    return worker;
  }

  /** End the current job and its thread, which may be stuck. */
  private fail(error: Error): void {
    const worker = this.worker;
    this.settle(({ reject }) => reject(error), true);
    void worker?.terminate();
  }

  private settle(finish: (pending: Pending) => void, dropWorker = false): void {
    clearTimeout(this.timer);
    if (dropWorker) this.worker = undefined;
    const pending = this.current;
    this.current = undefined;
    if (pending) finish(pending);
    if (!this.closed) this.next();
  }
}

const renderFailed = () =>
  new DocsRenderError('RENDER_FAILED', 'The document could not be laid out.');

/** A code or class name; an error's message may quote the document. */
function errorName(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  return (error as NodeJS.ErrnoException).code ?? error.name;
}
