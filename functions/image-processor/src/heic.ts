import { Worker } from "node:worker_threads";
import { PhotoProcessingError, sanitizeDecoderMessage, UndecodablePhotoError } from "./errors.js";
import type { HeicPixels } from "./heic-decoder.js";
import type { HeicJob, HeicResult } from "./heic-thread.js";

/** Leaves the Lambda's 60 seconds room to read the original and write both copies. */
const TIMEOUT_MS = 45_000;

/**
 * With the pixels it hands over (up to 512 MB) this stays inside the Lambda's
 * 1536 MB. A 48 MP photo takes 246 MB here, a 108 MP one 528 MB.
 */
const MAX_MEMORY_BYTES = 640 * 1024 * 1024;

/**
 * Decode an HEVC HEIC, which Sharp's prebuilt libvips can't.
 *
 * The decoder is libheif compiled to WebAssembly, in a thread made for this
 * one photo. Image decoders are where hostile files do their damage: this one
 * can only touch its own memory, which goes with the thread, and one that
 * never finishes is stopped, which nothing inside the same thread could do.
 *
 * A file the decoder refuses, or is still busy with after `timeoutMs`, is
 * undecodable. A thread that can't start or dies is a fault of ours: retried.
 */
export const decodeHeic = (
  input: Buffer,
  maxPixels: number,
  { timeoutMs = TIMEOUT_MS, maxMemoryBytes = MAX_MEMORY_BYTES } = {},
): Promise<HeicPixels> =>
  new Promise((resolve, reject) => {
    const workerData: HeicJob = { input, maxPixels, maxMemoryBytes };
    // Its console output is dropped: logs are this worker's own, structured ones.
    const thread = new Worker(require.resolve("./heic-thread"), { workerData, stdout: true, stderr: true });
    const timer = setTimeout(
      () => settle(() => reject(new UndecodablePhotoError("timeout", `heif: not decoded within ${timeoutMs} ms`))),
      timeoutMs,
    );
    const settle = (finish: () => void) => {
      clearTimeout(timer);
      finish();
      void thread.terminate();
    };

    thread.once("message", (result: HeicResult) =>
      settle(() => {
        if ("photo" in result) return resolve(result.photo);
        const { reason, message } = result.failure;
        reject(new UndecodablePhotoError(reason, sanitizeDecoderMessage(message)));
      }),
    );
    thread.once("error", (cause) =>
      settle(() => reject(new PhotoProcessingError("The HEIC decoder thread failed", { cause }))),
    );
    thread.once("exit", () => settle(() => reject(new PhotoProcessingError("The HEIC decoder thread ended early"))));
  });
