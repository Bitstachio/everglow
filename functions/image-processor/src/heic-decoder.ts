import createLibheif from "libheif-js/libheif-wasm/libheif-bundle.js";

// libheif's own numbers: heif_colorspace, heif_chroma, heif_channel and heif_error_code.
const COLORSPACE_RGB = 1;
const CHROMA_INTERLEAVED = { 3: 10, 4: 11 } as const;
const CHANNEL_INTERLEAVED = 10;
/** Where strict_decoding sits in heif_decoding_options, unchanged since version 3 of that struct. */
const STRICT_DECODING = 21;
/** Where the first two code numbers sit in heif_color_profile_nclx, and what they are for Display P3. */
const NCLX_PRIMARIES = 4;
const NCLX_TRANSFER = 8;
const PRIMARIES_DISPLAY_P3 = 12;
const TRANSFER_SRGB = 13;
const ERROR_UNSUPPORTED_FILETYPE = 3;
const ERROR_UNSUPPORTED_FEATURE = 4;
const ERROR_MEMORY = 6;

/** A photo's pixels, upright, 8 bits per sample, rows packed. */
export type HeicPixels = {
  pixels: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
  channels: 3 | 4;
  /** The colours the pixels are in, when the file says. */
  icc: Uint8Array<ArrayBuffer> | undefined;
  /** Without a profile: whether the file says by code numbers (nclx) that they are in Display P3. */
  displayP3: boolean;
};

export type HeicFailure = { reason: "unsupported_format" | "corrupt" | "pixel_limit"; message: string };

class LibheifError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Decode a HEIC's main picture. libheif applies the file's own rotation and
 * joins its tiles; depth maps, HDR gain maps and previews are ignored.
 *
 * Every call makes a new decoder: whatever one file did to its memory, the
 * next photo starts clean. Nothing is freed for the same reason: the thread
 * this runs in ends with the photo (heic.ts).
 */
export const createHeicDecoder = () => {
  const heif = createLibheif();
  const heap32 = () => heif.HEAP32 as Int32Array;
  const heap8 = () => heif.HEAPU8 as Uint8Array<ArrayBuffer>;

  // Where the C functions write the struct or pointer they answer with.
  const error = heif._malloc(12);
  const out = heif._malloc(8);
  const read = (pointer: number) => heap32()[pointer >> 2]!;

  /** Run a function that answers with a heif_error: code, subcode, message. */
  const check = (call: () => void) => {
    call();
    const code = read(error);
    if (code === 0) return;
    const start = read(error + 8) >>> 0;
    const end = heap8().indexOf(0, start);
    throw new LibheifError(code, Buffer.from(heap8().subarray(start, end)).toString("latin1"));
  };

  const colourProfile = (image: number): HeicPixels["icc"] => {
    const size = heif._heif_image_handle_get_raw_color_profile_size(image);
    if (size === 0) return undefined;
    const profile = heif._malloc(size);
    check(() => heif._heif_image_handle_get_raw_color_profile(error, image, profile));
    return heap8().slice(profile, profile + size);
  };

  const isDisplayP3 = (image: number): boolean => {
    heif._heif_image_handle_get_nclx_color_profile(error, image, out);
    // An error means that the file has no code numbers.
    if (read(error) !== 0) return false;
    const nclx = read(out);
    return read(nclx + NCLX_PRIMARIES) === PRIMARIES_DISPLAY_P3 && read(nclx + NCLX_TRANSFER) === TRANSFER_SRGB;
  };

  return (input: Uint8Array, maxPixels: number): HeicPixels => {
    const file = heif._malloc(input.byteLength);
    heap8().set(input, file);
    const context = heif._heif_context_alloc();
    // Takes the side of a square. It counts whole tiles, so a photo just under the limit can be over it.
    heif._heif_context_set_maximum_image_size_limit(context, Math.ceil(Math.sqrt(maxPixels)));
    check(() => heif._heif_context_read_from_memory_without_copy(error, context, file, input.byteLength, 0));
    check(() => heif._heif_context_get_primary_image_handle(error, context, out));
    const image = read(out);
    const icc = colourProfile(image);
    const displayP3 = !icc && isDisplayP3(image);
    const channels = heif._heif_image_handle_has_alpha_channel(image) ? 4 : 3;

    // A file that was cut off is refused, like a JPEG. By default what is missing would come out black.
    const options = heif._heif_decoding_options_alloc();
    heap8()[options + STRICT_DECODING] = 1;
    check(() => heif._heif_decode_image(error, image, out, COLORSPACE_RGB, CHROMA_INTERLEAVED[channels], options));
    const decoded = read(out);
    const width = heif._heif_image_get_width(decoded, CHANNEL_INTERLEAVED);
    const height = heif._heif_image_get_height(decoded, CHANNEL_INTERLEAVED);
    const plane = heif._heif_image_get_plane_readonly(decoded, CHANNEL_INTERLEAVED, out);
    const stride = read(out);
    // libheif checked this against the file. Once more, in case the file damaged the decoder's own memory.
    if (width * height > maxPixels) throw new RangeError("The decoded size doesn't match the file's");

    // libheif pads its rows; Sharp takes them packed.
    const row = width * channels;
    const pixels = new Uint8Array(row * height);
    for (let y = 0; y < height; y++) {
      pixels.set(heap8().subarray(plane + y * stride, plane + y * stride + row), y * row);
    }
    return { pixels, width, height, channels, icc, displayP3 };
  };
};

/** Why a decode failed. Every failure comes from the file's bytes, a WebAssembly trap included. */
export const toHeicFailure = (error: unknown): HeicFailure => {
  const message = `heif: ${error instanceof Error ? error.message : "unknown error"}`;
  if (!(error instanceof LibheifError)) return { reason: "corrupt", message };
  if (error.code === ERROR_UNSUPPORTED_FILETYPE || error.code === ERROR_UNSUPPORTED_FEATURE) {
    return { reason: "unsupported_format", message };
  }
  // Some of its size limits are reported as invalid input.
  const tooLarge = error.code === ERROR_MEMORY || message.includes("Security limit exceeded");
  return { reason: tooLarge ? "pixel_limit" : "corrupt", message };
};
