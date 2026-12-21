import { parentPort, workerData } from "node:worker_threads";
import { createHeicDecoder, type HeicFailure, type HeicPixels, toHeicFailure } from "./heic-decoder.js";

export type HeicJob = { input: Uint8Array; maxPixels: number; maxMemoryBytes: number };
export type HeicResult = { photo: HeicPixels } | { failure: HeicFailure };

const { input, maxPixels, maxMemoryBytes } = workerData as HeicJob;

/**
 * The decoder asks for more memory as it goes, up to 2 GB, which is more than
 * the Lambda has. Refusing it fails this photo; running out would end the
 * whole process. Only this thread's WebAssembly is affected.
 */
const { grow } = WebAssembly.Memory.prototype;
Object.assign(WebAssembly.Memory.prototype, {
  grow(this: WebAssembly.Memory, pages: number) {
    if (this.buffer.byteLength + pages * 65_536 > maxMemoryBytes) throw new RangeError("Over the memory limit");
    return grow.call(this, pages);
  },
});

// Outside the try: a decoder that can't start is our fault, not the photo's, so it ends the thread and is retried.
const decode = createHeicDecoder();

const run = (): HeicResult => {
  try {
    return { photo: decode(input, maxPixels) };
  } catch (error) {
    return { failure: toHeicFailure(error) };
  }
};

const result = run();
// Handed over, not copied: a 48 MP photo is 146 MB.
parentPort!.postMessage(result, "photo" in result ? [result.photo.pixels.buffer] : []);
