import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import { createDerivatives, MAX_DECODED_BYTES, MAX_INPUT_PIXELS } from "./derivatives.js";
import { UndecodablePhotoError, type UndecodableReason } from "./errors.js";

/** HEIC files written by macOS, which uses the same encoder and layout as an iPhone (README, "Local checks"). */
const heic = (name: string): Buffer => readFileSync(path.join(__dirname, "fixtures", `${name}.heic`));

/**
 * A valid PNG whose header claims width × height, so a size limit trips before
 * any decode. One within the limits is decoded, and fails as corrupt: its body
 * holds a single pixel.
 */
const pngClaiming = async (
  width: number,
  height: number,
  { channels = 3, deep = false }: { channels?: 3 | 4; deep?: boolean } = {},
): Promise<Buffer> => {
  const png = await sharp({ create: { width: 1, height: 1, channels, background: "red" } })
    .toColourspace(deep ? "rgb16" : "srgb")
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
    [output.thumbWebp, 768, "webp"],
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

void test("puts white behind a transparent picture, in both outputs", async () => {
  const half = sharp({
    create: { width: 40, height: 30, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 0.5 } },
  });
  // Black, as dark text on nothing often is: without white behind it, it would vanish.
  const nothing = sharp({ create: { width: 40, height: 30, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } });
  for (const [input, expected] of [
    [await half.clone().png().toBuffer(), [127, 127, 255]],
    [await half.clone().toColourspace("rgb16").png().toBuffer(), [127, 127, 255]],
    [await half.clone().webp({ lossless: true }).toBuffer(), [127, 127, 255]],
    [await nothing.png().toBuffer(), [255, 255, 255]],
  ] as const) {
    const output = await createDerivatives(input);
    for (const bytes of [output.thumbWebp, output.largeJpeg]) {
      const { hasAlpha, format } = await sharp(bytes).metadata();
      assert.equal(hasAlpha, false);
      assertColour(await pixelAt(bytes, 20, 15), [...expected], format, 5);
    }
  }
});

void test("renders an iPhone's HEIC upright, in sRGB and without its metadata", async () => {
  // 12 MP in 48 tiles, turned a quarter by the file itself, in Display P3, with a place in its EXIF.
  const output = await createDerivatives(heic("iphone-portrait"));
  assert.deepEqual({ width: output.width, height: output.height }, { width: 1536, height: 2048 });
  for (const [bytes, width, height, format] of [
    [output.thumbWebp, 384, 512, "webp"],
    [output.largeJpeg, 1536, 2048, "jpeg"],
  ] as const) {
    const metadata = await sharp(bytes).metadata();
    assert.deepEqual([metadata.width, metadata.height, metadata.format], [width, height, format]);
    assert.equal(metadata.exif, undefined);
    assert.equal(metadata.icc, undefined);
    // What macOS shows for the same file in sRGB. In its own P3 numbers the first is 40, 60, 200 and the last 60, 200, 60.
    for (const [x, y, expected] of [
      [0.25, 0.25, [34, 61, 206]],
      [0.75, 0.25, [216, 44, 25]],
      [0.25, 0.75, [229, 229, 229]],
      [0.75, 0.75, [0, 202, 13]],
    ] as const) {
      assertColour(await pixelAt(bytes, width * x, height * y), [...expected], `${format} at ${x}, ${y}`, 5);
    }
  }
});

/** The iPhone's file with each colour profile replaced, in place, by a note of code numbers (nclx): how some Android phones name their colours. */
const heicWithColourNote = (primaries: number, transfer: number): Buffer => {
  const file = heic("iphone-portrait");
  for (let at = file.indexOf("colrprof"); at !== -1; at = file.indexOf("colrprof", at)) {
    file.fill(0, at + 4, at - 4 + file.readUInt32BE(at - 4));
    file.write("nclx", at + 4, "latin1");
    [primaries, transfer, 6].forEach((code, index) => file.writeUInt16BE(code, at + 8 + index * 2));
    file[at + 14] = 0x80;
  }
  return file;
};

void test("reads Display P3 from a HEIC's colour note when it has no profile", async () => {
  const output = await createDerivatives(heicWithColourNote(12, 13));
  // The same colours as with the profile.
  assertColour(await pixelAt(output.largeJpeg, 384, 512), [34, 61, 206], "top left", 5);
  assertColour(await pixelAt(output.largeJpeg, 1152, 512), [216, 44, 25], "top right", 5);
  assertColour(await pixelAt(output.largeJpeg, 1152, 1536), [0, 202, 13], "bottom right", 5);
});

