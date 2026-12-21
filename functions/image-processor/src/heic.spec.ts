import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { UndecodablePhotoError, type UndecodableReason } from "./errors.js";
import { decodeHeic } from "./heic.js";

const photo = readFileSync(path.join(__dirname, "fixtures", "iphone-portrait.heic"));
const NO_LIMIT = 128_000_000;

const refusedAs = (reason: UndecodableReason) => (error: unknown) => {
  assert.ok(error instanceof UndecodablePhotoError, `expected UndecodablePhotoError, got ${String(error)}`);
  assert.equal(error.reason, reason);
  return true;
};

void test("decodes to packed, upright pixels with the file's colour profile", async () => {
  const { pixels, width, height, channels, icc } = await decodeHeic(photo, NO_LIMIT);
  assert.deepEqual({ width, height, channels }, { width: 3024, height: 4032, channels: 3 });
  assert.equal(pixels.byteLength, 3024 * 4032 * 3);
  assert.equal(Buffer.from(icc!.subarray(16, 20)).toString("latin1"), "RGB ");
});

void test("stops a decode that takes too long, and doesn't retry it", async () => {
  await assert.rejects(decodeHeic(photo, NO_LIMIT, { timeoutMs: 1 }), refusedAs("timeout"));
});

void test("refuses a photo whose pixels or memory go over the limit", async () => {
  await assert.rejects(decodeHeic(photo, 1_000_000), refusedAs("pixel_limit"));
  // The decoder starts with 16 MB, and 12 MP need more.
  await assert.rejects(decodeHeic(photo, NO_LIMIT, { maxMemoryBytes: 20_000_000 }), refusedAs("pixel_limit"));
});

void test("a photo after a refused one decodes as if nothing had happened", async () => {
  await assert.rejects(decodeHeic(photo.subarray(0, photo.length / 2), NO_LIMIT), refusedAs("corrupt"));
  assert.equal((await decodeHeic(photo, NO_LIMIT)).width, 3024);
});
