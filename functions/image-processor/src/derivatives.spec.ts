import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import { createDerivatives, MAX_INPUT_PIXELS } from "./derivatives.js";
import { UndecodablePhotoError, type UndecodableReason } from "./errors.js";

/** A 16×16 HEVC HEIC made with `sips -s format heic`; Sharp's prebuilt libvips cannot decode HEVC. */
const hevcHeic = readFileSync(path.join(__dirname, "fixtures", "hevc-16x16.heic"));

/** A valid PNG whose header claims width × height, so the pixel limit trips before any decode. */
const pngClaiming = async (width: number, height: number): Promise<Buffer> => {
  const png = await sharp({ create: { width: 1, height: 1, channels: 3, background: "red" } })
    .png()
    .toBuffer();
  // Signature (8) + IHDR length (4) + "IHDR" (4), then width and height; CRC covers type + data.
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
  return png;
};

const assertUndecodable = async (input: Buffer, reason: UndecodableReason) => {
  await assert.rejects(createDerivatives(input), (error: unknown) => {
    assert.ok(error instanceof UndecodablePhotoError, `expected UndecodablePhotoError, got ${String(error)}`);
    assert.equal(error.reason, reason);
    assert.ok(error.message.length > 0 && error.message.length <= 300);
    assert.doesNotMatch(error.message, /\n/);
    return true;
  });
};

void test("rotates portrait EXIF, bounds dimensions and strips metadata from both outputs", async () => {
  const input = await sharp({
    create: { width: 2400, height: 1200, channels: 3, background: "blue" },
  })
    .withMetadata({ orientation: 6 })
    .withExifMerge({ IFD0: { Artist: "private metadata" } })
    .jpeg()
    .toBuffer();
  const output = await createDerivatives(input);
  for (const [bytes, edge, format] of [
    [output.thumbWebp, 512, "webp"],
    [output.largeJpeg, 2048, "jpeg"],
  ] as const) {
    const metadata = await sharp(bytes).metadata();
    assert.equal(metadata.height, edge);
    assert.equal(metadata.width, edge / 2);
    assert.equal(metadata.format, format);
    assert.equal(metadata.exif, undefined);
    assert.equal(metadata.orientation, undefined);
  }
  // Reported dimensions are the rotated large rendition's, not the stored 2400×1200.
  assert.deepEqual({ width: output.width, height: output.height }, { width: 1024, height: 2048 });
});

void test("does not enlarge a small photo", async () => {
  const input = await sharp({
    create: { width: 20, height: 10, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const output = await createDerivatives(input);
  for (const bytes of [output.thumbWebp, output.largeJpeg]) {
    const metadata = await sharp(bytes).metadata();
    assert.equal(metadata.width, 20);
    assert.equal(metadata.height, 10);
  }
  assert.deepEqual({ width: output.width, height: output.height }, { width: 20, height: 10 });
});

void test("keeps transparency in the thumb and flattens it in the JPEG", async () => {
  const input = await sharp({
    create: { width: 40, height: 30, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 0.5 } },
  })
    .png()
    .toBuffer();
  const output = await createDerivatives(input);
  assert.equal((await sharp(output.thumbWebp).metadata()).hasAlpha, true);
  assert.equal((await sharp(output.largeJpeg).metadata()).hasAlpha, false);
});

void test("HEVC HEIC is a permanent unsupported format", async () => {
  await assertUndecodable(hevcHeic, "unsupported_format");
});

void test("bytes that are not an image are a permanent unsupported format", async () => {
  await assertUndecodable(Buffer.from("not an image"), "unsupported_format");
});

void test("decodable types the upload API does not accept are refused", async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
  const gif = await sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } })
    .gif()
    .toBuffer();
  for (const input of [svg, gif]) await assertUndecodable(input, "unsupported_format");
});