void test("takes a HEIC with any other colour note, or none, as sRGB", async () => {
  // sRGB, Display P3 with an HDR curve, and a box that isn't a colour note.
  const without = Buffer.from(
    heicWithColourNote(12, 13).toString("latin1").replaceAll("colrnclx", "freenclx"),
    "latin1",
  );
  for (const file of [heicWithColourNote(1, 13), heicWithColourNote(12, 16), without]) {
    const output = await createDerivatives(file);
    assertColour(await pixelAt(output.largeJpeg, 384, 512), [40, 60, 200], "top left", 5);
    assertColour(await pixelAt(output.largeJpeg, 1152, 1536), [60, 200, 60], "bottom right", 5);
  }
});

void test("renders a 10-bit HEIC", async () => {
  const output = await createDerivatives(heic("ten-bit"));
  assert.deepEqual({ width: output.width, height: output.height }, { width: 600, height: 400 });
  assertColour(await pixelAt(output.largeJpeg, 150, 100), [216, 44, 25], "top left", 5);
});

void test("renders a black-and-white HEIC, whose profile doesn't describe RGB pixels", async () => {
  const output = await createDerivatives(heic("gray"));
  assertColour(await pixelAt(output.largeJpeg, 150, 100), [60, 60, 60], "top left", 5);
  assertColour(await pixelAt(output.largeJpeg, 450, 100), [200, 200, 200], "top right", 5);
});

void test("a HEIC that was cut off is permanently corrupt, not a picture with a black part", async () => {
  const file = heic("iphone-portrait");
  for (const part of [0.9, 0.5]) await assertUndecodable(file.subarray(0, file.length * part), "corrupt");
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
const assertColour = (actual: number[], expected: number[], label: string, tolerance = 40) => {
  assert.ok(
    actual.every((value, index) => Math.abs(value - expected[index]!) <= tolerance),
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
  assert.deepEqual({ width: thumb.width, height: thumb.height }, { width: 1536, height: 1 });
});

void test("sizes the thumb so that its short edge fills a square tile", async () => {
  for (const [name, original, expected] of [
    ["4:3, as before", [4032, 3024], [512, 384]],
    ["square, as before", [3000, 3000], [512, 512]],
    ["16:9", [3840, 2160], [683, 384]],
    ["a phone's screenshot", [1206, 2622], [384, 835]],
    ["a long screenshot, at the limit", [1290, 6000], [330, 1536]],
    ["a panorama, at the limit", [12_000, 2600], [1536, 333]],
    ["a small wide picture, not enlarged", [900, 200], [900, 200]],
  ] as const) {
    const [width, height] = original;
    const input = await sharp({ create: { width, height, channels: 3, background: "green" } })
      .jpeg()
      .toBuffer();
    const thumb = await sharp((await createDerivatives(input)).thumbWebp).metadata();
    assert.deepEqual([thumb.width, thumb.height], expected, name);
  }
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

void test("refuses a 16-bit image whose decoded size is over the memory budget as too large, before decoding it", async () => {
  // 96 MP is under the 128 MP cap, but at 8 bytes per pixel it decodes to 768 MB.
  const input = await pngClaiming(16_000, 6_000, { channels: 4, deep: true });
  const metadata = await sharp(input).metadata();
  assert.deepEqual({ depth: metadata.depth, channels: metadata.channels }, { depth: "ushort", channels: 4 });
  assert.ok(16_000 * 6_000 < MAX_INPUT_PIXELS);
  await assertUndecodable(input, "pixel_limit");
});

void test("limits the decoded size in bytes, by channels and bit depth", async () => {
  assert.equal(MAX_DECODED_BYTES, 512_000_000);
  const cases = [
    // 8-bit: the pixel cap is the one that counts, with or without transparency.
    { width: 16_000, height: 8_000, channels: 3, deep: false, refused: false },
    { width: 16_000, height: 8_000, channels: 4, deep: false, refused: false },
    // 16-bit with transparency: 64 MP is exactly the budget.
    { width: 8_000, height: 8_000, channels: 4, deep: true, refused: false },
    { width: 8_000, height: 8_001, channels: 4, deep: true, refused: true },
    // 16-bit without: a 48 MP phone photo fits, and so does anything up to 85 MP.
    { width: 8_064, height: 6_048, channels: 3, deep: true, refused: false },
    { width: 10_000, height: 8_533, channels: 3, deep: true, refused: false },
    { width: 10_000, height: 8_534, channels: 3, deep: true, refused: true },
  ] as const;
  for (const { width, height, channels, deep, refused } of cases) {
    // Within the limits it is decoded, and only then found to hold a single pixel.
    await assertUndecodable(await pngClaiming(width, height, { channels, deep }), refused ? "pixel_limit" : "corrupt");
  }
});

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
