import { LOCATED_HEIC, LOCATED_JPG, LOCATED_PNG } from "../testing/located-photos";
import { photoLocationEdits } from "./photo-location";

const toBytes = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));
const toText = (bytes: Uint8Array) => Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");

/** The file as it goes up. Files are text here, one character a byte. */
const without = (file: string) => {
  const bytes = toBytes(file);
  const edits = photoLocationEdits((at, length) => bytes.slice(at, at + length));
  for (const edit of edits) bytes.set(edit.bytes, edit.at);
  return toText(bytes);
};

const GPS = 0x8825;
const ORIENTATION = 0x0112;

/** The tags of a big-endian Exif list, each with its raw type, count and value. */
const tagsAt = (tiff: string, list: number) => {
  const data = new DataView(toBytes(tiff).buffer);
  return new Map(
    Array.from({ length: data.getUint16(list) }, (_, index) => {
      const at = list + 2 + index * 12;
      return [data.getUint16(at), { raw: tiff.slice(at + 2, at + 12), value: data.getUint32(at + 8) }] as const;
    }),
  );
};
const tiffOf = (file: string) => file.slice(file.indexOf("MM\0*"));
const exifTags = (file: string) => tagsAt(tiffOf(file), 8);

const uint32le = (value: number) => String.fromCharCode(value & 255, (value >> 8) & 255, (value >> 16) & 255, 0);

test.each([
  ["JPEG", LOCATED_JPG],
  ["HEIC", LOCATED_HEIC],
  ["PNG", LOCATED_PNG],
])("takes only the location out of a %s", (_format, before) => {
  const after = without(before);

  const tags = exifTags(before);
  expect(tags.has(ORIENTATION)).toBe(true);
  expect(tags.delete(GPS)).toBe(true);
  expect(exifTags(after)).toEqual(tags);
  expect(after).toContain("TestCam");
  expect(after).toContain("2026:07:04 18:30:00");
  // The upload link is signed for the file's length.
  expect(after).toHaveLength(before.length);
  // Nothing is left to take out.
  expect(without(after)).toBe(after);
});

test("leaves none of the coordinates in the file, and the picture as it was", () => {
  const tiff = tiffOf(LOCATED_JPG);
  const latitude = tagsAt(tiff, exifTags(LOCATED_JPG).get(GPS)!.value).get(2)!.value;
  const coordinates = tiff.slice(latitude, latitude + 24);
  const after = without(LOCATED_JPG);

  expect(LOCATED_JPG).toContain(coordinates);
  expect(after).not.toContain(coordinates);
  const picture = LOCATED_JPG.indexOf("\xff\xda");
  expect(after.slice(picture)).toBe(LOCATED_JPG.slice(picture));
});

test("a PNG's checksums are written again, so it still opens", () => {
  const after = without(LOCATED_PNG);
  const checksum = (type: string) => {
    const at = after.indexOf(type) - 4;
    const data = new DataView(toBytes(after).buffer);
    return data.getUint32(at + 8 + data.getUint32(at));
  };
  // From zlib's crc32 over each chunk without its location.
  expect(checksum("eXIf")).toBe(0x3a5d5d53);
  expect(checksum("iTXt")).toBe(0xb6db8b94);
});

test("takes the location out of a WebP", () => {
  const start = LOCATED_JPG.indexOf("Exif\0\0");
  const length = LOCATED_JPG.charCodeAt(start - 2) * 256 + LOCATED_JPG.charCodeAt(start - 1) - 2;
  const block = LOCATED_JPG.slice(start + 6, start + length);
  const chunk = `EXIF${uint32le(block.length)}${block}`;
  const before = `RIFF${uint32le(4 + chunk.length)}WEBP${chunk}`;

  const tags = exifTags(before);
  tags.delete(GPS);
  expect(exifTags(without(before))).toEqual(tags);
});

test("takes the location out of a raw photo", () => {
  const start = LOCATED_JPG.indexOf("MM\0*");
  const before = LOCATED_JPG.slice(start, LOCATED_JPG.indexOf("\xff\xda"));

  const tags = exifTags(before);
  tags.delete(GPS);
  const after = without(before);
  expect(exifTags(after)).toEqual(tags);
  expect(after).toHaveLength(before.length);
});

test("a location that points at the file's own header costs the photo nothing else", () => {
  const at = LOCATED_JPG.indexOf("\x88\x25\0\x04") + 8;
  const after = without(`${LOCATED_JPG.slice(0, at)}\0\0\0\0${LOCATED_JPG.slice(at + 4)}`);

  const tags = exifTags(LOCATED_JPG);
  tags.delete(GPS);
  expect(exifTags(after)).toEqual(tags);
});

test("blanks a location an editor or a drone wrote as text, and nothing else", () => {
  const body =
    "http://ns.adobe.com/xap/1.0/\0" +
    '<x exif:GPSLatitude="12,20.74N" drone:GpsLongitude = "+98.76" tiff:Make="TestCam"><exif:GPSAltitude>321/1</exif:GPSAltitude></x>';
  const after = without(`\xff\xd8\xff\xe1\0${String.fromCharCode(body.length + 2)}${body}\xff\xda\0\x02`);

  expect(after).toContain(
    '<x exif:GPSLatitude="         " drone:GpsLongitude = "      " tiff:Make="TestCam"><exif:GPSAltitude>     </exif:GPSAltitude></x>',
  );
});

test.each([
  ["with no location", without(LOCATED_HEIC)],
  ["cut short", LOCATED_HEIC.slice(0, 300)],
  ["that isn't a photo", "not a photo"],
  ["that is empty", ""],
])("leaves a file %s as it is", (_what, file) => {
  expect(without(file)).toBe(file);
});
