import { crc32, deflateSync } from "node:zlib";
import sharp from "sharp";

/** Signature (8 bytes) and the header chunk (4 + 4 + 13 + 4), which is always first. */
const AFTER_HEADER = 33;

/** Where an ICC profile names the colours it describes. */
const isRgbProfile = (icc: Uint8Array) => Buffer.from(icc.subarray(16, 20)).toString("latin1") === "RGB ";

/**
 * Put a colour profile in a PNG. Sharp can't be told which colours raw pixels
 * are in, but it reads them from a file. A profile for anything but RGB (a
 * black-and-white photo's) doesn't describe these pixels, and is left out.
 */
export const withIccProfile = (png: Buffer, icc: Uint8Array): Buffer => {
  if (!isRgbProfile(icc)) return png;
  // Name, its terminator, and the only compression method there is.
  const body = Buffer.concat([Buffer.from("iCCPicc\0\0", "latin1"), deflateSync(icc)]);
  const chunk = Buffer.alloc(body.byteLength + 8);
  chunk.writeUInt32BE(body.byteLength - 4, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(body), body.byteLength + 4);
  return Buffer.concat([png.subarray(0, AFTER_HEADER), chunk, png.subarray(AFTER_HEADER)]);
};

/** Sharp's own Display P3 profile. It only hands it out inside a picture. */
export const displayP3Profile = async (): Promise<Uint8Array> => {
  const pixel = sharp({ create: { width: 1, height: 1, channels: 3, background: "black" } });
  const { icc } = await sharp(await pixel.withIccProfile("p3").png().toBuffer()).metadata();
  if (!icc) throw new Error("Sharp wrote no Display P3 profile");
  return icc;
};