void test("a truncated JPEG is permanently corrupt", async () => {
  const jpeg = await sharp({
    create: {
      width: 64,
      height: 64,
      channels: 3,
      background: "black",
      noise: { type: "gaussian", mean: 128, sigma: 40 },
    },
  })
    .jpeg()
    .toBuffer();
  await assertUndecodable(jpeg.subarray(0, jpeg.length / 2), "corrupt");
  await assertUndecodable(jpeg.subarray(0, 100), "corrupt");
});

void test(`refuses originals above ${MAX_INPUT_PIXELS} pixels before decoding`, async () => {
  await assertUndecodable(await pngClaiming(16_000, 8_001), "pixel_limit");
  // At the limit the header passes; this 1-pixel body then fails as corrupt, not as too large.
  await assertUndecodable(await pngClaiming(16_000, 8_000), "corrupt");
});

/** Read one pixel of an encoded image as [r, g, b]. */
const pixelAt = async (image: Buffer, x: number, y: number): Promise<number[]> => {
  const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return [...data.subarray(offset, offset + 3)];
};

/** Within JPEG and WebP rounding of the expected colour. */
const assertColour = (actual: number[], expected: number[], label: string) => {
  assert.ok(
    actual.every((value, index) => Math.abs(value - expected[index]!) <= 40),
    `${label}: expected about [${expected.join(", ")}], got [${actual.join(", ")}]`,
  );
};

const QUADRANTS = {
  topLeft: [255, 0, 0],
  topRight: [0, 255, 0],
  bottomLeft: [0, 0, 255],
  bottomRight: [255, 255, 255],
} as const;

/** An upright 200×100 PNG with a different colour in each quadrant. */
const quadrants = async (): Promise<Buffer> => {
  const tile = (colour: readonly number[]) =>
    sharp({
      create: { width: 100, height: 50, channels: 3, background: { r: colour[0]!, g: colour[1]!, b: colour[2]! } },
    })
      .png()
      .toBuffer();
  return sharp({ create: { width: 200, height: 100, channels: 3, background: "black" } })
    .composite([
      { input: await tile(QUADRANTS.topLeft), left: 0, top: 0 },
      { input: await tile(QUADRANTS.topRight), left: 100, top: 0 },
      { input: await tile(QUADRANTS.bottomLeft), left: 0, top: 50 },
      { input: await tile(QUADRANTS.bottomRight), left: 100, top: 50 },
    ])
    .png()
    .toBuffer();
};

/**
 * How a camera stores an upright picture for each EXIF orientation: the
 * inverse of the transform a viewer applies. One step per Sharp call, so the
 * pipeline's own operation order cannot change the result.
 */
const STORED_AS: Record<number, ((image: sharp.Sharp) => sharp.Sharp)[]> = {
  2: [(image) => image.flop()],
  3: [(image) => image.rotate(180)],
  4: [(image) => image.flip()],
  5: [(image) => image.rotate(90), (image) => image.flop()],
  6: [(image) => image.rotate(270)],
  7: [(image) => image.rotate(270), (image) => image.flop()],
  8: [(image) => image.rotate(90)],
};

void test("applies every EXIF orientation from 2 to 8 so the output is upright", async () => {
  const upright = await quadrants();
  for (const [orientation, steps] of Object.entries(STORED_AS)) {
    let stored = upright;
    for (const step of steps) stored = await step(sharp(stored)).png().toBuffer();
    const input = await sharp(stored)
      .withMetadata({ orientation: Number(orientation) })
      .jpeg({ quality: 95 })
      .toBuffer();
    const output = await createDerivatives(input);
    assert.deepEqual(
      { width: output.width, height: output.height },
      { width: 200, height: 100 },
      `orientation ${orientation}`,
    );
    assertColour(
      await pixelAt(output.largeJpeg, 50, 25),
      [...QUADRANTS.topLeft],
      `orientation ${orientation} top left`,
    );
    assertColour(
      await pixelAt(output.largeJpeg, 150, 25),
      [...QUADRANTS.topRight],
      `orientation ${orientation} top right`,
    );
    assertColour(
      await pixelAt(output.largeJpeg, 50, 75),
      [...QUADRANTS.bottomLeft],
      `orientation ${orientation} bottom left`,
    );
    assertColour(
      await pixelAt(output.largeJpeg, 150, 75),
      [...QUADRANTS.bottomRight],
      `orientation ${orientation} bottom right`,
    );
    assertColour(
      await pixelAt(output.thumbWebp, 50, 25),
      [...QUADRANTS.topLeft],
      `orientation ${orientation} thumb top left`,
    );
  }
});

