/**
 * Raw-deflate decompression for HWP 5.0 streams with a hard output cap.
 *
 * Browsers (and Node ≥ 18) use `DecompressionStream('deflate-raw')`,
 * streamed so a bomb is aborted as soon as it passes the cap. Runtimes
 * without it fall back to `node:zlib` (`maxOutputLength`).
 *
 * HWP writers occasionally leave a truncated or junk-padded deflate tail
 * (distribution sections are padded to the AES block size; HWP 3.x bodies
 * carry trailing bytes). Like rhwp and Hancom's own reader we keep whatever
 * decoded cleanly: a decode error after some output returns that output; an
 * error with no output throws.
 */
import { HwpImportError, trackBytes, type HwpReadContext } from '../limits.js';

type DeflateFormat = 'deflate-raw' | 'deflate';

class OutputLimit extends Error {}

/** Input bytes per write on the fast pass. */
const CHUNK = 8192;

interface StreamPass {
  chunks: Uint8Array[];
  total: number;
  /** The stream ended cleanly (no junk, no truncation). */
  clean: boolean;
  /** Input offset of the write that failed, or -1 if only the close failed. */
  failedAt: number;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * One decode pass. Input is written in `CHUNK`-byte pieces up to
 * `byteFrom`, then one byte at a time.
 *
 * Why the byte-wise tail: when a `DecompressionStream` write fails (junk
 * after the final block, or a truncated stream at close), Chrome drops all
 * output that write had decoded but not yet enqueued — up to the whole
 * tail of the stream. HWP 3.x keeps its embedded pictures at the very end
 * of the body, so that tail matters. A one-byte write that fails decodes
 * nothing, so feeding the failing chunk byte by byte loses no output.
 */
async function streamPass(
  input: Uint8Array,
  format: DeflateFormat,
  maxOut: number,
  byteFrom: number,
): Promise<StreamPass> {
  const DS = (globalThis as any).DecompressionStream;
  const ds = new DS(format);
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let overflow = false;
  const pump = (async (): Promise<boolean> => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return true;
        total += value.byteLength;
        if (total > maxOut) {
          overflow = true;
          reader.cancel().catch(() => {});
          return false;
        }
        chunks.push(value);
      }
    } catch {
      return false;
    }
  })();
  let failedAt = -1;
  let pos = 0;
  try {
    while (pos < input.byteLength) {
      const step = pos >= byteFrom ? 1 : Math.min(CHUNK, byteFrom - pos);
      await writer.write(input.subarray(pos, pos + step));
      pos += step;
    }
    await writer.close();
  } catch {
    if (pos < input.byteLength) failedAt = pos;
  }
  const clean = await pump;
  if (overflow) throw new OutputLimit();
  return { chunks, total, clean: clean && failedAt < 0, failedAt };
}

async function viaDecompressionStream(
  input: Uint8Array,
  format: DeflateFormat,
  maxOut: number,
): Promise<Uint8Array> {
  let best = await streamPass(input, format, maxOut, Infinity);
  if (!best.clean) {
    // Truncated / junk tail: replay, feeding the failing chunk byte-wise.
    const lastChunk = Math.max(0, Math.floor((input.byteLength - 1) / CHUNK) * CHUNK);
    const from = best.failedAt >= 0 ? best.failedAt : lastChunk;
    const replay = await streamPass(input, format, maxOut, from);
    if (replay.total > best.total) best = replay;
  }
  // A clean, complete stream may legitimately hold nothing.
  if (best.total === 0 && !best.clean) throw new Error('empty inflate output');
  return concat(best.chunks, best.total);
}

let zlibPromise: Promise<any> | undefined;
function loadZlib(): Promise<any> {
  if (!zlibPromise) {
    // Variable specifier keeps bundlers from resolving node:zlib for browsers.
    const spec = 'node:zlib';
    zlibPromise = import(/* @vite-ignore */ spec);
  }
  return zlibPromise;
}

async function viaZlib(input: Uint8Array, format: DeflateFormat, maxOut: number): Promise<Uint8Array> {
  const zlib = await loadZlib();
  const opts = {
    maxOutputLength: maxOut + 1,
    // Return partial output for truncated streams instead of throwing.
    finishFlush: zlib.constants.Z_SYNC_FLUSH,
  };
  let out: Uint8Array;
  try {
    out = format === 'deflate-raw' ? zlib.inflateRawSync(input, opts) : zlib.inflateSync(input, opts);
  } catch (e: any) {
    if (e?.code === 'ERR_BUFFER_TOO_LARGE' || e instanceof RangeError) throw new OutputLimit();
    throw e;
  }
  if (out.byteLength > maxOut) throw new OutputLimit();
  if (out.byteLength === 0 && input.byteLength > 0) {
    // Sync flush hides whether the stream ended; a strict pass tells an
    // empty stream (fine) from a broken one.
    try {
      if (format === 'deflate-raw') zlib.inflateRawSync(input);
      else zlib.inflateSync(input);
    } catch {
      throw new Error('empty inflate output');
    }
  }
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}
/* eslint-enable @typescript-eslint/no-explicit-any */
function concat(chunks: Uint8Array[], total: number): Uint8Array {
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

async function inflateWith(input: Uint8Array, format: DeflateFormat, maxOut: number): Promise<Uint8Array> {
  if (typeof (globalThis as { DecompressionStream?: unknown }).DecompressionStream === 'function') {
    return viaDecompressionStream(input, format, maxOut);
  }
  return viaZlib(input, format, maxOut);
}

/**
 * Inflate raw-deflate `input` (falling back to zlib-wrapped deflate, which a
 * few third-party writers emit), producing at most `maxOut` bytes.
 * Throws `HwpImportError('limit')` past the cap and
 * `HwpImportError('invalid')` when nothing decodes.
 */
export async function inflateRaw(input: Uint8Array, maxOut: number): Promise<Uint8Array> {
  if (input.byteLength === 0) return new Uint8Array(0);
  try {
    return await inflateWith(input, 'deflate-raw', maxOut);
  } catch (e) {
    if (e instanceof OutputLimit) throw new HwpImportError('limit', 'Stream too large after decompression');
    // zlib header: CM = 8 and a valid FCHECK.
    if ((input[0] & 0x0f) === 8 && input.byteLength > 2 && ((input[0] << 8) | input[1]) % 31 === 0) {
      try {
        return await inflateWith(input, 'deflate', maxOut);
      } catch (e2) {
        if (e2 instanceof OutputLimit) throw new HwpImportError('limit', 'Stream too large after decompression');
      }
    }
    throw new HwpImportError('invalid', 'Corrupt compressed stream');
  }
}

/**
 * Inflate one HWP stream under the context's limits (per-stream cap,
 * compression-ratio cap, running total).
 */
export async function inflateStream(ctx: HwpReadContext, input: Uint8Array): Promise<Uint8Array> {
  const { limits } = ctx;
  const ratioCap = Math.max(input.byteLength, 1) * limits.maxCompressionRatio;
  const out = await inflateRaw(input, Math.min(limits.maxStreamBytes, ratioCap));
  trackBytes(ctx, out.byteLength, input.byteLength);
  return out;
}
