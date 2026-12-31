import { parentPort, workerData } from 'node:worker_threads';
import { pdfFontSources } from './pdf-font-files';
import { RenderJobRunner, type RenderJob } from './render-job';
import type { WorkerReply } from './render-worker-pool';

/** The renderer's thread. Started by `RenderWorkerPool`, never imported. */
const { fontDir } = workerData as { fontDir: string };
const runner = new RenderJobRunner(pdfFontSources(fontDir));

parentPort!.on('message', (job: RenderJob) => {
  runner.run(job).then(
    (result) => reply({ ok: true, result }, result),
    (error: unknown) => reply({ ok: false, error: describe(error) }),
  );
});

function reply(message: WorkerReply, result?: object): void {
  // Hand the PDF over rather than copy it.
  const buffer =
    result && 'bytes' in result
      ? (result.bytes as Uint8Array).buffer
      : undefined;
  parentPort!.postMessage(
    message,
    buffer instanceof ArrayBuffer ? [buffer] : [],
  );
}

/** Where it failed, without the message, which may quote the document. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const frames = (error.stack ?? '')
    .split('\n')
    .filter((line) => /^\s+at /.test(line))
    .slice(0, 8);
  return [error.name, ...frames].join('\n');
}
