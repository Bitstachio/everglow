import sharp, { type Metadata, type ResizeOptions, type Sharp, type SharpOptions } from "sharp";
import { toUndecodable, UndecodablePhotoError } from "./errors.js";
import { decodeHeic } from "./heic.js";
import { displayP3Profile, withIccProfile } from "./png-icc.js";

/** The long edge of a thumbnail of an ordinary photo. */
const THUMB_LONG_EDGE = 512;

/**
 * The gallery crops a thumbnail to a square, so its short edge has to fill the
 * tile: 387 px on a 402 pt iPhone. A 4:3 photo has these 384 px at
 * THUMB_LONG_EDGE already; a tall screenshot or a panorama is made longer.
 */
const THUMB_SHORT_EDGE = 384;

/** How long that may get. Reached at 4:1; beyond it the short edge gives way. */
const THUMB_MAX_EDGE = 1536;

/** Long edge for tap-to-view / future moderation input. */
const LARGE_MAX_EDGE = 2048;

const LARGE_BOX = {
  width: LARGE_MAX_EDGE,
  height: LARGE_MAX_EDGE,
  fit: "inside",
  withoutEnlargement: true,
} as const satisfies ResizeOptions;

/**
 * Refuse originals above 128 MP before decoding. That is above the 48 MP and
 * 108 MP phone sensors a 25 MB upload can hold. Sharp's default is about 268 MP.
 */
export const MAX_INPUT_PIXELS = 128_000_000;

/**
 * Refuse originals whose decoded pixels take more than 512 MB, under a third of
 * the Lambda's 1769 MB, before decoding: it bounds a decompression bomb's pixel
 * buffer. Every 8-bit photo within MAX_INPUT_PIXELS fits, 4 channels included.
 * A 16-bit photo takes twice the bytes per pixel, so it fits up to 85 MP with
 * 3 channels and 64 MP with 4.
 */
export const MAX_DECODED_BYTES = 512_000_000;

/** The photo upload API accepts JPEG, PNG, WebP and HEIC/HEIF; Sharp reports HEIC as heif. */
const ACCEPTED_FORMATS = new Set(["jpeg", "png", "webp", "heif"]);

const INPUT_OPTIONS: SharpOptions = { failOn: "error", limitInputPixels: MAX_INPUT_PIXELS };

/** Behind transparent pictures: most are drawn for a light page, and the app is dark. */
const TRANSPARENT_BECOMES = "white";

export type Derivatives = {
  thumbWebp: Buffer;
  largeJpeg: Buffer;
  /** Of `largeJpeg`, after EXIF rotation. */
  width: number;
  height: number;
};

/** The size of the image decoded whole, from its header. The accepted formats decode to 8-bit (uchar) or 16-bit samples. */
const decodedBytes = ({ width, height, channels, depth }: Metadata): number =>
  width * height * channels * (depth === "uchar" ? 1 : 2);

/**
 * Sharp reads a HEIC's header but has no decoder for its pixels (HEVC), so
 * libheif decodes them. It has turned the photo upright already. The pixels
 * are shrunk first, then given their colour profile, so Sharp converts them
 * to sRGB like any other photo's.
 */
const openHeic = async (input: Buffer): Promise<Sharp> => {
  const { pixels, width, height, channels, icc, displayP3 } = await decodeHeic(input, MAX_INPUT_PIXELS);
  const small = sharp(pixels, { raw: { width, height, channels } }).resize(LARGE_BOX);
  const png = await small.png({ compressionLevel: 0 }).toBuffer();
  const profile = icc ?? (displayP3 ? await displayP3Profile() : undefined);
  return sharp(profile ? withIccProfile(png, profile) : png);
};

/** A thumbnail's size, in the shape of the large copy it is made from and never larger. */
const thumbSize = ({ width, height }: { width: number; height: number }) => {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const scale = Math.min(Math.max(THUMB_LONG_EDGE / long, THUMB_SHORT_EDGE / short), THUMB_MAX_EDGE / long, 1);
  const edge = (pixels: number) => Math.max(1, Math.round(pixels * scale));
  return { width: edge(width), height: edge(height) };
};

/**
 * Decode the original once: check its header, then rotate and shrink it to the
 * large box as raw pixels, on white where it is transparent. Every failure here depends only on the bytes, so a
 * recognised Sharp error becomes a permanent UndecodablePhotoError.
 */
const decodeLarge = async (input: Buffer) => {
  try {
    const metadata = await sharp(input, INPUT_OPTIONS).metadata();
    const { format } = metadata;
    if (!ACCEPTED_FORMATS.has(format)) {
      throw new UndecodablePhotoError("unsupported_format", `Input format ${format} is not an accepted photo type`);
    }
    const bytes = decodedBytes(metadata);
    if (bytes > MAX_DECODED_BYTES) {
      throw new UndecodablePhotoError("pixel_limit", `Input image decodes to ${bytes} bytes, over the memory limit`);
    }
    const upright = metadata.compression === "hevc" ? await openHeic(input) : sharp(input, INPUT_OPTIONS).rotate();
    return await upright
      .flatten({ background: TRANSPARENT_BECOMES })
      .resize(LARGE_BOX)
      .raw()
      .toBuffer({ resolveWithObject: true });
  } catch (error) {
    throw toUndecodable(error) ?? error;
  }
};

/**
 * Build thumb + large from an original image buffer.
 * Orientation is baked in; EXIF is dropped by re-encoding.
 * The thumb is resized from the decoded large pixels, not the original.
 */
export const createDerivatives = async (input: Buffer): Promise<Derivatives> => {
  const { data, info } = await decodeLarge(input);
  const raw: SharpOptions = { raw: { width: info.width, height: info.height, channels: info.channels } };

  const [largeJpeg, thumbWebp] = await Promise.all([
    sharp(data, raw).jpeg({ quality: 80, mozjpeg: true }).toBuffer(),
    sharp(data, raw)
      .resize({ ...thumbSize(info), fit: "fill" })
      .webp({ quality: 75 })
      .toBuffer(),
  ]);

  return { thumbWebp, largeJpeg, width: info.width, height: info.height };
};