void test("renders a grayscale PNG into a three-channel JPEG and a WebP thumb", async () => {
  const input = await sharp({ create: { width: 40, height: 20, channels: 3, background: { r: 100, g: 100, b: 100 } } })
    .toColourspace("b-w")
    .png()
    .toBuffer();
  assert.equal((await sharp(input).metadata()).channels, 1);
  const output = await createDerivatives(input);
  const large = await sharp(output.largeJpeg).metadata();
  assert.equal(large.format, "jpeg");
  assert.equal(large.channels, 3);
  assert.equal((await sharp(output.thumbWebp).metadata()).format, "webp");
  assertColour(await pixelAt(output.largeJpeg, 10, 10), [100, 100, 100], "large");
  assertColour(await pixelAt(output.thumbWebp, 10, 10), [100, 100, 100], "thumb");
});

void test("renders a CMYK JPEG to sRGB without inverted colours", async () => {
  const input = await sharp({ create: { width: 40, height: 20, channels: 3, background: "red" } })
    .toColourspace("cmyk")
    .jpeg()
    .toBuffer();
  assert.equal((await sharp(input).metadata()).space, "cmyk");
  const output = await createDerivatives(input);
  for (const bytes of [output.largeJpeg, output.thumbWebp]) {
    const metadata = await sharp(bytes).metadata();
    assert.equal(metadata.space, "srgb");
    assert.equal(metadata.channels, 3);
    // An inverted CMYK decode would come out cyan, not red.
    assertColour(await pixelAt(bytes, 10, 10), [255, 0, 0], metadata.format);
  }
});

void test("renders a 16-bit PNG", async () => {
  const input = await sharp({
    create: { width: 40, height: 20, channels: 4, background: { r: 200, g: 50, b: 10, alpha: 1 } },
  })
    .toColourspace("rgb16")
    .png()
    .toBuffer();
  assert.equal((await sharp(input).metadata()).depth, "ushort");
  const output = await createDerivatives(input);
  assert.deepEqual({ width: output.width, height: output.height }, { width: 40, height: 20 });
  for (const bytes of [output.largeJpeg, output.thumbWebp]) {
    assert.equal((await sharp(bytes).metadata()).depth, "uchar");
    assertColour(await pixelAt(bytes, 10, 10), [200, 50, 10], "16-bit");
  }
});

void test("renders only the first frame of an animated WebP", async () => {
  const frame = (background: string) =>
    sharp({ create: { width: 10, height: 6, channels: 3, background } })
      .png()
      .toBuffer();
  const input = await sharp([await frame("red"), await frame("blue")], { join: { animated: true } })
    .webp({ loop: 0, delay: [100, 100] })
    .toBuffer();
  assert.equal((await sharp(input).metadata()).pages, 2);
  const output = await createDerivatives(input);
  // Both frames stacked would be 10×12.
  assert.deepEqual({ width: output.width, height: output.height }, { width: 10, height: 6 });
  for (const bytes of [output.largeJpeg, output.thumbWebp]) {
    const metadata = await sharp(bytes).metadata();
    assert.equal(metadata.pages, undefined);
    assertColour(await pixelAt(bytes, 5, 3), [255, 0, 0], metadata.format);
  }
});

void test("keeps at least one pixel on the short edge of an extreme panorama", async () => {
  const input = await sharp({ create: { width: 10_000, height: 4, channels: 3, background: "red" } })
    .png()
    .toBuffer();
  const output = await createDerivatives(input);
  assert.deepEqual({ width: output.width, height: output.height }, { width: 2048, height: 1 });
  const thumb = await sharp(output.thumbWebp).metadata();
  assert.deepEqual({ width: thumb.width, height: thumb.height }, { width: 512, height: 1 });
});

void test("bounds a landscape original to 2048 px wide and 512 px for the thumb", async () => {
  const input = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: "green" } })
    .jpeg()
    .toBuffer();
  const output = await createDerivatives(input);
  assert.deepEqual({ width: output.width, height: output.height }, { width: 2048, height: 1536 });
  const large = await sharp(output.largeJpeg).metadata();
  assert.deepEqual({ width: large.width, height: large.height }, { width: 2048, height: 1536 });
  const thumb = await sharp(output.thumbWebp).metadata();
  assert.deepEqual({ width: thumb.width, height: thumb.height }, { width: 512, height: 384 });
});

void test("refuses a TIFF as an unsupported format", async () => {
  const tiff = await sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } })
    .tiff()
    .toBuffer();
  await assertUndecodable(tiff, "unsupported_format");
});

void test("classifies a PNG with a bad CRC as corrupt", async () => {
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } })
    .png()
    .toBuffer();
  // Flip the image data chunk's CRC; the header stays valid, so only the decode can notice.
  const idat = png.indexOf("IDAT");
  const crcAt = idat + 4 + png.readUInt32BE(idat - 4);
  png[crcAt] = png[crcAt]! ^ 0xff;
  await assertUndecodable(png, "corrupt");
});

/** A valid 16-bit RGBA PNG whose header claims width × height (8 bytes per decoded pixel). */
const png16Claiming = async (width: number, height: number): Promise<Buffer> => {
  const png = await sharp({ create: { width: 1, height: 1, channels: 4, background: "red" } })
    .toColourspace("rgb16")
    .png()
    .toBuffer();
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
  return png;
};

// Known bug BUG-046: the 128 MP cap assumes 4 bytes per pixel, so 16-bit RGBA can exceed the memory budget. Drop the todo option when fixed.
void test(
  "refuses a 16-bit image whose decoded size is over the memory budget as too large, before decoding it",
  { todo: "BUG-046: the pixel cap assumes 4 bytes per pixel, so a 16-bit RGBA header under the cap is decoded" },
  async () => {
    // 96 MP is under the 128 MP cap, but at 8 bytes per pixel it decodes to 768 MB,
    // above the 512 MB the cap budgets for 8-bit RGBA.
    const input = await png16Claiming(16_000, 6_000);
    const metadata = await sharp(input).metadata();
    assert.equal(metadata.depth, "ushort");
    assert.equal(metadata.channels, 4);
    assert.ok(16_000 * 6_000 < MAX_INPUT_PIXELS);
    // The 1-pixel body fails as corrupt if it is decoded; too large means it was refused first.
    await assertUndecodable(input, "pixel_limit");
  },
);

// Current behavior, not a bug: Sharp reports AVIF as heif, so an AVIF that
// reaches the bucket renders. The upload API's content types are the format gate.
void test("renders an AVIF, which Sharp reports as heif", async () => {
  const input = await sharp({ create: { width: 40, height: 20, channels: 3, background: "red" } })
    .avif()
    .toBuffer();
  const metadata = await sharp(input).metadata();
  assert.deepEqual(
    { format: metadata.format, compression: metadata.compression },
    { format: "heif", compression: "av1" },
  );
  const output = await createDerivatives(input);
  assert.deepEqual({ width: output.width, height: output.height }, { width: 40, height: 20 });
  assertColour(await pixelAt(output.largeJpeg, 10, 10), [255, 0, 0], "large");
});
